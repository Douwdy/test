import pino from 'pino';

// Toujours sur stderr : en mode stdio, stdout est réservé au protocole MCP.
export const logger = pino(
  { level: process.env.LOG_LEVEL ?? 'info', base: { app: 'cross-brain' } },
  pino.destination(2),
);
