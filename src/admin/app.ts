import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { App } from '../app.js';
import { AccessError, adminContext } from '../auth/context.js';
import { parseTrustProxy } from '../config.js';
import { CATEGORIES, NotFoundError, ValidationError, type Category } from '../engine/types.js';
import { exportJson, exportMarkdown, importJson, importMarkdown } from '../portability/portability.js';
import { logger } from '../util/logger.js';
import { sha256 } from '../util/text.js';
import * as V from './views.js';

interface Session {
  csrf: string;
  expires: number;
  flash?: { kind: 'ok' | 'err'; text: string } | null;
}
type AReq = Request & { session?: Session };

const COOKIE = 'cb_admin';
const SESSION_TTL = 12 * 3600_000;
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const HTMX_PATH = createRequire(import.meta.url).resolve('htmx.org/dist/htmx.min.js');

export function createAdminApp(app: App): express.Express {
  const { engine, tokens, audit, cfg } = app;
  const ctx = adminContext();
  const sessions = new Map<string, Session>();
  const failures = new Map<string, { n: number; until: number }>();
  const adminHash = Buffer.from(sha256(cfg.ADMIN_TOKEN));

  const http = express();
  http.disable('x-powered-by');
  http.set('trust proxy', parseTrustProxy(cfg.TRUST_PROXY));
  http.use((_req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  http.use('/static', express.static(PUBLIC_DIR, { maxAge: '1h' }));
  http.get('/static/htmx.min.js', (_req, res) => res.sendFile(HTMX_PATH, { maxAge: '1d' }));
  http.use(express.urlencoded({ extended: false, limit: '50mb' }));

  // ------------------------------------------------------------------ session
  const getSession = (req: Request): [string, Session] | null => {
    const sid = /(?:^|;\s*)cb_admin=([A-Za-z0-9_-]+)/.exec(req.headers.cookie ?? '')?.[1];
    const s = sid ? sessions.get(sid) : undefined;
    if (!sid || !s) return null;
    if (s.expires < Date.now()) {
      sessions.delete(sid);
      return null;
    }
    return [sid, s];
  };

  http.get('/login', (req, res) => {
    if (getSession(req)) return res.redirect('/');
    res.type('html').send(V.loginPage());
  });

  http.post('/login', (req, res) => {
    const ip = req.ip ?? 'unknown';
    const f = failures.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) {
      res.status(429).type('html').send(V.loginPage('Trop de tentatives. Réessayez dans 15 minutes.'));
      return;
    }
    const given = Buffer.from(sha256(String(req.body?.token ?? '')));
    if (!timingSafeEqual(given, adminHash)) {
      failures.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 15 * 60_000 });
      logger.warn({ ip }, 'échec de connexion admin');
      res.status(401).type('html').send(V.loginPage('Jeton invalide.'));
      return;
    }
    failures.delete(ip);
    const sid = randomBytes(32).toString('base64url');
    sessions.set(sid, { csrf: randomBytes(24).toString('base64url'), expires: Date.now() + SESSION_TTL });
    res.setHeader(
      'Set-Cookie',
      `${COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}${req.secure ? '; Secure' : ''}`,
    );
    res.redirect('/');
  });

  // Tout le reste exige une session ; les requêtes non-GET exigent le jeton CSRF.
  http.use((req: AReq, res: Response, next: NextFunction) => {
    const s = getSession(req);
    if (!s) {
      if (req.headers['hx-request']) res.setHeader('HX-Redirect', '/login');
      return res.redirect('/login');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const token = String(req.headers['x-csrf-token'] ?? req.body?._csrf ?? '');
      const a = Buffer.from(token);
      const b = Buffer.from(s[1].csrf);
      if (a.length !== b.length || !timingSafeEqual(a, b)) return res.status(403).send('CSRF invalide');
    }
    req.session = s[1];
    next();
  });

  http.post('/logout', (req, res) => {
    const s = getSession(req);
    if (s) sessions.delete(s[0]);
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.redirect('/login');
  });

  const page = (req: AReq): V.PageCtx => {
    const flash = req.session!.flash;
    req.session!.flash = null;
    return { csrf: req.session!.csrf, flash };
  };
  const flash = (req: AReq, kind: 'ok' | 'err', text: string) => (req.session!.flash = { kind, text });
  const domainNames = () => engine.listDomains().map((d) => d.name);
  const q = (req: Request, k: string) => (typeof req.query[k] === 'string' && req.query[k] ? (req.query[k] as string) : undefined);
  const wrap =
    (fn: (req: AReq, res: Response) => unknown | Promise<unknown>) =>
    async (req: AReq, res: Response) => {
      try {
        await fn(req, res);
      } catch (e) {
        const known = e instanceof ValidationError || e instanceof NotFoundError || e instanceof AccessError;
        if (!known) logger.error({ err: e }, 'erreur admin');
        const msg = known ? (e as Error).message : 'Erreur interne';
        if (req.headers['hx-request']) return res.status(400).type('text').send(msg);
        if (req.method === 'GET') return res.status(e instanceof NotFoundError ? 404 : 400).type('text').send(msg);
        flash(req, 'err', msg);
        res.redirect(req.get('referer') ?? '/');
      }
    };

  // ------------------------------------------------------------------ souvenirs
  const listFilter = (req: Request) => ({
    q: q(req, 'q'),
    domain: q(req, 'domain'),
    category: q(req, 'category'),
    status: q(req, 'status'),
    source: q(req, 'source'),
    offset: Math.max(0, Number(q(req, 'offset') ?? 0) || 0),
    limit: 50,
  });
  const table = (req: Request) => {
    const f = listFilter(req);
    const { items, total } = engine.list(ctx, f);
    const query = new URLSearchParams(Object.entries(f).filter(([k, v]) => v && k !== 'offset' && k !== 'limit') as [string, string][]).toString();
    return V.memoriesTable(items, total, f.offset, f.limit, query);
  };

  http.get('/', wrap((req, res) => {
    res.type('html').send(V.memoriesPage(page(req), listFilter(req), domainNames(), engine.sources(), engine.stats(), table(req)));
  }));
  http.get('/memories/table', wrap((req, res) => void res.type('html').send(table(req).value)));
  http.get('/memories/new', wrap((req, res) => void res.type('html').send(V.newMemoryPage(page(req), domainNames()))));

  const formInput = (b: Record<string, string>) => ({
    content: String(b.content ?? '').trim(),
    domain: String(b.domain ?? 'general'),
    category: (CATEGORIES.includes(b.category as Category) ? b.category : 'fact') as Category,
    key: b.key?.trim() ? b.key.trim() : null,
    confidence: b.confidence ? Number(b.confidence) : 1,
    pinned: b.pinned === '1',
  });

  http.post('/memories', wrap(async (req, res) => {
    const f = formInput(req.body);
    const r = await engine.upsert(ctx, { fact: f.content, domain: f.domain, category: f.category, key: f.key, confidence: f.confidence, pinned: f.pinned, force_new: true, source_ai: 'admin' });
    flash(req, 'ok', r.message);
    res.redirect(`/memories/${r.memory!.id}`);
  }));

  http.get('/memories/:uid', wrap((req, res) => {
    res.type('html').send(V.memoryDetailPage(page(req), domainNames(), engine.lineage(ctx, String(req.params.uid))));
  }));

  http.post('/memories/:uid', wrap(async (req, res) => {
    const f = formInput(req.body);
    await engine.edit(ctx, String(req.params.uid), { content: f.content, domain: f.domain, category: f.category, key: f.key, confidence: f.confidence, pinned: f.pinned });
    flash(req, 'ok', 'Souvenir mis à jour.');
    res.redirect(`/memories/${req.params.uid}`);
  }));

  const rowAction = (fn: (uid: string) => void, label: string) =>
    wrap((req, res) => {
      const uid = String(req.params.uid);
      fn(uid);
      if (req.headers['hx-request']) {
        if (label === 'delete') return res.type('html').send('');
        return res.type('html').send(V.memoryRow(engine.get(ctx, uid)).value);
      }
      flash(req, 'ok', label === 'delete' ? 'Souvenir supprimé.' : 'Statut mis à jour.');
      res.redirect(label === 'delete' ? '/' : `/memories/${uid}`);
    });
  http.post('/memories/:uid/archive', rowAction((uid) => engine.archive(ctx, uid, 'admin'), 'archive'));
  http.post('/memories/:uid/restore', rowAction((uid) => engine.restore(ctx, uid), 'restore'));
  http.post('/memories/:uid/delete', rowAction((uid) => engine.hardDelete(ctx, uid), 'delete'));

  // ------------------------------------------------------------------ clés API
  http.get('/tokens', wrap((req, res) => void res.type('html').send(V.tokensPage(page(req), tokens.list(), domainNames()))));
  http.post('/tokens', wrap((req, res) => {
    const b = req.body as Record<string, string | string[]>;
    const doms = ([] as string[]).concat(b.domains ?? []);
    const days = Number(b.expires_days);
    const { token, row } = tokens.create({
      name: String(b.name ?? ''),
      sourceAi: String(b.source_ai ?? ''),
      domains: doms.includes('*') || doms.length === 0 ? '*' : doms,
      canRead: b.can_read === '1',
      canWrite: b.can_write === '1',
      canDelete: b.can_delete === '1',
      expiresAt: days > 0 ? Date.now() + days * 86_400_000 : null,
    });
    audit.log(ctx, 'token_create', { detail: `${row.name} (${row.source_ai})` });
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(V.tokensPage(page(req), tokens.list(), domainNames(), { token, name: row.name }));
  }));
  http.post('/tokens/:id/revoke', wrap((req, res) => {
    tokens.revoke(Number(req.params.id));
    audit.log(ctx, 'token_revoke', { detail: `#${req.params.id}` });
    flash(req, 'ok', 'Clé révoquée.');
    res.redirect('/tokens');
  }));
  http.post('/tokens/:id/delete', wrap((req, res) => {
    tokens.remove(Number(req.params.id));
    flash(req, 'ok', 'Clé supprimée.');
    res.redirect('/tokens');
  }));

  // ------------------------------------------------------------------ domaines
  http.get('/domains', wrap((req, res) => void res.type('html').send(V.domainsPage(page(req), engine.listDomains()))));
  http.post('/domains', wrap((req, res) => {
    engine.addDomain(String(req.body.name ?? '').trim(), String(req.body.description ?? '').trim());
    flash(req, 'ok', 'Domaine enregistré.');
    res.redirect('/domains');
  }));
  http.post('/domains/:name/delete', wrap((req, res) => {
    engine.removeDomain(String(req.params.name));
    flash(req, 'ok', 'Domaine supprimé.');
    res.redirect('/domains');
  }));

  // ------------------------------------------------------------------ audit
  http.get('/audit', wrap((req, res) => {
    const f = { source: q(req, 'source'), action: q(req, 'action') };
    const names = new Map(tokens.list().map((t) => [t.id, t.name]));
    res.type('html').send(V.auditPage(page(req), audit.list({ ...f, limit: 300 }), audit.sources(), f, names));
  }));

  // ------------------------------------------------------------------ portabilité
  http.get('/portability', wrap((req, res) => void res.type('html').send(V.portabilityPage(page(req)))));
  const stamp = () => new Date().toISOString().slice(0, 10);
  http.get('/export.json', wrap((_req, res) => {
    res.setHeader('Content-Disposition', `attachment; filename="cross-brain-${stamp()}.json"`);
    res.type('application/json').send(JSON.stringify(exportJson(engine, ctx), null, 2));
  }));
  http.get('/export.md', wrap((_req, res) => {
    res.setHeader('Content-Disposition', `attachment; filename="cross-brain-${stamp()}.md"`);
    res.type('text/markdown').send(exportMarkdown(engine, ctx));
  }));
  http.post('/import', wrap(async (req, res) => {
    const content = String(req.body.content ?? '');
    let report;
    if (req.body.format === 'md') report = await importMarkdown(engine, ctx, content);
    else {
      let data: unknown;
      try {
        data = JSON.parse(content);
      } catch {
        throw new ValidationError('JSON invalide');
      }
      try {
        report = await importJson(engine, ctx, data);
      } catch (e) {
        if ((e as Error).name === 'ZodError') throw new ValidationError('Fichier non reconnu (format Cross-Brain attendu)');
        throw e;
      }
    }
    res.type('html').send(V.portabilityPage(page(req), report));
  }));

  http.use((_req, res) => void res.status(404).type('text').send('Introuvable'));
  return http;
}

export function startAdmin(app: App): Promise<Server | null> {
  const { cfg } = app;
  if (!cfg.ADMIN_ENABLED) return Promise.resolve(null);
  if (cfg.ADMIN_TOKEN.length < 16) {
    logger.warn('Interface d’administration désactivée : définissez ADMIN_TOKEN (16 caractères minimum).');
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const server = createAdminApp(app).listen(cfg.ADMIN_PORT, cfg.ADMIN_BIND, () => {
      logger.info({ port: cfg.ADMIN_PORT, bind: cfg.ADMIN_BIND }, 'Administration web prête');
      resolve(server);
    });
  });
}
