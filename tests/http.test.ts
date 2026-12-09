import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app.js';
import { createAdminApp } from '../src/admin/app.js';
import { createHttpApp } from '../src/transport/http.js';
import { testApp } from './helpers.js';

let app: App;
let server: Server;
let admin: Server;
let base: string;
let adminBase: string;

const listen = (h: ReturnType<typeof createHttpApp>) =>
  new Promise<Server>((r) => {
    const s = h.listen(0, '127.0.0.1', () => r(s));
  });

beforeAll(async () => {
  app = await testApp();
  server = await listen(createHttpApp(app));
  admin = await listen(createAdminApp(app));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  adminBase = `http://127.0.0.1:${(admin.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  admin.close();
});

async function client(token: string): Promise<Client> {
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

describe('transport HTTP', () => {
  it('refuse sans jeton ou avec un jeton invalide', async () => {
    const r1 = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(r1.status).toBe(401);
    expect(r1.headers.get('www-authenticate')).toMatch(/Bearer/);
    const r2 = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer cb_nope' }, body: '{}' });
    expect(r2.status).toBe(401);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });

  it('expose outils, ressource et prompt ; impose source_ai du jeton', async () => {
    const { token } = app.tokens.create({ name: 'claude', sourceAi: 'claude' });
    const c = await client(token);
    const tools = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(['memory_delete', 'memory_get_profile', 'memory_search', 'memory_upsert']);
    expect(c.getInstructions()).toContain('Cross-Brain');

    const up = JSON.parse(text(await c.callTool({ name: 'memory_upsert', arguments: { fact: 'Toujours utiliser pnpm', domain: 'dev', category: 'rule', confidence: 1, source_ai: 'gemini' } })));
    expect(up.action).toBe('created');
    const s = JSON.parse(text(await c.callTool({ name: 'memory_search', arguments: { query: 'pnpm' } })));
    expect(s.results[0].source_ai).toBe('claude');

    const res = await c.readResource({ uri: 'memory://core-profile' });
    expect((res.contents[0] as { text: string }).text).toContain('Toujours utiliser pnpm');
    const prompts = await c.listPrompts();
    expect(prompts.prompts[0]!.name).toBe('cross-brain-instructions');
    const p = await c.getPrompt({ name: 'cross-brain-instructions', arguments: {} });
    expect(JSON.stringify(p.messages)).toContain('pnpm');
    await c.close();
  });

  it('applique les scopes du jeton', async () => {
    const { token } = app.tokens.create({ name: 'pro', sourceAi: 'chatgpt', domains: ['dev'], canWrite: false });
    const c = await client(token);
    const w = await c.callTool({ name: 'memory_upsert', arguments: { fact: 'x y z', domain: 'dev', category: 'fact' } });
    expect(w.isError).toBe(true);
    const r = await c.callTool({ name: 'memory_get_profile', arguments: { domain: 'personal' } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('Accès refusé');
    await c.close();
  });

  it('rejette un jeton révoqué', async () => {
    const { token, row } = app.tokens.create({ name: 'tmp', sourceAi: 'local' });
    app.tokens.revoke(row.id);
    const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
    expect(r.status).toBe(401);
  });
});

describe('administration web', () => {
  it('exige une connexion, puis le jeton CSRF', async () => {
    const r0 = await fetch(`${adminBase}/`, { redirect: 'manual' });
    expect(r0.status).toBe(302);
    const bad = await fetch(`${adminBase}/login`, { method: 'POST', body: new URLSearchParams({ token: 'wrong' }), redirect: 'manual' });
    expect(bad.status).toBe(401);
    const ok = await fetch(`${adminBase}/login`, { method: 'POST', body: new URLSearchParams({ token: 'admin-token-for-tests-123' }), redirect: 'manual' });
    expect(ok.status).toBe(302);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    const home = await fetch(`${adminBase}/`, { headers: { cookie } });
    const body = await home.text();
    expect(body).toContain('Toujours utiliser pnpm');
    const csrf = /"x-csrf-token":"([^"]+)"/.exec(body)![1]!;
    const noCsrf = await fetch(`${adminBase}/domains`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ name: 'work' }) });
    expect(noCsrf.status).toBe(403);
    const withCsrf = await fetch(`${adminBase}/domains`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ name: 'work', _csrf: csrf }), redirect: 'manual' });
    expect(withCsrf.status).toBe(302);
    expect(app.engine.listDomains().map((d) => d.name)).toContain('work');
    for (const path of ['/tokens', '/audit', '/domains', '/portability', '/export.md', '/export.json', '/memories/new', '/static/htmx.min.js']) {
      expect((await fetch(`${adminBase}${path}`, { headers: { cookie } })).status, path).toBe(200);
    }
    const tbl = await fetch(`${adminBase}/memories/table?q=pnpm`, { headers: { cookie, 'hx-request': 'true' } });
    expect(await tbl.text()).toContain('pnpm');
  });
});
