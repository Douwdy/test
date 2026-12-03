import { audioFile, button, bytes, categories, empty, esc, fileUrl, icon, iconButton, imageFile, longDate, slug, videoFile } from './ui.js?v=2';
import { budget, calendar, contacts, library, overview, releaseDetail, releases, settings, shell, taskRow, tasksView } from './views.js?v=3';
import { editForm, importForm, optionsFor, payload, trackOptions } from './forms.js?v=2';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const player = document.querySelector('#player');
const filters = { releases: '', tasks: 'open', files: '' };

let state, session, csrf, toastTimer, filesToUpload = [];
let filterText = '';
const currentMonth = () => {
  const today = new Date();
  return new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1, 12));
};
let month = currentMonth();
let activeUpload = null;
let routeBefore = '';

async function api(url, method = 'GET', body) {
  const headers = {};
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && url !== '/api/login') {
      closeModal();
      showLogin();
    }
    throw new Error(result.error || 'Impossible de joindre le studio.');
  }
  return result;
}

function notify(message, error = false) {
  window.clearTimeout(toastTimer);
  toast.className = 'toast visible' + (error ? ' toast-error' : '');
  toast.innerHTML = icon(error ? 'info' : 'circleCheck', 19) + '<span>' + esc(message) + '</span>';
  toastTimer = window.setTimeout(() => { toast.className = 'toast'; }, 4300);
}

function route() {
  const [page, slugId, tab] = location.hash.slice(1).split('/');
  return {
    page: ['overview', 'calendar', 'releases', 'release', 'tasks', 'masters', 'assets', 'files', 'contacts', 'budget', 'settings'].includes(page) ? page : 'overview',
    id: Number(slugId),
    tab: ['tracks', 'files', 'checklist'].includes(tab) ? tab : 'summary',
  };
}

function find(table, id) {
  return state[table]?.find((item) => item.id === Number(id));
}

function render() {
  if (!state) return;
  const { page, id, tab } = route();
  const views = {
    overview: () => overview(state),
    calendar: () => calendar(state, month),
    releases: () => releases(state, filters.releases),
    release: () => releaseDetail(state, find('releases', id), tab),
    tasks: () => tasksView(state, filters.tasks),
    masters: () => library(state, page, '', filterText),
    assets: () => library(state, page, '', filterText),
    files: () => library(state, page, filters.files, filterText),
    contacts: () => contacts(state),
    budget: () => budget(state),
    settings: () => settings(state, session.max_bytes),
  };
  const sidebar = app.querySelector('.shell')?.classList.contains('sidebar-open');
  const content = views[page]();
  app.innerHTML = shell(page, state, content);
  if (sidebar) toggleSidebar(true);
}

async function refresh() {
  state = await api('/api/state');
  render();
}

function showLogin() {
  state = null;
  csrf = null;
  player.innerHTML = '';
  app.innerHTML = '<div class="login-layout"><div class="login-card"><div class="logo"><span class="logo-mark">' + icon('logo', 25) +
    '</span><span class="wordmark">Résonance</span></div><h1>Votre studio</h1><p>Accès privé au studio</p>' +
    '<form id="login-form"><label><span>Mot de passe</span><input type="password" name="password" autocomplete="current-password" required autofocus></label>' +
    '<p class="form-error" role="alert"></p><button class="button primary" type="submit">' + icon('lock', 17) + ' Se connecter</button></form></div></div>';
  app.querySelector('input').focus();
}

async function init() {
  try {
    session = await api('/api/session');
    if (!session.authenticated) { showLogin(); return; }
    csrf = session.csrf;
    await refresh();
  } catch (error) {
    app.innerHTML = '<div class="login-layout"><div class="login-card">' + empty('info', 'Studio indisponible', error.message,
      button('Réessayer', '', 'data-action="retry"', 'primary')) + '</div></div>';
  }
}

function openModal(title, html, className = '') {
  dialog.className = className;
  dialog.innerHTML = '<div class="modal-head"><h2 id="dialog-title">' + esc(title) + '</h2>' + iconButton('Fermer', 'x', 'data-close') + '</div>' + html;
  if (!dialog.open) dialog.showModal();
  const focus = dialog.querySelector('[autofocus]');
  if (focus) focus.focus();
}

function closeModal() {
  if (activeUpload) return;
  if (dialog.open) dialog.close();
}

function toggleSidebar(open) {
  const shell = app.querySelector('.shell');
  if (!shell) return;
  const isOpen = shell.classList.toggle('sidebar-open', open ?? !shell.classList.contains('sidebar-open'));
  shell.querySelector('.mobile-menu')?.setAttribute('aria-expanded', String(isOpen));
}

function showEditor(table, id, preset = {}) {
  const row = table === 'profile' ? state.profile : find(table, id) || {};
  const view = editForm(table, row, preset, state);
  openModal(view.title, view.html);
}

function showImport(category, release) {
  filesToUpload = [];
  openModal('Importer des fichiers', importForm(category, release, state, session.max_bytes));
}

function showUploadSelection(files) {
  filesToUpload = Array.from(files);
  const selection = document.querySelector('#import-selection');
  selection.innerHTML = filesToUpload.map((file) => '<div><span>' + esc(file.name) + '</span><small>' + bytes(file.size) + '</small></div>').join('');
}

function transfer(file, body, progress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const params = new URLSearchParams({ name: file.name, ...body });
    xhr.open('POST', '/api/files?' + params);
    xhr.setRequestHeader('X-CSRF-Token', csrf);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(event.loaded / event.total);
    };
    xhr.onload = () => {
      // 201 : nouvel original enregistré ; 200 : identique à une version déjà enregistrée, rien n'est créé.
      if (xhr.status >= 200 && xhr.status < 300) return resolve(xhr.status === 200);
      let error;
      try { error = JSON.parse(xhr.responseText).error; } catch {}
      reject(new Error(error || 'Le transfert a échoué.'));
    };
    xhr.onerror = () => reject(new Error('Connexion interrompue pendant le transfert.'));
    xhr.onabort = () => reject(new Error('Transfert annulé.'));
    activeUpload = xhr;
    xhr.send(file);
  });
}

async function importFiles(form) {
  if (!filesToUpload.length) throw new Error('Choisissez au moins un fichier.');
  if (filesToUpload.some((file) => !file.size || file.size > session.max_bytes)) throw new Error('Chaque fichier doit être non vide et respecter la limite du NAS.');
  const metadata = payload(form);
  const selection = document.querySelector('#import-selection');
  const controls = form.querySelectorAll('input, select');
  const cancel = form.querySelector('[data-close]');
  for (const control of controls) control.disabled = true;
  cancel.removeAttribute('data-close');
  cancel.dataset.action = 'cancel-upload';
  cancel.textContent = 'Annuler le transfert';
  const total = filesToUpload.length;
  let completed = 0;
  let duplicates = 0;
  try {
    for (const file of filesToUpload) {
      selection.innerHTML = '<div><span>' + esc(file.name) + '</span><small>' + (completed + 1) + '/' + total + '</small></div>' +
        '<progress max="100" value="0" aria-label="Progression du transfert"></progress>';
      const duplicate = await transfer(file, metadata, (part) => { selection.querySelector('progress').value = Math.round(part * 100); });
      if (duplicate) duplicates++;
      completed++;
    }
  } finally {
    activeUpload = null;
    for (const control of controls) control.disabled = false;
    delete cancel.dataset.action;
    cancel.setAttribute('data-close', '');
    cancel.textContent = 'Annuler';
    filesToUpload = filesToUpload.slice(completed);
    showUploadSelection(filesToUpload);
    if (completed) await refresh();
  }
  closeModal();
  notify(importSummary(total, duplicates));
}

function importSummary(total, duplicates) {
  const added = total - duplicates;
  if (!duplicates) return total === 1 ? 'Fichier importé.' : total + ' fichiers importés.';
  if (!added) {
    return (total === 1 ? 'Ce fichier est identique à la version déjà enregistrée' : 'Ces ' + total + ' fichiers sont identiques aux versions déjà enregistrées') +
      ' : aucune nouvelle version créée.';
  }
  return (added === 1 ? '1 fichier importé' : added + ' fichiers importés') + ' · ' +
    (duplicates === 1 ? '1 identique à une version déjà enregistrée, ignoré.' : duplicates + ' identiques à des versions déjà enregistrées, ignorés.');
}

function showFile(file) {
  if (!file) return;
  const release = find('releases', file.release_id);
  const track = find('tracks', file.track_id);
  const visual = imageFile(file.name) ? '<img class="file-preview" src="' + fileUrl(file) + '" alt="' + esc(file.name) + '">' :
    videoFile(file.name) ? '<video class="file-preview" src="' + fileUrl(file) + '" controls preload="metadata"></video>' :
    audioFile(file.name) ? '<audio controls preload="metadata" src="' + fileUrl(file) + '"></audio>' : '';
  const coverAction = release && file.category === 'graphic' && imageFile(file.name) && release.cover_id !== file.id ?
    button('Utiliser comme pochette', 'image', 'data-cover="' + file.id + '"', 'secondary') : '';
  const finalMaster = track?.master_id === file.id;
  const masterAction = track && file.category === 'master' && !finalMaster ?
    button('Définir comme master final', 'check', 'data-final-master="' + file.id + '"', 'secondary') : '';
  openModal(file.name, '<div class="form-fields file-dialog">' + visual +
    '<div class="file-chips"><span class="tag">' + categories[file.category][0] + '</span><span class="tag">Version ' + file.version + '</span><span class="tag">' +
    bytes(file.size) + '</span>' + (finalMaster ? '<span class="tag final-tag">Master final</span>' : '') + '</div>' +
    (release ? '<p>Sortie associée · <a class="text-link" href="#release/' + release.id + '">' + esc(release.title) + '</a>' + (track ? ' / ' + esc(track.title) : '') + '</p>' : '') +
    (file.notes ? '<p>' + esc(file.notes) + '</p>' : '') +
    (file.share_expires ? '<p class="muted-text">Lien de partage actif jusqu’au ' + longDate(new Date(file.share_expires).toISOString().slice(0, 10)) + '.</p>' : '') +
    '<div class="file-chips">' + coverAction + masterAction +
    (file.share_expires ? button('Révoquer le partage', 'x', 'data-revoke="' + file.id + '"', 'secondary') : '') + '</div></div>' +
    '<div class="modal-actions">' + button('Modifier', 'edit', 'data-edit="files" data-id="' + file.id + '"', 'secondary') +
    '<div class="spacer"></div>' + button('Partager', 'share', 'data-share="' + file.id + '"', 'secondary') + '<a class="button primary" href="' +
    fileUrl(file, 'download') + '">' + icon('download', 17) + ' Télécharger</a></div>');
}

function showShare(file) {
  openModal('Partager le fichier', '<form id="share-form" class="editor" data-id="' + file.id + '"><div class="form-fields"><p class="muted-text">' +
    'Toute personne disposant du lien peut télécharger ce fichier tant que le lien est valide. Le NAS doit être joignable par le destinataire.</p>' +
    (file.share_expires ? '<p class="muted-text">Un nouveau lien remplace le lien actif.</p>' : '') +
    '<label><span>Durée de validité</span><select name="days"><option value="1">1 jour</option><option value="7" selected>7 jours</option><option value="30">30 jours</option></select></label>' +
    '<p class="form-error" role="alert"></p></div><div class="modal-actions"><button type="button" class="button secondary" data-file="' + file.id +
    '">Retour</button><div class="spacer"></div><button type="submit" class="button primary">Créer le lien</button></div></form>');
}

function shareLink(fileId, path) {
  openModal('Lien de téléchargement', '<div class="form-fields"><label><span>Lien de partage</span><input type="url" id="share-url" readonly autofocus value="' +
    esc(new URL(path, location.origin).href) + '"></label></div><div class="modal-actions"><button class="button secondary" data-file="' + fileId +
    '">Retour</button><div class="spacer"></div>' + button('Copier le lien', 'link', 'data-action="copy"', 'primary') + '</div>');
  dialog.querySelector('input').select();
}

function showPlayer(file) {
  if (!file) return;
  const current = player.querySelector('audio');
  if (current?.dataset.id === String(file.id)) {
    if (current.paused) current.play().catch(() => notify('Lecture indisponible pour ce format.', true));
    else current.pause();
    return;
  }
  player.innerHTML = '<div class="player-panel"><span class="tile blue">' + icon('audio', 20) + '</span><div class="row-main"><strong>' + esc(file.name) +
    '</strong><span>Master audio · v' + file.version + '</span></div><audio controls data-id="' + file.id + '" src="' + fileUrl(file) +
    '" aria-label="Lecteur audio"></audio>' + iconButton('Fermer le lecteur', 'x', 'data-action="close-player"') + '</div>';
  player.querySelector('audio').play().catch(() => notify('Lecture indisponible pour ce format.', true));
}

function showSearch() {
  openModal('Rechercher', '<div class="search-modal"><label class="inline-search">' + icon('search', 20) +
    '<input type="search" id="studio-search" autofocus placeholder="Sortie, tâche, fichier, contact…" aria-label="Rechercher dans le studio"></label>' +
    '<div id="search-results"></div></div>', 'search-dialog');
  searchResults('');
}

function searchResults(value) {
  const term = slug(value).trim();
  const output = document.querySelector('#search-results');
  if (!output) return;
  const rows = [
    ...state.releases.map((item) => [item.title, 'Sortie', 'disc', 'href="#release/' + item.id + '"']),
    ...state.tasks.map((item) => [item.title, 'Tâche', 'tasks', 'data-edit="tasks" data-id="' + item.id + '"']),
    ...state.files.map((item) => [item.name, categories[item.category][0], categories[item.category][1], 'data-file="' + item.id + '"']),
    ...state.contacts.map((item) => [item.name, 'Contact', 'users', 'data-edit="contacts" data-id="' + item.id + '"']),
  ].filter(([title, kind]) => !term || slug(title + ' ' + kind).includes(term)).slice(0, term ? 12 : 5);
  output.innerHTML = rows.length ? rows.map(([title, kind, symbol, action]) => {
    const tag = action.startsWith('href') ? 'a' : 'button';
    return '<' + tag + ' class="search-result" ' + action + '><span class="tile lilac">' + icon(symbol, 17) +
      '</span><div class="row-main"><strong>' + esc(title) + '</strong><span>' + kind + '</span></div>' + icon('chevron', 16) + '</' + tag + '>';
  }).join('') : '<p class="muted-text search-none">Aucun résultat.</p>';
}

function showNotifications() {
  const list = state.tasks.filter((task) => !task.done && task.due_date).slice(0, 7);
  openModal('Prochaines échéances', '<div class="notification-list">' + (list.length ? list.map((task) => taskRow(task, state, true)).join('') :
    empty('bell', 'Aucune échéance', 'Les prochaines tâches datées apparaîtront ici.')) + '</div><div class="modal-actions">' +
    '<a class="button secondary" href="#tasks">Voir les tâches</a></div>');
}

function showAccount() {
  openModal(state.profile.studio, '<div class="form-fields"><p class="muted-text">' + esc(state.profile.name || state.profile.artist || 'Espace privé') +
    '</p><a class="button secondary" href="#settings">' + icon('settings', 17) +
    ' Paramètres du studio</a></div>' + (state.demo ? '' : '<div class="modal-actions">' + button('Se déconnecter', 'logout', 'data-action="logout"', 'secondary') + '</div>'));
}

function confirmRemoval(table, id) {
  const item = find(table, id);
  const note = table === 'releases' ? 'Les pistes et tâches de cette sortie seront supprimées. Les fichiers et mouvements associés resteront dans le studio.' :
    table === 'files' ? 'Le fichier original et son lien de partage seront supprimés.' :
      table === 'tracks' ? 'Les fichiers associés à cette piste resteront dans la sortie.' : 'Cette action est définitive.';
  openModal('Confirmer la suppression', '<div class="form-fields"><strong>' + esc(item.title ?? item.name ?? item.label) + '</strong><p class="muted-text">' +
    note + '</p></div><div class="modal-actions"><button type="button" class="button secondary" data-edit="' + table + '" data-id="' + id +
    '">Annuler</button><div class="spacer"></div>' + button('Supprimer', 'trash', 'data-delete="' + table + '" data-id="' + id + '"', 'danger') + '</div>');
}

const actions = {
  retry: init,
  sidebar: () => {
    toggleSidebar();
    const isOpen = app.querySelector('.shell')?.classList.contains('sidebar-open');
    app.querySelector(isOpen ? '.sidebar .nav-item.active' : '.mobile-menu')?.focus();
  },
  search: showSearch,
  notifications: showNotifications,
  user: showAccount,
  'close-player': () => { player.innerHTML = ''; },
  'cancel-upload': () => activeUpload?.abort(),
  logout: async () => { await api('/api/logout', 'POST'); closeModal(); showLogin(); },
  copy: async () => {
    const input = dialog.querySelector('#share-url');
    input.select();
    if (navigator.clipboard) await navigator.clipboard.writeText(input.value);
    else if (!document.execCommand('copy')) throw new Error('Le lien est sélectionné. Copiez-le avec Ctrl+C.');
    notify('Lien copié.');
  },
};

document.addEventListener('click', async (event) => {
  const target = event.target.closest('button, a');
  if (!target) return;
  const data = target.dataset;
  try {
    if (target.matches('a[href^="#"]')) {
      closeModal();
      toggleSidebar(false);
    }
    if (target.hasAttribute('data-close')) { closeModal(); return; }
    if (activeUpload && dialog.contains(target) && data.action !== 'cancel-upload') return;
    if (data.action) { await actions[data.action]?.(); return; }
    if (data.edit) { showEditor(data.edit, data.id, data); return; }
    if (data.upload !== undefined) { showImport(data.upload, data.release); return; }
    if (data.file) { showFile(find('files', data.file)); return; }
    if (data.play) { showPlayer(find('files', data.play)); return; }
    if (data.share) { showShare(find('files', data.share)); return; }
    if (data.remove) { confirmRemoval(data.remove, data.id); return; }
    if (data.filter) { filters[data.filter] = data.value; render(); return; }
    if (data.month) {
      month = data.month === 'today' ? currentMonth() : new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + Number(data.month), 1, 12));
      render();
      return;
    }
    if (data.task) {
      target.disabled = true;
      const task = find('tasks', data.task);
      try {
        await api('/api/tasks/' + task.id, 'PATCH', { done: !task.done });
        await refresh();
        if (dialog.open) showNotifications();
        notify(task.done ? 'Tâche rouverte.' : 'Tâche terminée.');
      } finally { target.disabled = false; }
      return;
    }
    if (data.template) {
      await api('/api/releases/' + data.template + '/checklist', 'POST', {});
      await refresh();
      notify('Rétroplanning créé.');
      return;
    }
    if (data.cover) {
      const file = find('files', data.cover);
      await api('/api/releases/' + file.release_id, 'PATCH', { cover_id: file.id });
      await refresh();
      showFile(find('files', file.id));
      notify('Pochette mise à jour.');
      return;
    }
    if (data.finalMaster) {
      const file = find('files', data.finalMaster);
      await api('/api/tracks/' + file.track_id, 'PATCH', { master_id: file.id });
      await refresh();
      showFile(find('files', file.id));
      notify('Master final enregistré.');
      return;
    }
    if (data.revoke) {
      await api('/api/files/' + data.revoke + '/share', 'DELETE');
      await refresh();
      showFile(find('files', data.revoke));
      notify('Lien révoqué.');
      return;
    }
    if (data.delete) {
      await api('/api/' + data.delete + '/' + data.id, 'DELETE');
      if (data.delete === 'releases' && route().id === Number(data.id)) location.hash = 'releases';
      closeModal();
      await refresh();
      notify('Élément supprimé.');
    }
  } catch (error) { notify(error.message, true); }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.matches('#login-form, #import-form, #share-form, [data-entity]')) return;
  event.preventDefault();
  const submit = form.querySelector('[type=submit]');
  if (submit.disabled) return;
  const issue = form.querySelector('.form-error');
  issue.textContent = '';
  submit.disabled = true;
  try {
    if (form.id === 'login-form') {
      const result = await api('/api/login', 'POST', payload(form));
      csrf = result.csrf;
      await refresh();
    } else if (form.id === 'import-form') {
      await importFiles(form);
    } else if (form.id === 'share-form') {
      const result = await api('/api/files/' + form.dataset.id + '/share', 'POST', payload(form));
      await refresh();
      shareLink(form.dataset.id, result.url);
    } else {
      const { entity, id } = form.dataset;
      const result = await api('/api/' + entity + (id && entity !== 'profile' ? '/' + id : ''), id || entity === 'profile' ? 'PATCH' : 'POST', payload(form));
      closeModal();
      await refresh();
      if (entity === 'releases' && !id) location.hash = 'release/' + result.id;
      if (entity === 'files') showFile(find('files', result.id));
      notify(id ? 'Modifications enregistrées.' : 'Élément créé.');
    }
  } catch (error) { issue.textContent = error.message; }
  finally { submit.disabled = false; }
});

document.addEventListener('change', (event) => {
  const field = event.target;
  if (field.id === 'upload-input') showUploadSelection(field.files);
  if (field.name === 'release_id') {
    const track = field.form?.elements.track_id;
    if (track) track.innerHTML = optionsFor(trackOptions(state, field.value), track.value);
  }
});

document.addEventListener('input', (event) => {
  const field = event.target;
  if (field.id === 'studio-search') searchResults(field.value);
  if (field.hasAttribute('data-local-filter')) {
    filterText = field.value;
    const cursor = field.selectionStart;
    render();
    const next = app.querySelector('[data-local-filter]');
    next.focus();
    if (cursor !== null) next.setSelectionRange(cursor, cursor);
  }
});

for (const name of ['dragover', 'dragleave', 'drop']) {
  dialog.addEventListener(name, (event) => {
    const area = event.target.closest('#drop-area');
    if (!area) return;
    event.preventDefault();
    area.classList.toggle('dragging', name === 'dragover');
    if (name === 'drop' && !activeUpload) showUploadSelection(event.dataTransfer.files);
  });
}

dialog.addEventListener('cancel', (event) => { if (activeUpload) event.preventDefault(); });

window.addEventListener('hashchange', () => {
  if (!state) return;
  closeModal();
  toggleSidebar(false);
  const { page } = route();
  if (page !== routeBefore) filterText = '';
  routeBefore = page;
  render();
  window.scrollTo(0, 0);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !dialog.open && app.querySelector('.sidebar-open')) {
    actions.sidebar();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && state && !activeUpload) {
    event.preventDefault();
    showSearch();
  }
  if (event.key === 'Enter' && event.target.id === 'studio-search') {
    event.preventDefault();
    document.querySelector('#search-results .search-result')?.click();
  }
});

init();
