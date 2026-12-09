import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { Server } from 'node:http';
import type { App } from '../app.js';
import type { AuthContext } from '../auth/context.js';
import { parseTrustProxy } from '../config.js';
import { createMcpServer } from '../mcp/server.js';
import { logger } from '../util/logger.js';

type AuthedRequest = Request & { auth_ctx?: AuthContext };

/** Application Express exposant MCP en Streamable HTTP (mode sans état), protégée par Bearer. */
export function createHttpApp(app: App): express.Express {
  const { cfg } = app;
  const http = express();
  http.disable('x-powered-by');
  http.set('trust proxy', parseTrustProxy(cfg.TRUST_PROXY));

  if (cfg.HEALTHCHECK) http.get('/healthz', (_req, res) => void res.type('text').send('ok'));

  const origins = cfg.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  const buckets = new Map<number, { tokens: number; at: number }>();

  const auth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if (origin && origins.length && !origins.includes(origin)) {
      res.status(403).json(rpcError('Origine non autorisée'));
      return;
    }
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    const ctx = m ? app.tokens.verify(m[1]!) : null;
    if (!ctx) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="cross-brain"');
      res.status(401).json(rpcError('Authentification requise : header Authorization: Bearer <token>'));
      return;
    }
    // Limitation de débit simple par jeton (seau à jetons).
    const now = Date.now();
    const cap = cfg.RATE_LIMIT_PER_MIN;
    if (cap > 0) {
      const b = buckets.get(ctx.tokenId!) ?? { tokens: cap, at: now };
      b.tokens = Math.min(cap, b.tokens + ((now - b.at) / 60_000) * cap);
      b.at = now;
      if (b.tokens < 1) {
        res.setHeader('Retry-After', '5');
        res.status(429).json(rpcError('Trop de requêtes'));
        return;
      }
      b.tokens -= 1;
      buckets.set(ctx.tokenId!, b);
    }
    req.auth_ctx = ctx;
    next();
  };

  http.post(cfg.MCP_PATH, auth, express.json({ limit: '1mb' }), async (req: AuthedRequest, res) => {
    const server = createMcpServer(app.engine, req.auth_ctx!);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      logger.error({ err }, 'erreur requête MCP');
      if (!res.headersSent) res.status(500).json(rpcError('Erreur interne'));
    }
  });

  // Mode sans état : pas de flux GET ni de suppression de session.
  const notAllowed = (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json(rpcError('Méthode non autorisée'));
  };
  http.get(cfg.MCP_PATH, auth, notAllowed);
  http.delete(cfg.MCP_PATH, auth, notAllowed);

  http.use((_req, res) => void res.status(404).json({ error: 'not found' }));
  return http;
}

export function startHttp(app: App): Promise<Server> {
  return new Promise((resolve) => {
    const server = createHttpApp(app).listen(app.cfg.MCP_HTTP_PORT, app.cfg.MCP_HTTP_BIND, () => {
      logger.info({ port: app.cfg.MCP_HTTP_PORT, bind: app.cfg.MCP_HTTP_BIND, path: app.cfg.MCP_PATH }, 'MCP HTTP prêt');
      if (app.tokens.countActive() === 0) {
        logger.warn('Aucun jeton API actif : toutes les requêtes MCP seront refusées. Créez-en un via l’admin ou `cross-brain token create`.');
      }
      resolve(server);
    });
  });
}

function rpcError(message: string) {
  return { jsonrpc: '2.0', error: { code: -32001, message }, id: null };
}
