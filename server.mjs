import http from 'node:http';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, fsyncSync, openSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { isIP } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import { addChecklist, insert, openStudio, publicFile, shiftDate, studioState, transaction, update } from './store.mjs';
import { fileInfo, integer, invalid, record, UserError } from './inputs.mjs';
import { seedDemo } from './demo.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const sha = (data) => createHash('sha256').update(data).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const sessionLength = 7 * 86400;
const jsonTypes = ['releases', 'tracks', 'tasks', 'contacts', 'budget'];
const previewTypes = {
  '.wav': 'audio/wav', '.wave': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.aac': 'audio/aac', '.webm': 'video/webm', '.mp4': 'video/mp4',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif',
};
const staticTypes = { ...previewTypes, '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2' };
const previewType = (name) => previewTypes[extname(name).toLowerCase()];
const graphicImage = (file) => file.category === 'graphic' && previewType(file.name)?.startsWith('image/');
const fileGroup = ' WHERE name=? AND category=? AND release_id IS ? AND track_id IS ?';
const missing = () => { throw new UserError(404, 'Cet élément est introuvable.'); };

function reply(res, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  if (typeof body !== 'string') body = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

// L'état du studio et l'export sont du texte volumineux (paroles, crédits, notes) qui se compresse très
// bien, et l'interface les recharge après chaque modification. Seules ces deux réponses sont compressées :
// aucune ne contient de jeton de session ou de CSRF.
function replyCompressed(req, res, status, value) {
  const body = JSON.stringify(value);
  if (body.length < 1024 || !/\bgzip\b/i.test(req.headers['accept-encoding'] ?? '')) {
    return reply(res, status, body, undefined, { Vary: 'Accept-Encoding' });
  }
  const packed = gzipSync(body, { level: 5 });
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip',
    'Content-Length': packed.length, Vary: 'Accept-Encoding',
  });
  res.end(packed);
}

async function bodyJson(req) {
  if (!/^application\/json(?:$|;)/i.test(req.headers['content-type'] ?? '')) {
    throw new UserError(415, 'Ce formulaire doit être envoyé en JSON.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 128 * 1024) throw new UserError(413, 'Ce formulaire est trop volumineux.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  invalid('Le formulaire est invalide.');
}

function disposition(name) {
  const fallback = name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9._ -]/g, '_') || 'fichier';
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
  return 'attachment; filename="' + fallback + '"; filename*=UTF-8' + "''" + encoded;
}

// Interprète un en-tête Range pour un fichier de `size` octets. Renvoie null quand l'en-tête doit être
// ignoré (unité inconnue, plusieurs plages, syntaxe invalide : RFC 9110 §14.2), 'unsatisfiable' quand la
// plage sort du fichier, sinon { start, end }.
function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  let start;
  let end = size - 1;
  if (match[1]) {
    start = Number(match[1]);
    if (match[2]) {
      if (Number(match[2]) < start) return null;
      end = Math.min(end, Number(match[2]));
    }
  } else {
    const length = Number(match[2]);
    if (length === 0) return 'unsatisfiable';
    start = Math.max(0, size - length);
  }
  return Number.isSafeInteger(start) && start < size ? { start, end } : 'unsatisfiable';
}

async function serveFile(req, res, path, type, name = null) {
  const info = await stat(path).catch((error) => {
    if (error.code === 'ENOENT') missing();
    throw error;
  });
  const headers = { 'Content-Type': type, 'Content-Length': info.size, 'Accept-Ranges': 'bytes' };
  if (name) headers['Content-Disposition'] = disposition(name);
  let start = 0;
  let end = info.size - 1;
  let status = 200;
  const range = req.headers.range ? byteRange(req.headers.range, info.size) : null;
  if (range === 'unsatisfiable') {
    res.writeHead(416, { 'Content-Range': 'bytes */' + info.size });
    res.end();
    return;
  }
  if (range) {
    ({ start, end } = range);
    status = 206;
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + info.size;
    headers['Content-Length'] = end - start + 1;
  }
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || !info.size) res.end();
  else await pipeline(createReadStream(path, { start, end }), res);
}

function bindTrack(db, info) {
  if (info.track_id) {
    const track = db.prepare('SELECT release_id FROM tracks WHERE id=?').get(info.track_id);
    if (!track || (info.release_id && track.release_id !== info.release_id)) invalid('Choisissez une piste de cette sortie.');
    info.release_id = track.release_id;
  }
  if (info.release_id && !db.prepare('SELECT 1 FROM releases WHERE id=?').get(info.release_id)) invalid('Choisissez une sortie existante.');
}

function syncDirectory(path) {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function recoverFileMoves(db, folder) {
  const exists = db.prepare('SELECT 1 FROM files WHERE disk_name=?');
  for (const name of readdirSync(folder)) {
    const staged = /^([0-9a-f-]{36})(?:\.(part|trash))?$/.exec(name);
    if (!staged) continue;
    const original = exists.get(staged[1]);
    if (original && staged[2] === 'trash') renameSync(join(folder, name), join(folder, staged[1]));
    else if (!original || staged[2] === 'part') unlinkSync(join(folder, name));
  }
}

function groupValues(file) {
  return [file.name, file.category, file.release_id, file.track_id];
}

function nextFileVersion(db, file) {
  return db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM files' + fileGroup)
    .get(...groupValues(file)).version + 1;
}

function detachFiles(db, table, id) {
  const field = table === 'releases' ? 'release_id' : 'track_id';
  const files = db.prepare('SELECT * FROM files WHERE ' + field + '=? ORDER BY version, id').all(id);
  for (const file of files) {
    const detached = { release_id: table === 'releases' ? null : file.release_id, track_id: null };
    update(db, 'files', file.id, { ...detached, version: nextFileVersion(db, { ...file, ...detached }) });
  }
}

async function storeUpload(db, folder, req, url, maxSize) {
  const info = fileInfo(url.searchParams);
  bindTrack(db, info);
  if (req.headers['content-length'] === undefined) {
    throw new UserError(411, 'Le transfert doit annoncer la taille du fichier (en-tête Content-Length). ' +
      'Derrière un reverse proxy, activez la mise en tampon des requêtes (avec nginx : proxy_request_buffering on).');
  }
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size <= 0) invalid('Sélectionnez un fichier non vide.');
  if (size > maxSize) throw new UserError(413, 'Le fichier dépasse la limite configurée sur le NAS.');
  const diskName = randomUUID();
  const temp = join(folder, diskName + '.part');
  const final = join(folder, diskName);
  const hash = createHash('sha256');
  const digestStream = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  let renamed = false;
  try {
    await pipeline(req, digestStream, createWriteStream(temp, { flags: 'wx', mode: 0o600, flush: true }));
    const digest = hash.digest('hex');
    const result = transaction(db, () => {
      bindTrack(db, info);
      const duplicate = db.prepare('SELECT * FROM files' + fileGroup + ' AND digest=? ORDER BY version DESC LIMIT 1')
        .get(...groupValues(info), digest);
      if (duplicate) return { file: publicFile(duplicate), duplicate: true };
      const version = nextFileVersion(db, info);
      renameSync(temp, final);
      renamed = true;
      syncDirectory(folder);
      return {
        file: publicFile(insert(db, 'files', { ...info, size, digest, disk_name: diskName, version })),
        duplicate: false,
      };
    });
    if (result.duplicate) await unlink(temp);
    return result;
  } catch (error) {
    await unlink(renamed ? final : temp).catch(() => {});
    if (error.code === 'ENOSPC' || error.code === 'EDQUOT') throw new UserError(507, 'L’espace disponible sur le NAS est insuffisant.');
    throw error;
  }
}

function removeFile(db, folder, row) {
  const original = join(folder, row.disk_name);
  const trash = original + '.trash';
  let moved = false;
  try {
    transaction(db, () => {
      try {
        renameSync(original, trash);
        moved = true;
        syncDirectory(folder);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      db.prepare('DELETE FROM files WHERE id=?').run(row.id);
    });
  } catch (error) {
    if (moved) renameSync(trash, original);
    throw error;
  }
  if (moved) {
    try { unlinkSync(trash); } catch (error) { console.error('Nettoyage du stockage impossible', error.code); }
  }
}

function ics(state, instance) {
  const safe = (value) => String(value).replaceAll('\\', '\\\\').replace(/\r\n|\r|\n/g, '\\n').replaceAll(';', '\\;').replaceAll(',', '\\,');
  function fold(line) {
    const parts = [''];
    for (const char of line) {
      if (Buffer.byteLength(parts.at(-1) + char) > 75) parts.push(' ');
      parts[parts.length - 1] += char;
    }
    return parts.join('\r\n');
  }
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Resonance//Studio//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Résonance'];
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const event = (id, day, title) => {
    if (!day) return;
    lines.push('BEGIN:VEVENT', 'UID:' + id + '@' + instance, 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + day.replaceAll('-', ''), 'SUMMARY:' + safe(title), 'END:VEVENT');
  };
  state.releases.forEach((release) => event('release-' + release.id, release.release_date, 'Sortie · ' + release.title));
  state.tasks.filter((task) => !task.done).forEach((task) => event('task-' + task.id, task.due_date, task.title));
  lines.push('END:VCALENDAR', '');
  return lines.map(fold).join('\r\n');
}

export function createStudio(options = {}) {
  const dataDir = resolve(options.dataDir ?? process.env.DATA_DIR ?? './data');
  const demo = options.demo ?? process.env.DEMO_MODE === '1';
  const password = options.password ?? process.env.STUDIO_PASSWORD ?? '';
  const secure = options.secure ?? process.env.COOKIE_SECURE === '1';
  // À n'activer que si un reverse proxy est le seul point d'entrée : l'adresse du visiteur est alors la
  // dernière entrée de X-Forwarded-For, celle que le proxy a ajoutée lui-même.
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY === '1';
  const maxSize = integer(options.maxUploadMb ?? process.env.MAX_UPLOAD_MB ?? 4096, 1, 2000000) * 1024 * 1024;
  if (!demo && (password.length < 12 || password.length > 1024)) {
    throw new Error('Configurez STUDIO_PASSWORD avec un mot de passe de 12 à 1 024 caractères.');
  }
  const db = openStudio(dataDir);
  const folder = join(dataDir, 'files');
  recoverFileMoves(db, folder);
  const getMeta = (key) => db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value;
  const setMeta = (key, value) => db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)').run(key, value);
  const instance = getMeta('instance') ?? randomUUID();
  setMeta('instance', instance);
  const salt = getMeta('salt') ?? token();
  setMeta('salt', salt);
  const passwordHash = scryptSync(password, salt, 32).toString('hex');
  if (getMeta('password_hash') !== passwordHash) transaction(db, () => {
    db.exec('DELETE FROM sessions');
    setMeta('password_hash', passwordHash);
  });
  if (demo) seedDemo(db, folder, join(root, 'static/images'));
  const loginAttempts = new Map();

  function clientAddress(req) {
    if (trustProxy) {
      const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim();
      if (isIP(forwarded)) return forwarded;
    }
    return req.socket.remoteAddress;
  }

  function cookie(res, value, maxAge) {
    res.setHeader('Set-Cookie', 'resonance=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : ''));
  }

  function userSession(req) {
    const value = /(?:^|;\s*)resonance=([\w-]{43})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
    if (!value) return null;
    return db.prepare('SELECT * FROM sessions WHERE key=? AND expires>?').get(sha(value), Date.now());
  }

  function session(req, res) {
    const prior = userSession(req);
    if (prior) return prior;
    const value = token();
    const csrf = token();
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(sha(value), csrf, Date.now() + sessionLength * 1000);
    cookie(res, value, sessionLength);
    return { csrf };
  }

  function lookup(table, id) {
    const found = db.prepare('SELECT * FROM ' + table + ' WHERE id=?').get(id);
    return found ?? missing();
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const method = req.method;
    const reading = method === 'GET' || method === 'HEAD';
    if (path === '/health' && method === 'GET') return reply(res, 200, { ok: true });
    if (reading && (path === '/' || /^\/static\/(?:images\/)?[\w.-]+$/.test(path))) {
      const file = path === '/' ? join(root, 'static/index.html') : join(root, path.slice(1));
      const mime = staticTypes[extname(file)];
      if (!mime) missing();
      if (path.startsWith('/static/')) res.setHeader('Cache-Control', 'public, max-age=3600');
      return serveFile(req, res, file, mime);
    }
    if (reading && /^\/share\/[\w-]{43}$/.test(path)) {
      const shared = db.prepare('SELECT f.* FROM shares s JOIN files f ON f.id=s.file_id WHERE s.digest=? AND s.expires>?')
        .get(sha(path.split('/').pop()), Date.now());
      if (!shared) missing();
      return serveFile(req, res, join(folder, shared.disk_name), 'application/octet-stream', shared.name);
    }
    if (!path.startsWith('/api/')) missing();
    const existing = userSession(req);
    if (path === '/api/session' && method === 'GET') {
      const active = existing ?? (demo ? session(req, res) : null);
      return reply(res, 200, { authenticated: Boolean(active), csrf: active?.csrf, demo, max_bytes: maxSize });
    }
    if (path === '/api/login' && method === 'POST') {
      const input = (await bodyJson(req)).password;
      const now = Date.now();
      for (const [ip, item] of loginAttempts) if (now >= item.until) loginAttempts.delete(ip);
      const ip = clientAddress(req);
      const attempt = loginAttempts.get(ip) ?? { count: 0, until: now + 15 * 60 * 1000 };
      if (attempt.count >= 12) {
        const seconds = Math.ceil((attempt.until - now) / 1000);
        const minutes = Math.ceil(seconds / 60);
        throw new UserError(429, 'Trop de tentatives. Réessayez dans ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.'),
          { 'Retry-After': String(seconds) });
      }
      if (typeof input !== 'string' || input.length > 1024 ||
          !timingSafeEqual(Buffer.from(sha(input)), Buffer.from(sha(password)))) {
        loginAttempts.set(ip, { ...attempt, count: attempt.count + 1 });
        throw new UserError(401, 'Mot de passe incorrect.');
      }
      loginAttempts.delete(ip);
      return reply(res, 200, { csrf: session(req, res).csrf });
    }
    if (!existing) throw new UserError(401, 'Connectez-vous pour accéder au studio.');
    if (!reading && req.headers['x-csrf-token'] !== existing.csrf) throw new UserError(403, 'Session expirée. Actualisez la page.');
    if (path === '/api/logout' && method === 'POST') {
      db.prepare('DELETE FROM sessions WHERE key=?').run(existing.key);
      cookie(res, '', 0);
      return reply(res, 200, { ok: true });
    }
    if (path === '/api/state' && method === 'GET') return replyCompressed(req, res, 200, studioState(db, demo));
    if (path === '/api/export.json' && method === 'GET') {
      res.setHeader('Content-Disposition', disposition('resonance-metadonnees.json'));
      return replyCompressed(req, res, 200, { schema: 1, exported: new Date().toISOString(), ...studioState(db, demo) });
    }
    if (path === '/api/calendar.ics' && method === 'GET') {
      res.setHeader('Content-Disposition', disposition('resonance-calendrier.ics'));
      return reply(res, 200, ics(studioState(db, demo), instance), 'text/calendar; charset=utf-8');
    }
    if (path === '/api/profile' && method === 'PATCH') {
      const body = await bodyJson(req);
      return reply(res, 200, update(db, 'profile', 1, record('profile', body, lookup('profile', 1))));
    }
    if (path === '/api/files' && method === 'POST') {
      const received = await storeUpload(db, folder, req, url, maxSize);
      return reply(res, received.duplicate ? 200 : 201, received.file);
    }
    const match = /^\/api\/(releases|tracks|tasks|contacts|budget|files)(?:\/(\d+))?(?:\/([a-z]+))?$/.exec(path);
    if (!match) missing();
    const [, table, identifier, action] = match;
    const id = identifier ? integer(identifier) : null;

    if (table === 'files' && id) {
      const file = lookup('files', id);
      if (reading && action === 'preview') {
        const mime = previewType(file.name);
        if (!mime) throw new UserError(415, 'Aperçu indisponible pour ce format.');
        return serveFile(req, res, join(folder, file.disk_name), mime);
      }
      if (reading && action === 'download') return serveFile(req, res, join(folder, file.disk_name), 'application/octet-stream', file.name);
      if (action === 'share' && method === 'POST') {
        const days = integer((await bodyJson(req)).days ?? 7, 1, 30);
        const value = token();
        const expires = Date.now() + days * 86400000;
        db.prepare('INSERT OR REPLACE INTO shares VALUES (?,?,?)').run(id, sha(value), expires);
        return reply(res, 200, { url: '/share/' + value, expires });
      }
      if (action === 'share' && method === 'DELETE') {
        db.prepare('DELETE FROM shares WHERE file_id=?').run(id);
        return reply(res, 200, { ok: true });
      }
      if (!action && method === 'DELETE') {
        removeFile(db, folder, file);
        return reply(res, 200, { ok: true });
      }
      if (!action && method === 'PATCH') {
        const body = await bodyJson(req);
        const values = fileInfo(new URLSearchParams(Object.entries({ ...file, ...body }).filter(([, value]) => value != null)));
        bindTrack(db, values);
        return reply(res, 200, publicFile(transaction(db, () => {
          const changedGroup = ['name', 'category', 'release_id', 'track_id'].some((key) => file[key] !== values[key]);
          if (changedGroup) {
            values.version = nextFileVersion(db, values);
            db.prepare('UPDATE releases SET cover_id=NULL WHERE cover_id=? AND (id IS NOT ? OR ? = 0)').run(id, values.release_id, Number(Boolean(graphicImage(values))));
            db.prepare('UPDATE tracks SET master_id=NULL WHERE master_id=? AND (id IS NOT ? OR ? != ?)').run(id, values.track_id, values.category, 'master');
          }
          return update(db, table, id, values);
        })));
      }
      missing();
    }
    if (!jsonTypes.includes(table)) missing();

    if (table === 'releases' && id && action === 'checklist' && method === 'POST') {
      const release = lookup(table, id);
      if (db.prepare('SELECT 1 FROM tasks WHERE release_id=? AND offset IS NOT NULL').get(id)) {
        throw new UserError(409, 'Cette sortie possède déjà une checklist.');
      }
      transaction(db, () => addChecklist(db, release));
      return reply(res, 200, { ok: true });
    }
    if (action) missing();
    if (method === 'DELETE' && id) {
      lookup(table, id);
      transaction(db, () => {
        if (table === 'releases' || table === 'tracks') detachFiles(db, table, id);
        db.prepare('DELETE FROM ' + table + ' WHERE id=?').run(id);
      });
      return reply(res, 200, { ok: true });
    }
    if ((method === 'POST' && !id) || (method === 'PATCH' && id)) {
      const body = await bodyJson(req);
      const before = id ? lookup(table, id) : {};
      const values = record(table, body, before);
      if (values.release_id && !db.prepare('SELECT 1 FROM releases WHERE id=?').get(values.release_id)) invalid('Choisissez une sortie existante.');
      if (table === 'tracks' && id && values.release_id !== before.release_id) invalid('Cette piste appartient à sa sortie d’origine.');
      if (table === 'tracks' && id && Object.hasOwn(body, 'master_id')) {
        values.master_id = body.master_id ? integer(body.master_id) : null;
        if (values.master_id) {
          const master = lookup('files', values.master_id);
          if (master.track_id !== id || master.category !== 'master') invalid('Sélectionnez un master associé à cette piste.');
        }
      }
      if (table === 'releases' && id && Object.hasOwn(body, 'cover_id')) {
        values.cover_id = body.cover_id ? integer(body.cover_id) : null;
        if (values.cover_id) {
          const cover = lookup('files', values.cover_id);
          if (cover.release_id !== id || !graphicImage(cover)) {
            invalid('Sélectionnez une image associée à cette sortie.');
          }
        }
      }
      if (table === 'tasks' && id && (values.due_date !== before.due_date || values.release_id !== before.release_id)) values.offset = null;
      const row = transaction(db, () => {
        const saved = id ? update(db, table, id, values) : insert(db, table, values);
        if (table === 'releases' && !id && body.checklist === true) addChecklist(db, saved);
        if (table === 'releases' && id && before.release_date !== saved.release_date) {
          const tasks = db.prepare('SELECT id, offset FROM tasks WHERE release_id=? AND offset IS NOT NULL').all(id);
          for (const task of tasks) update(db, 'tasks', task.id, { due_date: saved.release_date ? shiftDate(saved.release_date, task.offset) : null });
        }
        return saved;
      });
      return reply(res, id ? 200 : 201, row);
    }
    missing();
  }

  const server = http.createServer({ requestTimeout: 0, headersTimeout: 15000 }, (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'");
    res.setTimeout(120000, () => res.destroy());
    handle(req, res).catch((error) => {
      if (res.destroyed || res.headersSent) { res.destroy(); return; }
      req.resume();
      if (!(error instanceof UserError)) console.error(error);
      reply(res, error.status ?? 500, { error: error.status ? error.message : 'Une erreur est survenue. Consultez les journaux du studio.' },
        undefined, error.headers);
    });
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const server = createStudio();
  server.listen(port, host, () => console.log('Résonance écoute sur ' + host + ':' + port));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
}
