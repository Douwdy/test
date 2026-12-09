import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DB } from '../db/connection.js';
import { sha256 } from '../util/text.js';
import type { AuthContext } from './context.js';

export interface TokenRow {
  id: number;
  name: string;
  token_prefix: string;
  source_ai: string;
  allowed_domains: string;
  can_read: number;
  can_write: number;
  can_delete: number;
  created_at: number;
  last_used_at: number | null;
  expires_at: number | null;
  revoked_at: number | null;
}

export interface CreateTokenInput {
  name: string;
  sourceAi: string;
  domains?: string[] | '*';
  canRead?: boolean;
  canWrite?: boolean;
  canDelete?: boolean;
  expiresAt?: number | null;
}

const SOURCE_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

export class TokenStore {
  private lastTouch = new Map<number, number>();
  constructor(private readonly db: DB) {}

  create(input: CreateTokenInput): { token: string; row: TokenRow } {
    const sourceAi = input.sourceAi.trim().toLowerCase();
    if (!SOURCE_RE.test(sourceAi)) throw new Error('source_ai invalide (a-z, 0-9, . _ -)');
    if (!input.name.trim()) throw new Error('Nom requis');
    const domains = input.domains === '*' || !input.domains || input.domains.length === 0 ? ['*'] : input.domains;
    const token = `cb_${randomBytes(32).toString('base64url')}`;
    const info = this.db
      .prepare(
        `INSERT INTO api_tokens (name, token_prefix, token_hash, source_ai, allowed_domains,
           can_read, can_write, can_delete, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.name.trim(),
        token.slice(0, 10),
        sha256(token),
        sourceAi,
        JSON.stringify(domains),
        input.canRead === false ? 0 : 1,
        input.canWrite === false ? 0 : 1,
        input.canDelete ? 1 : 0,
        Date.now(),
        input.expiresAt ?? null,
      );
    return { token, row: this.get(Number(info.lastInsertRowid))! };
  }

  get(id: number): TokenRow | undefined {
    return this.db.prepare('SELECT * FROM api_tokens WHERE id = ?').get(id) as TokenRow | undefined;
  }

  list(): TokenRow[] {
    return this.db.prepare('SELECT * FROM api_tokens ORDER BY revoked_at IS NOT NULL, created_at DESC').all() as TokenRow[];
  }

  countActive(): number {
    return (
      this.db
        .prepare('SELECT count(*) AS n FROM api_tokens WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)')
        .get(Date.now()) as { n: number }
    ).n;
  }

  revoke(id: number): boolean {
    return this.db.prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id)
      .changes > 0;
  }

  remove(id: number): boolean {
    return this.db.prepare('DELETE FROM api_tokens WHERE id = ?').run(id).changes > 0;
  }

  /** Vérifie un jeton en clair ; retourne le contexte ou null. */
  verify(token: string): AuthContext | null {
    if (!token.startsWith('cb_') || token.length > 200) return null;
    const hash = sha256(token);
    const row = this.db.prepare('SELECT * FROM api_tokens WHERE token_hash = ?').get(hash) as
      | (TokenRow & { token_hash: string })
      | undefined;
    if (!row) return null;
    // Défense en profondeur (le lookup est déjà sur un hash).
    if (!timingSafeEqual(Buffer.from(row.token_hash), Buffer.from(hash))) return null;
    const now = Date.now();
    if (row.revoked_at || (row.expires_at && row.expires_at <= now)) return null;
    if (now - (this.lastTouch.get(row.id) ?? 0) > 60_000) {
      this.lastTouch.set(row.id, now);
      this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(now, row.id);
    }
    return toContext(row);
  }
}

export function toContext(row: TokenRow): AuthContext {
  const domains = JSON.parse(row.allowed_domains) as string[];
  return {
    tokenId: row.id,
    tokenName: row.name,
    sourceAi: row.source_ai,
    domains: domains.includes('*') ? '*' : domains,
    canRead: !!row.can_read,
    canWrite: !!row.can_write,
    canDelete: !!row.can_delete,
    transport: 'http',
  };
}
