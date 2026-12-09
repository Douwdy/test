import type { AuthContext } from '../../auth/context.js';
import type { DB } from '../connection.js';
import { truncate } from '../../util/text.js';

export interface AuditEntry {
  id: number;
  at: number;
  token_id: number | null;
  source_ai: string;
  transport: string;
  action: string;
  outcome: string;
  domain: string | null;
  memory_uids: string;
  detail: string | null;
}

export class AuditLog {
  constructor(private readonly db: DB) {}

  log(
    ctx: AuthContext,
    action: string,
    opts: { outcome?: 'ok' | 'denied' | 'error'; domain?: string | null; uids?: string[]; detail?: string | null } = {},
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_log (at, token_id, source_ai, transport, action, outcome, domain, memory_uids, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        Date.now(),
        ctx.tokenId,
        ctx.sourceAi,
        ctx.transport,
        action,
        opts.outcome ?? 'ok',
        opts.domain ?? null,
        JSON.stringify((opts.uids ?? []).slice(0, 100)),
        opts.detail ? truncate(opts.detail, 300) : null,
      );
  }

  list(filter: { source?: string; action?: string; limit?: number; before?: number } = {}): AuditEntry[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.source) (where.push('source_ai = ?'), args.push(filter.source));
    if (filter.action) (where.push('action = ?'), args.push(filter.action));
    if (filter.before) (where.push('id < ?'), args.push(filter.before));
    args.push(Math.min(filter.limit ?? 200, 1000));
    return this.db
      .prepare(`SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`)
      .all(...args) as AuditEntry[];
  }

  sources(): string[] {
    return (this.db.prepare('SELECT DISTINCT source_ai FROM audit_log ORDER BY 1').all() as { source_ai: string }[]).map(
      (r) => r.source_ai,
    );
  }

  purge(retentionDays: number): number {
    if (retentionDays <= 0) return 0;
    return this.db.prepare('DELETE FROM audit_log WHERE at < ?').run(Date.now() - retentionDays * 86_400_000).changes;
  }
}
