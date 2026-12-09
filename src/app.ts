import { TokenStore } from './auth/tokens.js';
import type { Config } from './config.js';
import { openDatabase, type DB } from './db/connection.js';
import { AuditLog } from './db/repos/audit.js';
import { createEmbeddings } from './embeddings/index.js';
import type { EmbeddingProvider } from './embeddings/provider.js';
import { MemoryEngine } from './engine/engine.js';

export interface App {
  cfg: Config;
  db: DB;
  engine: MemoryEngine;
  tokens: TokenStore;
  audit: AuditLog;
}

/** Assemble les composants. `init` charge le modèle d'embeddings et synchronise l'index. */
export async function createApp(cfg: Config, opts: { embeddings?: EmbeddingProvider; init?: boolean } = {}): Promise<App> {
  const db = openDatabase(cfg.dbPath);
  const audit = new AuditLog(db);
  const engine = new MemoryEngine(db, opts.embeddings ?? createEmbeddings(cfg), audit, {
    supersedeMode: cfg.SUPERSEDE_MODE,
    dedupThreshold: cfg.DEDUP_THRESHOLD,
    conflictThreshold: cfg.CONFLICT_THRESHOLD,
    relatedThreshold: cfg.RELATED_THRESHOLD,
    recencyHalfLifeDays: cfg.RECENCY_HALF_LIFE_DAYS,
    profileMaxChars: cfg.PROFILE_MAX_CHARS,
    searchMinSimilarity: cfg.SEARCH_MIN_SIMILARITY,
  });
  if (opts.init !== false) await engine.init();
  return { cfg, db, engine, tokens: new TokenStore(db), audit };
}
