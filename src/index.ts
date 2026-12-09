#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { startAdmin } from './admin/app.js';
import { createApp } from './app.js';
import { adminContext } from './auth/context.js';
import { loadConfig } from './config.js';
import { exportJson, exportMarkdown, importJson, importMarkdown } from './portability/portability.js';
import { runStdio } from './transport/stdio.js';
import { startHttp } from './transport/http.js';
import { logger } from './util/logger.js';

const HELP = `cross-brain — mémoire partagée pour IA (serveur MCP)

Usage :
  cross-brain serve                     Démarre MCP HTTP (Bearer) + administration web
  cross-brain stdio                     Serveur MCP sur stdin/stdout (usage local)
  cross-brain token create --name N --source claude [--domains dev,general] [--read-only] [--no-read] [--can-delete] [--expires-days 90]
  cross-brain token list
  cross-brain token revoke <id>
  cross-brain export [--format json|md]  Écrit l'export sur stdout
  cross-brain import <fichier.json|.md>
  cross-brain reindex                   Recalcule tous les embeddings
  cross-brain download-model            Télécharge le modèle d'embeddings dans MODELS_DIR

Configuration par variables d'environnement (voir .env.example).`;

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const cfg = loadConfig();

  switch (cmd) {
    case 'serve': {
      const app = await createApp(cfg);
      app.audit.purge(cfg.AUDIT_RETENTION_DAYS);
      setInterval(() => app.audit.purge(cfg.AUDIT_RETENTION_DAYS), 86_400_000).unref();
      const servers = [await startHttp(app), await startAdmin(app)].filter((s) => s != null);
      const stop = () => {
        logger.info('arrêt…');
        for (const s of servers) s.close();
        app.db.close();
        process.exit(0);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return;
    }
    case 'stdio': {
      const app = await createApp(cfg);
      await runStdio(app);
      return;
    }
    case 'token': {
      const app = await createApp(cfg, { init: false });
      const [sub, ...args] = rest;
      if (sub === 'create') {
        const { values } = parseArgs({
          args,
          options: {
            name: { type: 'string' },
            source: { type: 'string' },
            domains: { type: 'string', default: '*' },
            'read-only': { type: 'boolean', default: false },
            'no-read': { type: 'boolean', default: false },
            'can-delete': { type: 'boolean', default: false },
            'expires-days': { type: 'string' },
          },
        });
        if (!values.name || !values.source) throw new Error('--name et --source sont requis');
        const doms = values.domains!.split(',').map((d) => d.trim()).filter(Boolean);
        const days = Number(values['expires-days'] ?? 0);
        const { token, row } = app.tokens.create({
          name: values.name,
          sourceAi: values.source,
          domains: doms.includes('*') ? '*' : doms,
          canRead: !values['no-read'],
          canWrite: !values['read-only'],
          canDelete: values['can-delete'],
          expiresAt: days > 0 ? Date.now() + days * 86_400_000 : null,
        });
        process.stderr.write(`Clé #${row.id} « ${row.name} » (${row.source_ai}, domaines ${row.allowed_domains}). Conservez-la, elle ne sera plus affichée :\n`);
        process.stdout.write(`${token}\n`);
      } else if (sub === 'list') {
        for (const t of app.tokens.list()) {
          const state = t.revoked_at ? 'révoquée' : t.expires_at && t.expires_at < Date.now() ? 'expirée' : 'active';
          process.stdout.write(
            `#${t.id}\t${t.token_prefix}…\t${t.source_ai}\t${t.allowed_domains}\t${t.can_read ? 'r' : '-'}${t.can_write ? 'w' : '-'}${t.can_delete ? 'd' : '-'}\t${state}\t${t.name}\n`,
          );
        }
      } else if (sub === 'revoke' && args[0]) {
        process.stdout.write(app.tokens.revoke(Number(args[0])) ? 'Clé révoquée.\n' : 'Clé introuvable ou déjà révoquée.\n');
      } else {
        process.stdout.write(`${HELP}\n`);
        process.exitCode = 1;
      }
      app.db.close();
      return;
    }
    case 'export': {
      const { values } = parseArgs({ args: rest, options: { format: { type: 'string', default: 'json' } } });
      const app = await createApp(cfg, { init: false });
      const ctx = { ...adminContext(), sourceAi: 'cli' };
      process.stdout.write(values.format === 'md' ? exportMarkdown(app.engine, ctx) : `${JSON.stringify(exportJson(app.engine, ctx), null, 2)}\n`);
      app.db.close();
      return;
    }
    case 'import': {
      const file = rest[0];
      if (!file) throw new Error('Fichier requis');
      const app = await createApp(cfg);
      const ctx = { ...adminContext(), sourceAi: 'cli' };
      const text = readFileSync(file, 'utf8');
      const report = /\.json$/i.test(file) || text.trim().startsWith('{') ? await importJson(app.engine, ctx, JSON.parse(text)) : await importMarkdown(app.engine, ctx, text);
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      app.db.close();
      return;
    }
    case 'reindex': {
      const app = await createApp(cfg);
      const n = await app.engine.reindex(true);
      process.stdout.write(`${n} souvenir(s) ré-indexé(s).\n`);
      app.db.close();
      return;
    }
    case 'download-model': {
      const { createEmbeddings } = await import('./embeddings/index.js');
      const e = createEmbeddings(cfg);
      await e.init();
      process.stdout.write(`Modèle prêt : ${e.id} (dimension ${e.dim})\n`);
      return;
    }
    default:
      process.stdout.write(`${HELP}\n`);
      if (cmd && cmd !== 'help' && cmd !== '--help') process.exitCode = 1;
  }
}

main().catch((err) => {
  logger.error({ err }, (err as Error).message);
  process.stderr.write(`Erreur : ${(err as Error).message}\n`);
  process.exit(1);
});
