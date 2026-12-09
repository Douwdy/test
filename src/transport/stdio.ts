import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { App } from '../app.js';
import { stdioContext } from '../auth/context.js';
import { createMcpServer } from '../mcp/server.js';
import { logger } from '../util/logger.js';

export async function runStdio(app: App): Promise<void> {
  const ctx = stdioContext(app.cfg.CROSS_BRAIN_SOURCE_AI, app.cfg.CROSS_BRAIN_DOMAINS);
  const server = createMcpServer(app.engine, ctx);
  await server.connect(new StdioServerTransport());
  logger.info({ source: ctx.sourceAi, domains: ctx.domains }, 'Cross-Brain prêt (stdio)');
}
