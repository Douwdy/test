import { bytes, categories, esc, icon, imageFile, localDate, statuses, taskTypes } from './ui.js?v=3';

const labels = {
  releases: ['Nouvelle sortie', 'Modifier la sortie'],
  tracks: ['Ajouter une piste', 'Modifier la piste'],
  tasks: ['Nouvelle tâche', 'Modifier la tâche'],
  contacts: ['Nouveau contact', 'Modifier le contact'],
  budget: ['Nouveau mouvement', 'Modifier le mouvement'],
  profile: ['Modifier le profil', 'Modifier le profil'],
  files: ['Modifier le fichier', 'Modifier le fichier'],
};
const input = (name, label, value, options = '') => '<label><span>' + label + '</span><input name="' + name + '" value="' +
  esc(value) + '" ' + options + '></label>';
const area = (name, label, value, placeholder = '') => '<label><span>' + label + '</span><textarea name="' + name +
  '" placeholder="' + esc(placeholder) + '" rows="3">' + esc(value) + '</textarea></label>';
export function optionsFor(choices, value) {
  return choices.map(([id, label]) => '<option value="' + esc(id) + '"' +
    (String(id) === String(value ?? '') ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
}
const choose = (name, label, choices, value) => '<label><span>' + label + '</span><select name="' + name + '">' +
  optionsFor(choices, value) + '</select></label>';
const columns = (...fields) => '<div class="form-cols">' + fields.join('') + '</div>';
const checkbox = (name, label, checked) => '<label class="checkbox-label"><input type="checkbox" name="' + name + '"' +
  (checked ? ' checked' : '') + '><span>' + label + '</span></label>';
const releaseOptions = (state) => [['', 'Aucune sortie'], ...state.releases.map((release) => [release.id, release.title])];
export const trackOptions = (state, release) => [['', 'Aucune piste'], ...state.tracks.filter((track) => track.release_id === Number(release))
  .map((track) => [track.id, track.position + ' · ' + track.title])];
const catOptions = Object.entries(categories).map(([key, [title]]) => [key, title]);

export function editForm(table, row, preset, state) {
  const hasId = Boolean(row.id);
  const title = labels[table][table === 'profile' || hasId ? 1 : 0];
  const required = 'required maxlength="150"';
  const date = 'type="date" min="1900-01-01" max="2199-12-31"';
  const release = row.release_id ?? preset.release ?? '';
  const attachRelease = choose('release_id', 'Sortie associée', releaseOptions(state), release);
  let fields;
  switch (table) {
    case 'releases': {
      const images = state.files.filter((file) => file.release_id === row.id && file.category === 'graphic' && imageFile(file.name));
      fields = input('title', 'Titre de la sortie', row.title, required + ' placeholder="Ex. Horizon Violet" autofocus') +
        input('artist', 'Nom d’artiste', row.artist ?? state.profile.artist, 'maxlength="180"') +
        columns(choose('kind', 'Format', ['Single', 'EP', 'Album', 'Compilation'].map((value) => [value, value]), row.kind ?? 'Single'),
          choose('status', 'Statut', Object.entries(statuses).map(([key, [label]]) => [key, label]), row.status ?? 'draft')) +
        columns(input('release_date', 'Date de sortie', row.release_date ?? preset.date, date),
          input('distributor', 'Distributeur', row.distributor, 'maxlength="180" placeholder="Ex. DistroKid"')) +
        columns(input('upc', 'UPC / EAN', row.upc, 'inputmode="numeric" maxlength="18"'),
          input('link', 'Lien de sortie ou de pré-save', row.link, 'type="url"')) +
        (hasId && images.length ? choose('cover_id', 'Pochette', [['', 'Aucune pochette'], ...images.map((file) => [file.id, file.name])], row.cover_id) : '') +
        area('notes', 'Notes de projet', row.notes, 'Direction artistique, droits, liens et étapes à retenir') +
        (!hasId ? checkbox('checklist', 'Créer le rétroplanning de sortie', true) : '');
      break;
    }
    case 'tracks': {
      const position = state.tracks.filter((track) => track.release_id === Number(release)).reduce((max, track) => Math.max(max, track.position), 0) + 1;
      const masters = state.files.filter((file) => file.category === 'master' && file.track_id === row.id);
      fields = '<input type="hidden" name="release_id" value="' + Number(release) + '">' +
        input('title', 'Titre de la piste', row.title, required + ' autofocus') +
        columns(input('position', 'Numéro de piste', row.position ?? position, 'type="number" min="1" max="999" required'),
          input('isrc', 'Code ISRC', row.isrc, 'maxlength="20" placeholder="Ex. FRABC2612345"')) +
        (masters.length ? choose('master_id', 'Master final', [['', 'Aucun master final'], ...masters.map((file) => [file.id, file.name + ' · v' + file.version])], row.master_id) : '') +
        area('credits', 'Crédits', row.credits, 'Artistes, production, composition et interprétation') +
        area('splits', 'Parts et droits', row.splits, 'Ayants droit, parts convenues et références de déclaration') +
        area('lyrics', 'Paroles', row.lyrics) + checkbox('explicit', 'Contenu explicite', row.explicit);
      break;
    }
    case 'tasks':
      fields = input('title', 'Intitulé', row.title, required + ' autofocus') + columns(
        choose('kind', 'Catégorie', Object.entries(taskTypes), row.kind ?? 'production'),
        input('due_date', 'Échéance', row.due_date ?? preset.date, date)) +
        attachRelease + area('notes', 'Notes et liens', row.notes) + checkbox('done', 'Tâche terminée', row.done);
      break;
    case 'contacts':
      fields = input('name', 'Nom', row.name, required + ' autofocus') +
        input('role', 'Rôle / organisation', row.role, 'maxlength="180" placeholder="Ex. Mastering, presse, label"') +
        columns(input('email', 'E-mail', row.email, 'type="email" maxlength="254"'), input('phone', 'Téléphone', row.phone, 'type="tel" maxlength="80"')) +
        input('link', 'Site web', row.link, 'type="url"') + area('notes', 'Notes', row.notes);
      break;
    case 'budget':
      fields = input('label', 'Libellé', row.label, required + ' autofocus') +
        columns(choose('kind', 'Type de mouvement', [['expense', 'Dépense'], ['income', 'Recette']], row.kind ?? 'expense'),
          input('amount', 'Montant (' + esc(state.profile.currency) + ')', row.amount_cents ? (row.amount_cents / 100).toFixed(2) : '',
            'required inputmode="decimal" placeholder="0,00"')) +
        columns(input('date', 'Date', row.date ?? localDate(), date + ' required'), attachRelease) + area('notes', 'Notes', row.notes);
      break;
    case 'profile':
      fields = input('studio', 'Nom du studio', row.studio, 'required maxlength="100" autofocus') + input('name', 'Votre nom', row.name, 'maxlength="100"') +
        columns(input('artist', 'Artiste par défaut', row.artist, 'maxlength="120"'), input('currency', 'Devise', row.currency, 'required pattern="[A-Za-z]{3}" maxlength="3"'));
      break;
    case 'files':
      fields = input('name', 'Nom du fichier', row.name, 'required maxlength="240" autofocus') +
        choose('category', 'Catégorie', catOptions, row.category) + columns(attachRelease, choose('track_id', 'Piste associée', trackOptions(state, release), row.track_id)) +
        area('notes', 'Notes', row.notes);
      break;
  }
  return {
    title,
    html: '<form class="editor" data-entity="' + table + '" data-id="' + (hasId ? row.id : '') + '"><div class="form-fields">' + fields +
      '<p class="form-error" role="alert"></p></div><div class="modal-actions">' +
      (hasId && table !== 'profile' ? '<button type="button" class="button danger-quiet" data-remove="' + table + '" data-id="' + row.id +
        '">' + icon('trash', 17) + ' Supprimer</button>' : '') + '<div class="spacer"></div><button type="button" class="button secondary" data-close>Annuler</button>' +
      '<button class="button primary" type="submit">' + (hasId || table === 'profile' ? 'Enregistrer' : 'Créer') + '</button></div></form>',
  };
}

export function importForm(category, release, state, maxBytes) {
  return '<form class="editor" id="import-form"><div class="form-fields"><label class="drop-area" id="drop-area">' +
    '<span class="tile lilac">' + icon('upload', 23) + '</span><strong>Déposez vos fichiers ici</strong><span>ou cliquez pour les sélectionner</span>' +
    '<small>' + bytes(maxBytes) + ' maximum par fichier</small><input type="file" id="upload-input" multiple aria-label="Sélectionner des fichiers"></label>' +
    '<div id="import-selection" class="import-selection" aria-live="polite"></div>' +
    choose('category', 'Catégorie', catOptions, category || 'master') +
    columns(choose('release_id', 'Sortie associée', releaseOptions(state), release),
      choose('track_id', 'Piste associée', trackOptions(state, release), '')) +
    input('notes', 'Note', '', 'maxlength="800" placeholder="Ex. Master définitif 24 bits"') +
    '<p class="form-error" role="alert"></p></div><div class="modal-actions"><div class="spacer"></div><button class="button secondary" ' +
    'type="button" data-close>Annuler</button><button class="button primary" type="submit">' + icon('upload', 17) + ' Importer</button></div></form>';
}

export function payload(form) {
  const body = Object.fromEntries(new FormData(form));
  for (const field of form.querySelectorAll('input[type="checkbox"]')) body[field.name] = field.checked;
  return body;
}
