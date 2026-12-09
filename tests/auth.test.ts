import { describe, expect, it } from 'vitest';
import { testApp } from './helpers.js';

describe('jetons', () => {
  it('ne stocke que le hash et gère expiration/révocation', async () => {
    const { tokens, db } = await testApp();
    const { token, row } = tokens.create({ name: 'a', sourceAi: 'Claude', domains: ['dev'] });
    expect(token).toMatch(/^cb_[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(db.prepare('SELECT * FROM api_tokens').all())).not.toContain(token);
    const ctx = tokens.verify(token)!;
    expect(ctx).toMatchObject({ sourceAi: 'claude', domains: ['dev'], canWrite: true, canDelete: false });
    expect(tokens.verify(`${token}x`)).toBeNull();
    const exp = tokens.create({ name: 'b', sourceAi: 'x', expiresAt: Date.now() - 1 });
    expect(tokens.verify(exp.token)).toBeNull();
    tokens.revoke(row.id);
    expect(tokens.verify(token)).toBeNull();
  });
});
