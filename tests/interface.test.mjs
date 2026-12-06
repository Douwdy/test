// Tests de l'interface sans navigateur ni dépendance : les écrans sont des fonctions qui produisent du HTML,
// on vérifie ici ce HTML. Les URL à ?v= doivent rester celles qu'utilisent les modules eux-mêmes, sans quoi
// Node charge deux copies de ui.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytes, importSummary, localDate, longDate, plural, shortDate } from '../static/ui.js?v=3';
import { budget, calendar, contacts, library, overview, releaseDetail, releases, settings, shell, taskRow, tasksView } from '../static/views.js?v=4';
import { editForm } from '../static/forms.js?v=3';

const day = (offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return localDate(date);
};

function makeState(overrides = {}) {
  return {
    demo: false,
    used_bytes: 6144,
    profile: { name: 'Alex Martin', studio: 'Nova Studio', artist: 'NOVA', currency: 'EUR' },
    releases: [{ id: 1, title: 'Horizon Violet', artist: 'NOVA', kind: 'EP', status: 'scheduled', release_date: day(15), distributor: 'DistroKid', upc: '', link: 'https://example.org/horizon', notes: 'Notes de projet', cover_id: 7 }],
    tracks: [{ id: 1, release_id: 1, title: 'Ligne de fuite', position: 1, isrc: '', credits: '', splits: '', lyrics: '', explicit: 0, master_id: 9 }],
    tasks: [
      { id: 1, release_id: 1, title: 'Soumettre le pitch', kind: 'promotion', due_date: day(1), offset: -14, done: 0, notes: '' },
      { id: 2, release_id: 1, title: 'Valider la pochette', kind: 'production', due_date: day(-3), offset: -18, done: 0, notes: '' },
      { id: 3, release_id: 1, title: 'Livrer le master', kind: 'distribution', due_date: day(-9), offset: null, done: 1, notes: '' },
    ],
    files: [
      { id: 7, release_id: 1, track_id: null, name: 'cover.jpg', category: 'graphic', size: 2048, version: 1, notes: '', created: '2026-12-01 10:00:00' },
      { id: 9, release_id: 1, track_id: 1, name: 'master.wav', category: 'master', size: 4096, version: 2, notes: '', created: '2026-12-02 10:00:00' },
    ],
    contacts: [{ id: 1, name: 'Camille Laurent', role: 'Mastering', email: 'camille@example.com', phone: '', link: '', notes: '' }],
    budget: [
      { id: 1, release_id: 1, label: 'Mastering', amount_cents: 24000, kind: 'expense', date: day(-5), notes: '' },
      { id: 2, release_id: null, label: 'Ventes', amount_cents: 8600, kind: 'income', date: day(-2), notes: '' },
    ],
    ...overrides,
  };
}

const hostile = '"><img src=x onerror=alert(1)><script>alert(2)</script>\' onfocus="alert(3)';

function hostileState() {
  const state = makeState();
  state.profile = { name: hostile, studio: hostile, artist: hostile, currency: 'EUR' };
  Object.assign(state.releases[0], { title: hostile, artist: hostile, distributor: hostile, notes: hostile, link: 'https://example.org/' + hostile });
  Object.assign(state.tracks[0], { title: hostile, isrc: hostile });
  for (const task of state.tasks) task.title = hostile;
  for (const file of state.files) Object.assign(file, { name: hostile, notes: hostile });
  Object.assign(state.contacts[0], { name: hostile, role: hostile, email: hostile, phone: hostile, link: 'https://example.org/' + hostile, notes: hostile });
  for (const entry of state.budget) entry.label = hostile;
  return state;
}

function assertInert(html, label) {
  assert.ok(!html.includes('<img src=x'), label + ' : une balise a été injectée');
  assert.ok(!html.includes('<script'), label + ' : un script a été injecté');
  assert.ok(!html.includes('onfocus="alert'), label + ' : un attribut a été injecté');
}

test('escapes user text in every screen', () => {
  const state = hostileState();
  const release = state.releases[0];
  const month = new Date(Date.UTC(Number(release.release_date.slice(0, 4)), Number(release.release_date.slice(5, 7)) - 1, 1, 12));
  const screens = {
    overview: overview(state),
    releases: releases(state, ''),
    'release summary': releaseDetail(state, release, 'summary'),
    'release tracks': releaseDetail(state, release, 'tracks'),
    'release files': releaseDetail(state, release, 'files'),
    'release checklist': releaseDetail(state, release, 'checklist'),
    tasks: tasksView(state, 'all'),
    calendar: calendar(state, month),
    masters: library(state, 'masters', '', ''),
    assets: library(state, 'assets', '', ''),
    files: library(state, 'files', '', hostile),
    contacts: contacts(state),
    budget: budget(state),
    settings: settings(state, 1024),
    shell: shell('overview', state, ''),
    'task row': taskRow(state.tasks[0], state),
  };
  for (const [name, html] of Object.entries(screens)) assertInert(html, name);
  assert.ok(screens.overview.includes('&lt;script&gt;alert(2)&lt;/script&gt;'), 'le texte reste lisible, sous forme échappée');
});

test('escapes user text inside form fields', () => {
  const state = hostileState();
  for (const [table, row] of [['releases', state.releases[0]], ['tracks', state.tracks[0]], ['contacts', state.contacts[0]], ['files', state.files[0]]]) {
    assertInert(editForm(table, row, {}, state).html, 'formulaire ' + table);
  }
});

test('names the top bar controls after their visible text', () => {
  const html = shell('overview', makeState(), '');
  const search = /<button[^>]*class="search-trigger"[^>]*>/.exec(html)[0];
  assert.ok(!search.includes('aria-label'), 'le nom accessible vient du texte « Rechercher »');
  assert.ok(search.includes('aria-keyshortcuts="Control+K"'));
  assert.ok(html.includes('<kbd aria-hidden="true">Ctrl K</kbd>'));
  const account = /<button[^>]*class="user-trigger"[^>]*>/.exec(html)[0];
  assert.ok(!account.includes('aria-label'));
  assert.ok(html.includes('<span class="avatar" aria-hidden="true">AM</span><span class="user-name">Alex Martin</span>'));
});

test('shows the next release with its countdown and its cover', () => {
  const withCover = overview(makeState());
  assert.ok(withCover.includes('J−15'));
  assert.ok(withCover.includes('class="hero-sleeve"') && withCover.includes('/api/files/7/preview'));
  assert.ok(withCover.includes('Horizon Violet'));
  const state = makeState();
  state.releases[0].cover_id = null;
  assert.ok(!overview(state).includes('hero-sleeve'));
  state.releases[0].release_date = null;
  assert.ok(overview(state).includes('hero-empty'));
});

test('puts the calendar agenda after the grid and each event on its day', () => {
  const state = makeState();
  state.releases[0].release_date = '2027-01-21';
  state.tasks = [{ id: 1, release_id: 1, title: 'Envoyer le kit presse', kind: 'promotion', due_date: '2027-01-07', offset: null, done: 0, notes: '' }];
  const html = calendar(state, new Date(Date.UTC(2027, 0, 1, 12)));
  assert.ok(html.indexOf('class="calendar-grid"') < html.indexOf('class="mobile-agenda"'), 'l’agenda mobile suit la grille');
  const cells = html.split('<div class="calendar-cell').slice(1);
  const cell = (date) => cells.find((part) => part.includes('data-date="' + date + '"'));
  assert.ok(cell('2027-01-21').includes('release-event') && cell('2027-01-21').includes('Horizon Violet'));
  assert.ok(cell('2027-01-07').includes('Envoyer le kit presse'));
  assert.ok(!cell('2027-01-08').includes('Envoyer le kit presse'));
  const agenda = html.slice(html.indexOf('class="mobile-agenda"'));
  assert.ok(agenda.includes('7 janv') && agenda.includes('21 janv'));
  assert.ok(html.includes('/api/calendar.ics'));
});

test('flags late and imminent tasks and leaves finished ones alone', () => {
  const state = makeState();
  const [soon, late, done] = state.tasks.map((task) => taskRow(task, state));
  assert.ok(late.includes('due late') && late.includes('En retard'));
  assert.ok(soon.includes('due soon') && soon.includes('Demain'));
  assert.ok(!done.includes('late') && done.includes('completed'));
  assert.ok(done.includes('aria-pressed="true"') && soon.includes('aria-pressed="false"'));
});

test('words the import summary for new files, duplicates and a mix of both', () => {
  assert.equal(importSummary(1, 0), 'Fichier importé.');
  assert.equal(importSummary(3, 0), '3 fichiers importés.');
  assert.equal(importSummary(1, 1), 'Ce fichier est identique à la version déjà enregistrée : aucune nouvelle version créée.');
  assert.equal(importSummary(2, 2), 'Ces 2 fichiers sont identiques aux versions déjà enregistrées : aucune nouvelle version créée.');
  assert.equal(importSummary(2, 1), '1 fichier importé · 1 identique à une version déjà enregistrée, ignoré.');
  assert.equal(importSummary(4, 3), '1 fichier importé · 3 identiques à des versions déjà enregistrées, ignorés.');
});

test('formats sizes, dates and counts in French', () => {
  assert.equal(bytes(0), '0 o');
  assert.equal(bytes(1536), '1,5 Ko');
  assert.equal(bytes(5 * 1024 * 1024), '5 Mo');
  assert.equal(longDate('2026-12-18'), '18 décembre 2026');
  assert.equal(shortDate('2027-01-21'), '21 janv');
  assert.equal(shortDate(null), 'Sans date');
  assert.equal(plural(1, 'fichier'), '1 fichier');
  assert.equal(plural(2, 'fichier'), '2 fichiers');
});

test('builds the edit forms with the right fields and actions', () => {
  const state = makeState();
  const created = editForm('releases', {}, {}, state);
  assert.equal(created.title, 'Nouvelle sortie');
  assert.ok(created.html.includes('name="title"') && created.html.includes('name="checklist" checked'));
  assert.ok(!created.html.includes('data-remove'), 'pas de suppression pour une sortie qui n’existe pas encore');

  const edited = editForm('releases', state.releases[0], {}, state);
  assert.equal(edited.title, 'Modifier la sortie');
  assert.ok(edited.html.includes('data-id="1"') && edited.html.includes('data-remove="releases"'));
  assert.ok(edited.html.includes('name="cover_id"') && edited.html.includes('cover.jpg'));

  const track = editForm('tracks', {}, { release: '1' }, state);
  assert.ok(track.html.includes('<input type="hidden" name="release_id" value="1">'));
  assert.ok(track.html.includes('name="position" value="2"'), 'la piste suivante reçoit le numéro suivant');

  const expense = editForm('budget', state.budget[0], {}, state);
  assert.ok(expense.html.includes('Montant (EUR)') && expense.html.includes('value="240.00"'));
  assert.ok(editForm('contacts', {}, {}, state).html.includes('type="email"'));
  assert.ok(!editForm('profile', state.profile, {}, state).html.includes('data-remove'));
});

test('says so when a release does not exist', () => {
  assert.ok(releaseDetail(makeState(), undefined, 'summary').includes('Sortie introuvable'));
});
