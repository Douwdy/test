import { createApp, type App } from '../src/app.js';
import { stdioContext } from '../src/auth/context.js';
import { loadConfig } from '../src/config.js';

export async function testApp(env: Record<string, string> = {}): Promise<App> {
  const cfg = loadConfig({ EMBEDDINGS_PROVIDER: 'hash', DATA_DIR: '/tmp/cb-test', ADMIN_TOKEN: 'admin-token-for-tests-123', ...env });
  cfg.dbPath = ':memory:';
  return createApp(cfg);
}

export const local = stdioContext('claude', '*');
