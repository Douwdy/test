import { z } from 'zod';
import path from 'node:path';

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v == null || v === '' ? def : /^(1|true|yes|on)$/i.test(v)));
const num = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v == null || v === '' ? def : Number(v)))
    .pipe(z.number().finite());
const str = (def: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v == null || v === '' ? def : v));

const schema = z.object({
  DATA_DIR: str('./data'),
  MODELS_DIR: z.string().optional().transform((v) => (v ? v : undefined)),
  EMBEDDINGS_PROVIDER: str('transformers').pipe(z.enum(['transformers', 'ollama', 'hash'])),
  EMBEDDINGS_MODEL: z.string().optional(),
  EMBEDDINGS_ALLOW_DOWNLOAD: bool(true),
  OLLAMA_URL: str('http://localhost:11434'),

  MCP_HTTP_PORT: num(8787),
  MCP_HTTP_BIND: str('0.0.0.0'),
  MCP_PATH: str('/mcp'),
  ALLOWED_ORIGINS: str(''),
  RATE_LIMIT_PER_MIN: num(240),
  TRUST_PROXY: str('false'),
  HEALTHCHECK: bool(true),

  ADMIN_ENABLED: bool(true),
  ADMIN_PORT: num(8788),
  ADMIN_BIND: str('127.0.0.1'),
  ADMIN_TOKEN: str(''),

  SUPERSEDE_MODE: str('confirm').pipe(z.enum(['confirm', 'auto', 'off'])),
  DEDUP_THRESHOLD: num(0.95),
  CONFLICT_THRESHOLD: num(0.85),
  RELATED_THRESHOLD: num(0.75),
  SEARCH_MIN_SIMILARITY: num(0.25),
  RECENCY_HALF_LIFE_DAYS: num(180),
  PROFILE_MAX_CHARS: num(8000),
  AUDIT_RETENTION_DAYS: num(90),

  // Mode stdio
  CROSS_BRAIN_SOURCE_AI: str('local'),
  CROSS_BRAIN_DOMAINS: str('*'),
});

export type Config = z.infer<typeof schema> & { dbPath: string; modelsDir: string; embeddingsModel: string };

const DEFAULT_MODELS: Record<string, string> = {
  transformers: 'Xenova/multilingual-e5-small',
  ollama: 'nomic-embed-text',
  hash: 'hash-384',
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const c = schema.parse(env);
  const dataDir = path.resolve(c.DATA_DIR);
  return {
    ...c,
    DATA_DIR: dataDir,
    dbPath: path.join(dataDir, 'cross-brain.db'),
    modelsDir: path.resolve(c.MODELS_DIR ?? path.join(dataDir, 'models')),
    embeddingsModel: c.EMBEDDINGS_MODEL ?? DEFAULT_MODELS[c.EMBEDDINGS_PROVIDER]!,
  };
}

export function parseTrustProxy(v: string): boolean | number | string {
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}
