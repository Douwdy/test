import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openStudio, schemaVersion } from '../store.mjs';

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'resonance-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const version = (db) => db.prepare('PRAGMA user_version').get().user_version;

test('upgrades a 1.0.0 database that predates tracks.master_id and records the schema version', async (t) => {
  const dir = await folder(t);
  const legacy = new DatabaseSync(join(dir, 'studio.sqlite'));
  legacy.exec(`
    CREATE TABLE releases (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, artist TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'Single', status TEXT NOT NULL DEFAULT 'draft', release_date TEXT, distributor TEXT NOT NULL DEFAULT '', upc TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', cover_id INTEGER, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE tracks (id INTEGER PRIMARY KEY AUTOINCREMENT, release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 1, isrc TEXT NOT NULL DEFAULT '', credits TEXT NOT NULL DEFAULT '', splits TEXT NOT NULL DEFAULT '', lyrics TEXT NOT NULL DEFAULT '', explicit INTEGER NOT NULL DEFAULT 0);
    INSERT INTO releases(title) VALUES ('Ancienne sortie');
    INSERT INTO tracks(release_id, title) VALUES (1, 'Ancienne piste');`);
  assert.equal(version(legacy), 0);
  legacy.close();

  const db = openStudio(dir);
  assert.equal(version(db), schemaVersion);
  assert.ok(db.prepare('PRAGMA table_info(tracks)').all().some((column) => column.name === 'master_id'));
  assert.deepEqual({ ...db.prepare('SELECT title, master_id FROM tracks').get() }, { title: 'Ancienne piste', master_id: null });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM releases').get().n, 1);
  db.close();

  const again = openStudio(dir);
  assert.equal(version(again), schemaVersion, 'rouvrir une base à jour ne rejoue rien');
  assert.equal(again.prepare('SELECT COUNT(*) AS n FROM tracks').get().n, 1);
  again.close();
});

test('refuses a database written by a newer version of the application', async (t) => {
  const dir = await folder(t);
  const db = openStudio(dir);
  db.exec('PRAGMA user_version=99');
  db.close();
  assert.throws(() => openStudio(dir), /schéma 99/);
  const check = new DatabaseSync(join(dir, 'studio.sqlite'));
  assert.equal(version(check), 99, 'la base refusée n’est pas modifiée');
  check.close();
});
