// Parcours dans un vrai navigateur. Facultatif : il s'exécute si Playwright et son Chromium sont installés
// (npm i --no-save playwright && npx playwright install chromium), sinon ces tests sont ignorés.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createStudio } from '../server.mjs';

let browser = null;
try { browser = await createRequire(import.meta.url)('playwright').chromium.launch(); } catch {}
after(() => browser?.close());
const optional = { skip: browser ? false : 'Playwright ou Chromium indisponible (facultatif)' };

const routes = ['overview', 'calendar', 'releases', 'release/1', 'release/1/tracks', 'release/1/files', 'release/1/checklist',
  'tasks', 'masters', 'assets', 'files', 'contacts', 'budget', 'settings'];

async function demoStudio(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'resonance-e2e-'));
  const server = createStudio({ dataDir, demo: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function open(origin, contextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...contextOptions });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) problems.push(message.text()); });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('response', (response) => { if (response.status() >= 400) problems.push(response.status() + ' ' + response.url()); });
  await page.goto(origin);
  await page.waitForSelector('.shell');
  return { context, page, problems };
}

test('every screen loads without errors and fits the screen at 1440, 390 and 320 px', optional, async (t) => {
  const origin = await demoStudio(t);
  for (const width of [1440, 390, 320]) {
    const { context, page, problems } = await open(origin, { viewport: { width, height: 900 } });
    for (const route of routes) {
      await page.evaluate((hash) => { location.hash = hash; }, route);
      await page.waitForTimeout(150);
      const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      assert.ok(scroll <= client, width + ' px, #' + route + ' : la page déborde (' + scroll + ' > ' + client + ')');
    }
    assert.deepEqual(problems, [], width + ' px : erreurs de console ou de réseau');
    await context.close();
  }
});

test('creating a release opens its page without a flash of "introuvable"', optional, async (t) => {
  const { context, page, problems } = await open(await demoStudio(t));
  await page.evaluate(() => { location.hash = 'releases'; });
  await page.click('[data-edit="releases"]');
  await page.waitForSelector('dialog[open]');
  await page.evaluate(() => {
    window.__flashes = 0;
    new MutationObserver(() => { if (document.querySelector('#app').innerText.includes('Sortie introuvable')) window.__flashes++; })
      .observe(document.body, { childList: true, subtree: true });
  });
  await page.fill('input[name=title]', 'Nouvelle lumière');
  await page.click('dialog button[type=submit]');
  await page.waitForSelector('.release-banner h1');
  assert.equal(await page.textContent('.release-banner h1'), 'Nouvelle lumière');
  assert.equal(await page.evaluate(() => window.__flashes), 0);
  assert.deepEqual(problems, []);
  await context.close();
});

test('importing a file the studio already has says so', optional, async (t) => {
  const { context, page } = await open(await demoStudio(t));
  const file = (name, content) => ({ name, mimeType: 'audio/wav', buffer: Buffer.from(content) });
  const toast = () => page.evaluate(() => document.querySelector('#toast').textContent.trim());
  async function send(files) {
    const before = await toast();
    await page.evaluate(() => { location.hash = 'files'; });
    await page.click('button[data-upload]');
    await page.setInputFiles('#upload-input', files);
    await page.click('#import-form button[type=submit]');
    await page.waitForFunction((previous) => {
      const element = document.querySelector('#toast');
      return element.classList.contains('visible') && element.textContent.trim() !== previous;
    }, before);
    return toast();
  }
  assert.equal(await send([file('essai.wav', 'contenu-un')]), 'Fichier importé.');
  assert.match(await send([file('essai.wav', 'contenu-un')]), /identique à la version déjà enregistrée/);
  assert.match(await send([file('essai.wav', 'contenu-un'), file('autre.wav', 'contenu-deux')]), /^1 fichier importé · 1 identique/);
  await context.close();
});

test('hostile titles are shown as text and never run', optional, async (t) => {
  const { context, page } = await open(await demoStudio(t), { bypassCSP: true });
  const hostile = '<img src=x onerror="window.__xss=1">Titre piégé';
  await page.evaluate(() => { location.hash = 'releases'; });
  await page.click('[data-edit="releases"]');
  await page.fill('input[name=title]', hostile);
  await page.click('dialog button[type=submit]');
  await page.waitForSelector('.release-banner h1');
  for (const route of ['overview', 'releases', 'calendar', 'tasks']) {
    await page.evaluate((hash) => { location.hash = hash; }, route);
    await page.waitForTimeout(150);
  }
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Titre');
  await page.waitForSelector('#search-results .search-result');
  assert.equal(await page.evaluate(() => window.__xss), undefined, 'aucun gestionnaire injecté ne s’est exécuté');
  assert.ok((await page.textContent('#search-results')).includes(hostile), 'le titre apparaît tel quel, comme du texte');
  await context.close();
});
