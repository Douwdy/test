import assert from 'node:assert/strict';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createStudio } from '../server.mjs';

async function studio(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'resonance-test-'));
  const server = createStudio({ dataDir, password: 'valid-test-password', ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie, csrf;
  async function req(path, method = 'GET', body, options = {}) {
    const headers = { origin, ...options.headers };
    if (cookie && !options.guest) {
      headers.cookie = cookie;
      if (!options.noCsrf) headers['x-csrf-token'] = csrf;
    }
    if (body && !options.raw) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(origin + path, { method, headers, body });
  }
  async function login() {
    const res = await req('/api/login', 'POST', { password: 'valid-test-password' });
    assert.equal(res.status, 200);
    cookie = res.headers.get('set-cookie').split(';')[0];
    csrf = (await res.json()).csrf;
  }
  async function release() {
    const res = await req('/api/releases', 'POST', { title: 'Première lumière', artist: 'Mila', kind: 'EP', release_date: '2027-01-21', status: 'preparation', checklist: true });
    assert.equal(res.status, 201);
    return (await res.json()).id;
  }
  function upload(name, data, meta = {}) {
    return req('/api/files?' + new URLSearchParams({ name, category: 'master', ...meta }), 'POST', Buffer.from(data), { raw: true });
  }
  function chunkedUpload(name, data) {
    const url = new URL(origin + '/api/files?' + new URLSearchParams({ name, category: 'master' }));
    const headers = { cookie, 'x-csrf-token': csrf, 'content-type': 'application/octet-stream', 'transfer-encoding': 'chunked' };
    return new Promise((resolve, reject) => {
      const request = http.request(url, { method: 'POST', headers }, (res) => {
        let text = '';
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
      });
      request.on('error', reject);
      request.end(data);
    });
  }
  function rawGet(path, headers = {}) {
    return new Promise((resolve, reject) => {
      http.get(origin + path, { headers: { cookie, ...headers } }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
  }
  return { req, login, release, upload, chunkedUpload, rawGet, dataDir };
}

test('protects the studio with authentication and CSRF', async (t) => {
  const { req, login } = await studio(t);
  assert.equal((await req('/api/state')).status, 401);
  assert.equal((await req('/api/login', 'POST', { password: 'wrong' })).status, 401);
  await login();
  assert.equal((await req('/api/releases', 'POST', { title: 'Test' }, { noCsrf: true })).status, 403);
  assert.equal((await req('/api/logout', 'POST')).status, 200);
  assert.equal((await req('/api/state')).status, 401);
});

test('release checklist follows the new date and exports valid events', async (t) => {
  const { req, login, release } = await studio(t);
  await login();
  const id = await release();
  let state = await (await req('/api/state')).json();
  const pitch = state.tasks.find((task) => task.offset === -14);
  assert.equal(pitch.due_date, '2027-01-07');
  assert.equal((await req('/api/releases/' + id, 'PATCH', { release_date: '2027-01-24' })).status, 200);
  await req('/api/tasks/' + pitch.id, 'PATCH', { done: true });
  state = await (await req('/api/state')).json();
  const updated = state.tasks.find((task) => task.id === pitch.id);
  assert.equal(updated.due_date, '2027-01-10');
  assert.equal(updated.done, 1);
  assert.match(await (await req('/api/calendar.ics')).text(), /BEGIN:VCALENDAR[\s\S]+Première lumière/);
  assert.equal((await req('/api/releases/' + id, 'PATCH', { release_date: '2027-02-31' })).status, 400);
});

test('streams, versions, deduplicates and removes original assets', async (t) => {
  const { req, login, release, upload, dataDir } = await studio(t);
  await login();
  const release_id = await release();
  const track = await (await req('/api/tracks', 'POST', { release_id, title: 'Aube', position: 1, isrc: 'FR-ABC-26-12345' })).json();
  const meta = { release_id, track_id: track.id };
  const first = await upload('mix.wav', 'original master', meta);
  assert.equal(first.status, 201);
  const old = await first.json();
  const latest = await (await upload('mix.wav', 'another master', meta)).json();
  assert.equal(latest.version, 2);
  const repeated = await upload('mix.wav', 'original master', meta);
  assert.equal(repeated.status, 200, 'un original identique répond 200 (et non 201) : l’interface s’appuie sur ce code');
  assert.equal((await repeated.json()).id, old.id);
  assert.equal((await req('/api/files/' + latest.id + '/download', 'GET', undefined, { guest: true })).status, 401);
  const download = await req('/api/files/' + latest.id + '/download');
  assert.match(download.headers.get('content-disposition'), /mix.wav/);
  assert.equal(await download.text(), 'another master');
  const preview = await req('/api/files/' + latest.id + '/preview', 'GET', undefined, { headers: { range: 'bytes=0-6' } });
  assert.equal(preview.status, 206);
  assert.equal(await preview.text(), 'another');
  assert.equal((await req('/api/files/' + latest.id, 'DELETE')).status, 200);
  assert.equal((await readdir(join(dataDir, 'files'))).length, 1);
});

test('share links are revocable and file originals survive release deletion', async (t) => {
  const { req, login, release, upload } = await studio(t);
  await login();
  const release_id = await release();
  const asset = await (await upload('pochette.psd', 'source artwork', { category: 'graphic', release_id })).json();
  const url = (await (await req('/api/files/' + asset.id + '/share', 'POST', { days: 7 })).json()).url;
  assert.equal(await (await req(url, 'GET', undefined, { guest: true })).text(), 'source artwork');
  assert.equal((await req('/api/files/' + asset.id + '/share', 'DELETE')).status, 200);
  assert.equal((await req(url, 'GET', undefined, { guest: true })).status, 404);
  assert.equal((await req('/api/releases/' + release_id, 'DELETE')).status, 200);
  assert.equal((await (await req('/api/state')).json()).files[0].release_id, null);
});

test('validates uploads and exports career records', async (t) => {
  const { req, login, upload } = await studio(t);
  await login();
  assert.equal((await upload('../mix.wav', 'data')).status, 400);
  assert.equal((await upload('mix.wav', '')).status, 400);
  assert.equal((await upload('mix.wav', 'data', { track_id: 555 })).status, 400);
  assert.equal((await req('/api/contacts', 'POST', { name: 'Ada', email: 'ada@example.org' })).status, 201);
  assert.equal((await req('/api/budget', 'POST', { label: 'Mastering', amount: '75.50', kind: 'expense', date: '2026-12-01' })).status, 201);
  const exported = await (await req('/api/export.json')).json();
  assert.equal(exported.budget[0].amount_cents, 7550);
  assert.equal(exported.contacts[0].name, 'Ada');
});

test('marks an associated audio file as the final master and clears it when moved', async (t) => {
  const { req, login, release, upload } = await studio(t);
  await login();
  const release_id = await release();
  const track = await (await req('/api/tracks', 'POST', { release_id, title: 'Aube' })).json();
  const master = await (await upload('aube.wav', 'final master', { track_id: track.id })).json();
  const artwork = await (await upload('cover.png', 'image', { track_id: track.id, category: 'graphic' })).json();
  assert.equal((await req('/api/tracks/' + track.id, 'PATCH', { master_id: artwork.id })).status, 400);
  const selected = await req('/api/tracks/' + track.id, 'PATCH', { master_id: master.id });
  assert.equal(selected.status, 200);
  assert.equal((await selected.json()).master_id, master.id);
  assert.equal((await req('/api/files/' + master.id, 'PATCH', { track_id: '' })).status, 200);
  const current = (await (await req('/api/state')).json()).tracks[0];
  assert.equal(current.master_id, null);
});

test('clears a cover after an incompatible rename and keeps detached file versions distinct', async (t) => {
  const { req, login, release, upload } = await studio(t);
  await login();
  const old = await release();
  const next = await release();
  const a = await (await upload('cover.jpg', 'artwork a', { category: 'graphic', release_id: old })).json();
  const b = await (await upload('cover.jpg', 'artwork b', { category: 'graphic', release_id: next })).json();
  await req('/api/releases/' + old, 'PATCH', { cover_id: a.id });
  await req('/api/files/' + a.id, 'PATCH', { name: 'cover.psd' });
  let state = await (await req('/api/state')).json();
  assert.equal(state.releases.find((item) => item.id === old).cover_id, null);
  await req('/api/files/' + a.id, 'PATCH', { name: 'cover.jpg' });
  await req('/api/releases/' + old, 'DELETE');
  await req('/api/releases/' + next, 'DELETE');
  state = await (await req('/api/state')).json();
  assert.equal(state.files.find((item) => item.id === a.id).version, 1);
  assert.equal(state.files.find((item) => item.id === b.id).version, 2);
});

test('limits login attempts per client and honours a trusted proxy', async (t) => {
  const { req } = await studio(t, { trustProxy: true });
  const attempt = (client, password) => req('/api/login', 'POST', { password }, { headers: { 'x-forwarded-for': '198.51.100.7, ' + client } });
  for (let i = 0; i < 12; i++) assert.equal((await attempt('10.0.0.1', 'wrong')).status, 401);
  const blocked = await attempt('10.0.0.1', 'valid-test-password');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.match((await blocked.json()).error, /minute/);
  assert.equal((await attempt('10.0.0.2', 'valid-test-password')).status, 200, 'un autre visiteur n’est pas bloqué');
});

test('ignores X-Forwarded-For unless the proxy is trusted', async (t) => {
  const { req } = await studio(t);
  const attempt = (client, password) => req('/api/login', 'POST', { password }, { headers: { 'x-forwarded-for': client } });
  for (let i = 0; i < 12; i++) assert.equal((await attempt('10.0.1.' + i, 'wrong')).status, 401);
  assert.equal((await attempt('10.0.9.9', 'valid-test-password')).status, 429);
});

test('asks for a Content-Length instead of calling a chunked upload empty', async (t) => {
  const { login, chunkedUpload } = await studio(t);
  await login();
  const sent = await chunkedUpload('mix.wav', 'data');
  assert.equal(sent.status, 411);
  assert.match(sent.body.error, /Content-Length/);
});

test('serves byte ranges and ignores ranges it cannot interpret', async (t) => {
  const { req, login, upload } = await studio(t);
  await login();
  const file = await (await upload('digits.wav', '0123456789')).json();
  const ask = async (range) => {
    const res = await req('/api/files/' + file.id + '/preview', 'GET', undefined, { headers: { range } });
    return [res.status, await res.text(), res.headers.get('content-range')];
  };
  assert.deepEqual(await ask('bytes=-3'), [206, '789', 'bytes 7-9/10']);
  assert.deepEqual(await ask('bytes=2-'), [206, '23456789', 'bytes 2-9/10']);
  assert.deepEqual(await ask('bytes=0-0'), [206, '0', 'bytes 0-0/10']);
  assert.deepEqual(await ask('bytes=9999-'), [416, '', 'bytes */10']);
  assert.deepEqual(await ask('bytes=-0'), [416, '', 'bytes */10']);
  for (const ignored of ['items=0-1', 'bytes=0-1,3-4', 'bytes=5-2', 'bytes=-']) {
    assert.deepEqual(await ask(ignored), [200, '0123456789', null], ignored);
  }
});

test('checks e-mail addresses and UPC / EAN check digits, but leaves older records editable', async (t) => {
  const { req, login, release, dataDir } = await studio(t);
  await login();
  const post = (path, body) => req(path, 'POST', body);
  assert.equal((await post('/api/contacts', { name: 'Ada', email: 'not-an-email' })).status, 400);
  assert.equal((await post('/api/contacts', { name: 'Ada', email: 'ada@example.org' })).status, 201);
  assert.equal((await post('/api/releases', { title: 'UPC', upc: '036000291452' })).status, 201);
  assert.equal((await post('/api/releases', { title: 'EAN', upc: '4006381333931' })).status, 201);
  assert.equal((await post('/api/releases', { title: 'Faux', upc: '036000291453' })).status, 400);
  assert.equal((await post('/api/releases', { title: 'Court', upc: '12345' })).status, 400);
  const id = await release();
  const legacy = new DatabaseSync(join(dataDir, 'studio.sqlite'));
  legacy.exec("UPDATE releases SET upc='123456789012' WHERE id=" + id);
  legacy.close();
  assert.equal((await req('/api/releases/' + id, 'PATCH', { status: 'published' })).status, 200, 'un ancien code enregistré reste modifiable');
  assert.equal((await req('/api/releases/' + id, 'PATCH', { upc: '123456789013' })).status, 400, 'un nouveau code est contrôlé');
});

test('compresses the studio state and the export for clients that accept gzip', async (t) => {
  const { req, login, release, rawGet } = await studio(t);
  await login();
  await release();
  const expected = await (await req('/api/state')).json();
  for (const path of ['/api/state', '/api/export.json']) {
    const packed = await rawGet(path, { 'accept-encoding': 'gzip' });
    assert.equal(packed.headers['content-encoding'], 'gzip', path);
    assert.equal(packed.headers.vary, 'Accept-Encoding');
    assert.equal(packed.body.length, Number(packed.headers['content-length']));
    const state = JSON.parse(gunzipSync(packed.body));
    assert.deepEqual(state.releases, expected.releases);
    assert.deepEqual(state.tasks, expected.tasks);
    const plain = await rawGet(path, { 'accept-encoding': 'identity' });
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.ok(plain.body.length > packed.body.length * 2, 'la version compressée est nettement plus légère');
  }
  const session = await rawGet('/api/session', { 'accept-encoding': 'gzip' });
  assert.equal(session.headers['content-encoding'], undefined, 'les réponses porteuses de jeton ne sont pas compressées');
});
