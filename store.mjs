import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const releaseKinds = ['Single', 'EP', 'Album', 'Compilation'];
export const releaseStatuses = ['draft', 'preparation', 'scheduled', 'published'];
export const taskKinds = ['production', 'distribution', 'promotion', 'admin'];
export const fileKinds = ['master', 'graphic', 'document', 'video', 'other'];

export const shiftDate = (date, offset) => {
  const day = new Date(date + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
};

// Instructions du schéma de la version 1.0.0 (migration 1). Elles sont rejouables sans effet sur une base existante.
const initialSchema = [
  'CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL, studio TEXT NOT NULL, artist TEXT NOT NULL, currency TEXT NOT NULL)',
  "INSERT OR IGNORE INTO profile VALUES(1, '', 'Mon studio', '', 'EUR')",
  'CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL)',
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS releases (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, artist TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'Single', status TEXT NOT NULL DEFAULT 'draft', release_date TEXT, distributor TEXT NOT NULL DEFAULT '', upc TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', cover_id INTEGER REFERENCES files(id) ON DELETE SET NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS tracks (id INTEGER PRIMARY KEY AUTOINCREMENT, release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 1, isrc TEXT NOT NULL DEFAULT '', credits TEXT NOT NULL DEFAULT '', splits TEXT NOT NULL DEFAULT '', lyrics TEXT NOT NULL DEFAULT '', explicit INTEGER NOT NULL DEFAULT 0, master_id INTEGER REFERENCES files(id) ON DELETE SET NULL)",
  "CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, release_id INTEGER REFERENCES releases(id) ON DELETE CASCADE, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'production', due_date TEXT, offset INTEGER, done INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '')",
  "CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, release_id INTEGER REFERENCES releases(id) ON DELETE SET NULL, track_id INTEGER REFERENCES tracks(id) ON DELETE SET NULL, name TEXT NOT NULL, category TEXT NOT NULL, size INTEGER NOT NULL, digest TEXT NOT NULL, disk_name TEXT NOT NULL UNIQUE, version INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '', created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  'CREATE INDEX IF NOT EXISTS files_group ON files(name, category, release_id, track_id)',
  'CREATE TABLE IF NOT EXISTS shares (file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE, digest TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL)',
  "CREATE TABLE IF NOT EXISTS contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '')",
  "CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY AUTOINCREMENT, release_id INTEGER REFERENCES releases(id) ON DELETE SET NULL, label TEXT NOT NULL, amount_cents INTEGER NOT NULL, kind TEXT NOT NULL, date TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '')",
].join(';\n') + ';';

// Chaque entrée fait passer la base de la version i à i+1, enregistrée dans PRAGMA user_version.
// Pour faire évoluer le schéma : ajoutez une entrée à la fin. Ne modifiez jamais une entrée déjà livrée,
// des bases existantes l'ont peut-être déjà exécutée.
const migrations = [
  // 1 : schéma de la 1.0.0. Les bases antérieures à tracks.master_id reçoivent la colonne.
  (db) => {
    db.exec(initialSchema);
    if (!db.prepare('PRAGMA table_info(tracks)').all().some((column) => column.name === 'master_id')) {
      db.exec('ALTER TABLE tracks ADD COLUMN master_id INTEGER REFERENCES files(id) ON DELETE SET NULL');
    }
  },
];

export const schemaVersion = migrations.length;

export function openStudio(dir) {
  mkdirSync(join(dir, 'files'), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'studio.sqlite'));
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000');
  const current = db.prepare('PRAGMA user_version').get().user_version;
  if (current > schemaVersion) {
    db.close();
    throw new Error('Cette base utilise le schéma ' + current + ', plus récent que celui de cette version de Résonance (' +
      schemaVersion + '). Utilisez la version de l’application qui a créé la base, ou une version plus récente.');
  }
  for (let version = current; version < schemaVersion; version++) {
    transaction(db, () => {
      migrations[version](db);
      db.exec('PRAGMA user_version=' + (version + 1));
    });
  }
  return db;
}

export function insert(db, table, row) {
  const columns = Object.keys(row);
  const fields = columns.join(', ');
  const placeholders = columns.map(() => '?').join(', ');
  const id = db.prepare('INSERT INTO ' + table + ' (' + fields + ') VALUES (' + placeholders + ')')
    .run(...Object.values(row)).lastInsertRowid;
  return db.prepare('SELECT * FROM ' + table + ' WHERE id=?').get(id);
}

export function update(db, table, id, row) {
  const assignments = Object.keys(row).map((field) => field + '=?').join(', ');
  if (assignments) db.prepare('UPDATE ' + table + ' SET ' + assignments + ' WHERE id=?').run(...Object.values(row), id);
  return db.prepare('SELECT * FROM ' + table + ' WHERE id=?').get(id);
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const checklist = [
  [-35, 'production', 'Valider les masters définitifs'],
  [-32, 'production', 'Valider la pochette et les déclinaisons'],
  [-30, 'admin', 'Vérifier les crédits, splits et droits'],
  [-28, 'distribution', 'Livrer la sortie au distributeur'],
  [-21, 'promotion', 'Préparer le pré-save et les visuels'],
  [-14, 'promotion', 'Soumettre le pitch Spotify'],
  [-7, 'promotion', 'Planifier les publications et contacter la presse'],
  [0, 'distribution', 'Vérifier les liens de sortie'],
  [7, 'promotion', 'Faire le bilan de la première semaine'],
];

export function addChecklist(db, release) {
  for (const [offset, kind, title] of checklist) {
    insert(db, 'tasks', {
      release_id: release.id, title, offset, kind,
      due_date: release.release_date ? shiftDate(release.release_date, offset) : null,
    });
  }
}

export function publicFile(row) {
  const { disk_name, ...file } = row;
  return file;
}

export function studioState(db, demo) {
  const read = (table, order) => db.prepare('SELECT * FROM ' + table + ' ORDER BY ' + order).all();
  return {
    demo,
    profile: db.prepare('SELECT * FROM profile WHERE id=1').get(),
    releases: read('releases', 'release_date IS NULL, release_date, id DESC'),
    tracks: read('tracks', 'position, id'),
    tasks: read('tasks', 'due_date IS NULL, due_date, id'),
    files: db.prepare('SELECT f.*, s.expires AS share_expires FROM files f LEFT JOIN shares s ON s.file_id=f.id AND s.expires>? ORDER BY f.id DESC')
      .all(Date.now()).map(publicFile),
    contacts: read('contacts', 'name COLLATE NOCASE'),
    budget: read('budget', 'date DESC, id DESC'),
    used_bytes: db.prepare('SELECT COALESCE(SUM(size), 0) AS size FROM files').get().size,
  };
}
