import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStudio } from '../server.mjs';

async function studio(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'resonance-test-'));
  const server = createStudio({ dataDir, password: 'valid-test-password' });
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
  return { req, login, release, upload, dataDir };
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
  assert.equal((await (await upload('mix.wav', 'original master', meta)).json()).id, old.id);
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
