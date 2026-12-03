import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { insert, shiftDate, transaction, update } from './store.mjs';

function exampleAudio(index) {
  const rate = 22050;
  const length = rate * 8;
  const content = Buffer.alloc(44 + length * 2);
  content.write('RIFF', 0);
  content.writeUInt32LE(content.length - 8, 4);
  content.write('WAVEfmt ', 8);
  content.writeUInt32LE(16, 16);
  content.writeUInt16LE(1, 20);
  content.writeUInt16LE(1, 22);
  content.writeUInt32LE(rate, 24);
  content.writeUInt32LE(rate * 2, 28);
  content.writeUInt16LE(2, 32);
  content.writeUInt16LE(16, 34);
  content.write('data', 36);
  content.writeUInt32LE(length * 2, 40);
  const base = [110, 130.81, 146.83, 164.81, 98, 123.47][index % 6];
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const fade = Math.min(t, 1, (8 - t) / 2);
    const chord = Math.sin(t * base * Math.PI * 2) * 0.6 + Math.sin(t * base * 3 * Math.PI) * 0.22 +
      Math.sin(t * base * 4.76 * Math.PI) * (0.18 + 0.08 * Math.sin(t * 3));
    content.writeInt16LE(Math.floor(6600 * fade * chord), 44 + i * 2);
  }
  return content;
}

export function seedDemo(db, folder, artwork) {
  if (db.prepare("SELECT 1 FROM meta WHERE key='demo_seed'").get()) return;
  const today = new Date().toISOString().slice(0, 10);
  transaction(db, () => {
    update(db, 'profile', 1, { name: 'Alex Martin', studio: 'Nova Studio', artist: 'NOVA', currency: 'EUR' });
    const addRelease = (title, kind, status, days, notes) => insert(db, 'releases', {
      title, artist: 'NOVA', kind, status, release_date: shiftDate(today, days),
      distributor: 'DistroKid', notes,
    });
    const horizon = addRelease('Horizon Violet', 'EP', 'scheduled', 15,
      'Un EP entre ambient et électro nocturne. Préparer les déclinaisons de la pochette et les teasers pour la semaine de sortie.');
    const marees = addRelease('Marées nocturnes', 'Single', 'preparation', 43, 'Une sortie pensée pour accompagner le clip.');
    const orage = addRelease('Après l’orage', 'Single', 'draft', 71, 'Démos, références artwork et premier mix.');
    const nuit = addRelease('Nuit magnétique', 'Single', 'published', -29, 'Premier single du projet NOVA.');
    const addFile = (name, category, content, release_id, track_id = null, version = 1) => {
      const disk_name = randomUUID();
      writeFileSync(join(folder, disk_name), content, { mode: 0o600 });
      return insert(db, 'files', {
        release_id, track_id, name, category, size: content.length, version, disk_name,
        digest: createHash('sha256').update(content).digest('hex'),
      });
    };
    for (const [index, release] of [horizon, marees, orage, nuit].entries()) {
      const cover = addFile(['Horizon_Violet_Cover.jpg', 'Marees_Nocturnes_Cover.jpg', 'Apres_Orage_Cover.jpg', 'Nuit_Magnetique_Cover.jpg'][index],
        'graphic', readFileSync(join(artwork, 'sleeve-' + index + '.jpg')), release.id);
      update(db, 'releases', release.id, { cover_id: cover.id });
    }
    const addTrack = (title, release, position) => insert(db, 'tracks', { release_id: release.id, title, position, credits: 'Composition et production : NOVA' });
    const tracks = [
      addTrack('Horizon Violet', horizon, 1), addTrack('Ligne de fuite', horizon, 2),
      addTrack('Lumière lente', horizon, 3), addTrack('Marées nocturnes', marees, 1), addTrack('Nuit magnétique', nuit, 1),
    ];
    tracks.forEach((track, i) => addFile(track.title.replaceAll(' ', '_') + '_Master.wav', 'master', exampleAudio(i), track.release_id, track.id));
    const approved = addFile('Horizon_Violet_Master.wav', 'master', exampleAudio(5), horizon.id, tracks[0].id, 2);
    update(db, 'tracks', tracks[0].id, { master_id: approved.id });
    addFile('Horizon_Violet_Teaser.jpg', 'graphic', readFileSync(join(artwork, 'sleeve-0.jpg')), horizon.id);
    addFile('Kit_presse_NOVA.txt', 'document', Buffer.from('NOVA · Kit presse (exemple)\nProjet électronique indépendant.'), horizon.id);

    for (const [title, kind, days, release, done] of [
      ['Soumettre le pitch Spotify', 'promotion', 1, horizon, 0],
      ['Valider le teaser de sortie', 'production', 3, horizon, 0],
      ['Envoyer le kit presse', 'promotion', 6, horizon, 0],
      ['Programmer les publications', 'promotion', 9, horizon, 0],
      ['Livrer le master au distributeur', 'distribution', 16, marees, 0],
      ['Vérifier les liens de sortie', 'distribution', 15, horizon, 0],
      ['Valider les masters définitifs', 'production', -14, horizon, 1],
      ['Valider la pochette', 'production', -12, horizon, 1],
      ['Vérifier les crédits et les splits', 'admin', -11, horizon, 1],
      ['Livrer la sortie au distributeur', 'distribution', -9, horizon, 1],
      ['Préparer le lien de pré-save', 'promotion', -7, horizon, 1],
    ]) insert(db, 'tasks', { title, kind, due_date: shiftDate(today, days), offset: days - (release.id === horizon.id ? 15 : 43), release_id: release.id, done });
    insert(db, 'contacts', { name: 'Camille Laurent', role: 'Mastering', email: 'camille@example.com' });
    insert(db, 'contacts', { name: 'Jules Moreau', role: 'Presse & médias', email: 'jules@example.com' });
    insert(db, 'budget', { label: 'Mastering EP', amount_cents: 24000, kind: 'expense', date: shiftDate(today, -12), release_id: horizon.id });
    insert(db, 'budget', { label: 'Ventes Bandcamp', amount_cents: 8600, kind: 'income', date: shiftDate(today, -5), release_id: nuit.id });
    db.prepare("INSERT INTO meta(key,value) VALUES ('demo_seed','1')").run();
  });
}
