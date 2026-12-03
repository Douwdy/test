import { ago, art, audioFile, badge, button, bytes, categories, createdDate, delta, empty, esc, fileUrl, icon, iconButton,
  imageFile, initials, localDate, longDate, monthLabel, pageTitle, plural, shortDate, slug, statuses, taskTypes } from './ui.js?v=2';

export const nav = [
  ['Espace de travail', [
    ['overview', 'Vue d’ensemble', 'home'], ['calendar', 'Calendrier', 'calendar'], ['releases', 'Sorties', 'disc'], ['tasks', 'Tâches', 'tasks'],
  ]],
  ['Bibliothèque', [
    ['masters', 'Masters audio', 'audio'], ['assets', 'Assets graphiques', 'image'], ['files', 'Tous les fichiers', 'folder'],
  ]],
  ['Gestion', [
    ['contacts', 'Contacts', 'users'], ['budget', 'Budget', 'wallet'], ['settings', 'Paramètres', 'settings'],
  ]],
];
export const titleFor = (name) => nav.flatMap(([, items]) => items).find(([key]) => key === name)?.[1] ?? 'Vue d’ensemble';
const createRelease = () => button('Nouvelle sortie', 'plus', 'data-edit="releases"', 'primary');
const upload = (category = '', releaseId = '') => button('Importer un fichier', 'upload', 'data-upload="' + category + '" data-release="' + releaseId + '"', 'primary');
const editAction = (name, id) => 'data-edit="' + name + '" data-id="' + (id ?? '') + '"';
const toView = (path, label) => '<a class="text-link" href="#' + path + '">' + label + '</a>';

export function shell(page, state, content) {
  const { profile, demo } = state;
  const reminders = state.tasks.some((task) => !task.done && task.due_date && delta(task.due_date) <= 7);
  const trail = page === 'release' ? '<a href="#releases">Sorties</a>' + icon('chevron', 14) + '<strong>Fiche de sortie</strong>' : '<strong>' + titleFor(page) + '</strong>';
  return '<div class="shell"><aside class="sidebar" id="sidebar"><a class="logo" href="#overview" aria-label="Résonance, vue d’ensemble">' +
    '<span class="logo-mark">' + icon('logo', 22) + '</span><span class="wordmark">Résonance</span></a>' +
    '<nav aria-label="Navigation principale">' + nav.map(([group, entries]) => '<div class="nav-group"><div class="nav-label">' + group + '</div>' +
      entries.map(([key, title, symbol]) => {
        const active = page === key || (key === 'releases' && page === 'release');
        return '<a class="nav-item' + (active ? ' active' : '') + '" href="#' + key + '"' + (active ? ' aria-current="page"' : '') + '>' +
          icon(symbol, 18) + '<span>' + title + '</span></a>';
      }).join('') + '</div>').join('') + '</nav>' +
    '<div class="side-footer"><div class="storage"><span class="storage-icon">' + icon('drive', 18) + '</span><div><strong>Stockage local</strong><small>' + bytes(state.used_bytes) + ' utilisés</small></div></div>' +
    (demo ? '<span class="demo-label">Espace de démonstration</span>' : '') + '</div></aside>' +
    '<button class="nav-overlay" type="button" data-action="sidebar" aria-label="Fermer le menu"></button>' +
    '<div class="workspace"><header class="topbar"><div class="breadcrumb">' +
    iconButton('Ouvrir le menu', 'menu', 'data-action="sidebar" aria-controls="sidebar" aria-expanded="false"', 'mobile-menu') +
    '<span>' + esc(profile.studio) + '</span>' + icon('chevron', 16) + trail + '</div><div class="top-actions">' +
    '<button type="button" class="search-trigger" data-action="search" aria-keyshortcuts="Control+K" title="Rechercher dans le studio">' + icon('search', 18) + '<span>Rechercher</span><kbd aria-hidden="true">Ctrl K</kbd></button>' +
    '<button type="button" class="icon-button notification" data-action="notifications" aria-label="Échéances à venir" title="Échéances à venir">' + icon('bell', 18) + (reminders ? '<i></i>' : '') + '</button>' +
    '<button type="button" class="user-trigger" data-action="user" title="Compte et profil"><span class="avatar" aria-hidden="true">' + esc(initials(profile.name || profile.studio)) +
    '</span><span class="user-name">' + esc(profile.name || profile.studio) + '</span>' + icon('down', 14) + '</button></div></header>' +
    '<main id="main" class="main-content">' + content + '</main></div></div>';
}

function releaseRow(release, state) {
  const count = state.tracks.filter((track) => track.release_id === release.id).length;
  return '<a class="release-row" href="#release/' + release.id + '">' + art(release) +
    '<div class="row-main"><strong>' + esc(release.title) + '</strong><span>' + esc(release.kind) + (count ? ' · ' + plural(count, 'titre') : '') + (release.artist ? ' · ' + esc(release.artist) : '') + '</span></div>' +
    '<span class="release-date">' + shortDate(release.release_date) + '</span>' + badge(release.status) + '</a>';
}

export function taskRow(task, state, compact = false) {
  const release = state.releases.find((item) => item.id === task.release_id);
  const due = task.due_date ? ago(task.due_date) : 'Sans date';
  const dateTone = task.due_date && delta(task.due_date) < 0 && !task.done ? ' late' :
    task.due_date && delta(task.due_date) < 2 && !task.done ? ' soon' : '';
  return '<div class="task-row' + (compact ? ' compact' : '') + (task.done ? ' completed' : '') + '">' +
    '<button type="button" class="check-task" data-task="' + task.id + '" aria-pressed="' + Boolean(task.done) +
    '" aria-label="' + (task.done ? 'Rouvrir ' : 'Terminer ') + esc(task.title) + '">' + (task.done ? icon('check', 14) : '') + '</button>' +
    '<button type="button" class="task-name row-main" ' + editAction('tasks', task.id) + '><strong>' + esc(task.title) + '</strong><span>' +
    (release ? esc(release.title) + (compact ? '' : ' · ') : '') + (compact && release ? '' : taskTypes[task.kind]) + '</span></button>' +
    '<time class="due' + dateTone + '"' + (task.due_date ? ' datetime="' + task.due_date + '"' : '') + '>' + esc(task.done && task.due_date ? shortDate(task.due_date) : due) + '</time>' +
    (compact ? '' : iconButton('Modifier la tâche', 'dots', editAction('tasks', task.id))) + '</div>';
}

function statCard(path, name, number, detail) {
  return '<a href="#' + path + '" class="stat-card"><div class="stat-top">' + name +
    '</div><div class="stat-value"><strong>' + number + '</strong><small>' + detail + '</small></div></a>';
}

export function overview(state) {
  const active = state.releases.filter((release) => release.status !== 'published');
  const next = active.find((release) => release.release_date && delta(release.release_date) >= 0);
  const openTasks = state.tasks.filter((task) => !task.done);
  const masters = state.files.filter((file) => file.category === 'master');
  const graphics = state.files.filter((file) => file.category === 'graphic');
  const recent = [...active, ...state.releases.filter((release) => release.status === 'published').reverse()].slice(0, 4);
  const deadlineCount = openTasks.filter((task) => {
    const days = task.due_date ? delta(task.due_date) : Infinity;
    return days >= 0 && days <= 7;
  }).length;
  const remaining = next ? delta(next.release_date) : null;
  const hero = next ? '<section class="hero' + (next.cover_id ? ' with-cover' : '') + '" aria-label="Prochaine sortie">' +
    '<div class="hero-content"><div class="hero-kicker"><span>Prochaine sortie</span>' + badge(next.status) + '</div>' +
    '<h2>' + esc(next.title) + '</h2>' +
    '<p class="hero-meta">' + esc(next.kind) + (next.artist ? ' · ' + esc(next.artist) : '') + '</p>' +
    '<a class="button secondary hero-button" href="#release/' + next.id + '">Ouvrir la sortie</a></div>' +
    '<div class="hero-countdown"><span class="countdown-label">Parution</span><strong>' + (remaining ? 'J−' + remaining : 'Jour J') +
    '</strong><time datetime="' + next.release_date + '">' + longDate(next.release_date) + '</time></div>' +
    (next.cover_id ? '<a class="hero-sleeve" href="#release/' + next.id + '" aria-label="' + esc('Pochette de ' + next.title) +
    '"><img src="/api/files/' + next.cover_id + '/preview" alt="" fetchpriority="high" decoding="async"></a>' : '') + '</section>' :
    '<section class="hero hero-empty"><div class="hero-content"><h2>Prochaine sortie</h2><p class="hero-meta">Ajoutez une date à un single, un EP ou un album</p>' +
    '<a class="button secondary hero-button" href="#releases">Ouvrir le catalogue</a></div></section>';
  const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full' }).format(new Date());
  return pageTitle('Vue d’ensemble', date.charAt(0).toUpperCase() + date.slice(1),
    button('Importer', 'upload', 'data-upload=""', 'secondary') + createRelease()) +
    hero +
    '<section class="stats" aria-label="Activité du studio">' +
    statCard('releases', 'Sorties actives', active.length, plural(active.filter((release) => release.status === 'scheduled').length, 'programmée')) +
    statCard('masters', 'Masters audio', masters.length, bytes(masters.reduce((sum, file) => sum + file.size, 0))) +
    statCard('assets', 'Assets graphiques', graphics.length, bytes(graphics.reduce((sum, file) => sum + file.size, 0))) +
    statCard('tasks', 'Tâches ouvertes', openTasks.length, deadlineCount ? deadlineCount + ' d’ici 7 jours' : 'Aucune d’ici 7 jours') +
    '</section><div class="overview-grid dashboard-lists"><section class="panel"><div class="panel-head"><h2>Catalogue</h2>' + toView('releases', 'Toutes les sorties') + '</div>' +
    (recent.length ? '<div class="row-list">' + recent.map((release) => releaseRow(release, state)).join('') + '</div>' :
      empty('disc', 'Aucune sortie pour le moment', 'Créez un single, un EP ou un album.', createRelease())) + '</section>' +
    '<section class="panel"><div class="panel-head"><h2>Échéances</h2>' + toView('tasks', 'Toutes les tâches') + '</div>' +
    (openTasks.length ? '<div class="row-list">' + openTasks.slice(0, 4).map((task) => taskRow(task, state, true)).join('') + '</div>' :
      empty('tasks', 'Aucune tâche ouverte', 'Vos échéances apparaîtront ici.', button('Ajouter une tâche', 'plus', editAction('tasks'), 'secondary'))) + '</section></div>';
}

function filters(name, choices, selected) {
  return '<div class="filter-group" aria-label="Filtrer">' + choices.map(([id, title]) =>
    '<button type="button" class="filter' + (id === selected ? ' current' : '') + '" aria-pressed="' + (id === selected) + '" data-filter="' + name + '" data-value="' + id + '">' + title + '</button>').join('') + '</div>';
}

export function releases(state, selected) {
  const list = state.releases.filter((release) => !selected || release.status === selected);
  const options = [['', 'Toutes'], ...Object.entries(statuses).map(([id, [title]]) => [id, title])];
  return pageTitle('Sorties', 'Le catalogue de vos singles, EP et albums.', createRelease()) +
    '<div class="tool-row">' + filters('releases', options, selected) + '</div>' +
    (list.length ? '<div class="release-cards">' + list.map((release) => {
      const tasks = state.tasks.filter((task) => task.release_id === release.id);
      const done = tasks.filter((task) => task.done).length;
      return '<a class="release-card" href="#release/' + release.id + '">' + art(release, 'cover-large') + '<div class="release-card-content">' +
        '<div class="row-top"><span class="micro">' + esc(release.kind) + '</span>' + badge(release.status) + '</div><h2>' + esc(release.title) + '</h2><p>' + esc(release.artist) +
        '</p><div class="release-card-footer"><span>' + icon('calendar', 16) + shortDate(release.release_date) + '</span>' + (tasks.length ? '<span>' +
        icon('tasks', 16) + done + '/' + tasks.length + '</span>' : '') + '</div></div></a>';
    }).join('') + '</div>' : '<div class="panel">' + empty('disc', 'Aucune sortie dans cette vue', 'Les projets correspondant au filtre apparaîtront ici.', createRelease()) + '</div>');
}

export function releaseDetail(state, release, tab) {
  if (!release) return pageTitle('Sortie introuvable', '', toView('releases', 'Voir les sorties'));
  const { id } = release;
  const tasks = state.tasks.filter((task) => task.release_id === id);
  const files = state.files.filter((file) => file.release_id === id);
  const tracks = state.tracks.filter((track) => track.release_id === id);
  const completed = tasks.filter((task) => task.done).length;
  const addTrack = () => button('Ajouter une piste', 'plus', editAction('tracks') + ' data-release="' + id + '"', 'primary');
  const addTask = () => button('Ajouter une tâche', 'plus', editAction('tasks') + ' data-release="' + id + '"', 'primary');
  const sections = [['summary', 'Vue d’ensemble'], ['tracks', 'Pistes', tracks.length], ['files', 'Fichiers', files.length], ['checklist', 'Checklist', tasks.length]];
  let content = '';
  if (tab === 'tracks') {
    content = '<section class="panel"><div class="panel-head"><h2>Tracklist</h2>' + addTrack() + '</div>' +
      (tracks.length ? tracks.map((track) => {
        const final = files.find((asset) => asset.id === track.master_id);
        const latest = final ?? files.find((asset) => asset.track_id === track.id && asset.category === 'master' && audioFile(asset.name));
        return '<div class="data-row"><span class="tile blue">' + track.position + '</span><div class="row-main"><strong>' + esc(track.title) +
          '</strong><span>' + (track.isrc ? 'ISRC ' + esc(track.isrc) : 'ISRC à renseigner') + (track.explicit ? ' · Explicite' : '') +
          '</span></div>' + (final ? '<button type="button" class="tag final-tag" data-file="' + final.id + '">Master final</button>' : '') +
          (latest && audioFile(latest.name) ? iconButton('Écouter le master', 'play', 'data-play="' + latest.id + '"') : '') +
          iconButton('Modifier la piste', 'edit', editAction('tracks', track.id)) + '</div>';
      }).join('') : empty('audio', 'Aucune piste', 'Ajoutez vos titres, crédits et codes ISRC.', addTrack())) + '</section>';
  } else if (tab === 'files') {
    content = '<section class="panel"><div class="panel-head"><h2>Fichiers liés</h2>' + upload('', id) + '</div>' +
      (files.length ? files.map((file) => fileRow(file, state)).join('') : empty('folder', 'Aucun fichier associé', 'Importez un master, une pochette ou un document.', upload('', id))) + '</section>';
  } else if (tab === 'checklist') {
    const template = !tasks.some((task) => task.offset !== null) ? button('Générer le rétroplanning', 'calendar', 'data-template="' + id + '"', 'secondary') : '';
    content = '<section class="panel"><div class="panel-head"><h2>Checklist de sortie</h2><div class="heading-actions">' + template + addTask() + '</div></div>' +
      (tasks.length ? tasks.map((task) => taskRow(task, state)).join('') : empty('tasks', 'Checklist vide', 'Générez le rétroplanning ou ajoutez vos propres échéances.')) + '</section>';
  } else {
    content = '<div class="overview-grid"><section class="panel detail-section"><div class="panel-head"><h2>Informations</h2></div>' +
      '<dl class="details"><div><dt>Distributeur</dt><dd>' + esc(release.distributor || 'Non renseigné') + '</dd></div><div><dt>UPC / EAN</dt><dd>' + esc(release.upc || 'Non renseigné') +
      '</dd></div><div><dt>Lien de sortie</dt><dd>' + (release.link ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(release.link) + '">Ouvrir le lien ' +
      icon('external', 15) + '</a>' : 'Non renseigné') + '</dd></div></dl><div class="notes"><h3>Notes de projet</h3><p>' + esc(release.notes || 'Aucune note pour cette sortie.') + '</p></div></section>' +
      '<section class="panel detail-section"><div class="panel-head"><h2>Checklist de sortie</h2>' + toView('release/' + id + '/checklist', 'Voir la checklist') + '</div>' +
      (tasks.length ? '<div class="progress-label"><span>Progression</span><strong>' + completed + '/' + tasks.length + '</strong></div><progress value="' + completed + '" max="' + tasks.length +
      '"></progress>' + tasks.filter((task) => !task.done).slice(0, 3).map((task) => taskRow(task, state, true)).join('') :
      empty('tasks', 'Checklist vide', 'Ajoutez vos tâches ou générez les étapes de sortie.', toView('release/' + id + '/checklist', 'Ouvrir la checklist'))) + '</section></div>';
  }
  return '<a href="#releases" class="back-link">' + icon('left', 17) + ' Toutes les sorties</a>' +
    '<div class="release-banner">' + art(release, 'feature-cover') + '<div><div class="row-top"><span class="micro">' + esc(release.kind) +
    '</span>' + badge(release.status) + '</div><h1>' + esc(release.title) + '</h1><p>' + (release.artist ? esc(release.artist) + ' · ' : '') +
    longDate(release.release_date) + '</p></div><div class="heading-actions">' + button('Modifier', 'edit', editAction('releases', id), 'secondary') + '</div></div>' +
    '<nav class="tabs" aria-label="Détails de la sortie">' + sections.map(([key, name, count]) => '<a class="' + (tab === key ? 'selected' : '') +
      '" href="#release/' + id + '/' + key + '"' + (tab === key ? ' aria-current="page"' : '') + '>' + name + (count === undefined ? '' : '<span>' + count + '</span>') + '</a>').join('') +
    '</nav>' + content;
}

export function tasksView(state, selected) {
  const list = state.tasks.filter((task) => selected === 'all' || (selected === 'done' ? task.done : !task.done));
  const add = button('Nouvelle tâche', 'plus', editAction('tasks'), 'primary');
  return pageTitle('Tâches', 'Vos échéances de production, de distribution et de promotion.', add) +
    '<div class="tool-row">' + filters('tasks', [['open', 'À faire'], ['done', 'Terminées'], ['all', 'Toutes']], selected) + '</div><section class="panel">' +
    (list.length ? list.map((task) => taskRow(task, state)).join('') : empty('tasks', 'Aucune tâche dans cette vue', 'Les tâches liées à vos sorties apparaissent aussi ici.', add)) + '</section>';
}

export function calendar(state, month) {
  const first = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1, 12));
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0, 12));
  const padding = (first.getUTCDay() + 6) % 7;
  const days = Math.ceil((padding + last.getUTCDate()) / 7) * 7;
  const today = localDate();
  const events = [
    ...state.releases.filter((release) => release.release_date).map((release) => ({ day: release.release_date, title: release.title, release: release.id })),
    ...state.tasks.filter((task) => task.due_date).map((task) => ({ day: task.due_date, title: task.title, task: task.id, done: task.done, kind: task.kind })),
  ];
  const byDay = new Map();
  for (const event of events) {
    const sameDay = byDay.get(event.day) ?? [];
    sameDay.push(event);
    byDay.set(event.day, sameDay);
  }
  const renderEvent = (event) => event.release
    ? '<a class="event release-event" href="#release/' + event.release + '" title="' + esc(event.title) + '">' + icon('disc', 13) + '<span>' + esc(event.title) + '</span></a>'
    : '<button type="button" class="event ' + event.kind + (event.done ? ' done-event' : '') + '" ' + editAction('tasks', event.task) + ' title="' +
      esc(event.title) + '"><span>' + esc(event.title) + '</span></button>';
  const dates = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1 + i - padding, 12));
    const key = date.toISOString().slice(0, 10);
    return { day: date.getUTCDate(), key, outside: date.getUTCMonth() !== month.getUTCMonth(), events: byDay.get(key) ?? [] };
  });
  const agenda = dates.filter((date) => !date.outside && date.events.length > 0);
  return pageTitle('Calendrier', 'Dates de sortie et échéances',
    '<a class="button secondary" href="/api/calendar.ics">' + icon('download', 17) + '<span>Exporter .ics</span></a>' +
    button('Nouvelle tâche', 'plus', editAction('tasks'), 'primary')) +
    '<section class="panel calendar-panel"><div class="panel-head"><h2 class="month-title">' + monthLabel(month) + '</h2><div class="heading-actions">' +
    button('Aujourd’hui', '', 'data-month="today"', 'secondary small') + iconButton('Mois précédent', 'left', 'data-month="-1"') +
    iconButton('Mois suivant', 'chevron', 'data-month="1"') + '</div></div><div class="calendar-scroll"><div class="calendar-grid">' +
    ['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'].map((day) => '<div class="weekday">' + day + '</div>').join('') +
    dates.map(({ day, key, outside, events: items }) =>
      '<div class="calendar-cell' + (outside ? ' outside' : '') + (key === today ? ' today' : '') +
      '"><button type="button" class="calendar-day" ' + editAction('tasks') + ' data-date="' + key + '"' + (key === today ? ' aria-current="date"' : '') +
      ' aria-label="Ajouter une tâche le ' + longDate(key) + (!outside && items.length ? ', ' + plural(items.length, 'événement') : '') +
      '">' + day + '</button>' + items.map(renderEvent).join('') + '</div>').join('') + '</div></div>' +
    '<div class="mobile-agenda"><h3>Échéances du mois</h3>' + (agenda.length ? agenda.map(({ key, events: items }) =>
      '<div class="agenda-row"><time datetime="' + key + '">' + shortDate(key) + '</time><div>' + items.map(renderEvent).join('') + '</div></div>'
    ).join('') : '<p>Aucune échéance ce mois-ci</p>') + '</div></section>';
}

function fileRow(file, state) {
  const release = state.releases.find((item) => item.id === file.release_id);
  const final = state.tracks.some((track) => track.master_id === file.id);
  const [kind, symbol] = categories[file.category];
  return '<div class="data-row file-row">' +
    (file.category === 'master' && audioFile(file.name) ? iconButton('Écouter ' + file.name, 'play', 'data-play="' + file.id + '"', 'tile blue') :
      '<button class="tile ' + (file.category === 'graphic' ? 'pink' : 'lilac') + '" type="button" data-file="' + file.id + '" aria-label="Voir ' + esc(file.name) + '">' +
      (imageFile(file.name) ? '<img src="' + fileUrl(file) + '" alt="" loading="lazy" decoding="async">' : icon(symbol)) + '</button>') +
    '<button type="button" class="row-main file-name" data-file="' + file.id + '"><strong>' + esc(file.name) + '</strong><span>' +
    (release ? esc(release.title) + ' · ' : '') + (final ? 'Master final' : esc(kind)) + '</span></button><span class="tag' + (final ? ' final-tag' : '') + '">v' + file.version + '</span><span class="file-meta">' +
    bytes(file.size) + '</span><span class="file-meta">' + createdDate(file.created) + '</span><a class="icon-button" href="' + fileUrl(file, 'download') +
    '" aria-label="Télécharger ' + esc(file.name) + '" title="Télécharger">' + icon('download', 18) + '</a>' +
    iconButton('Détails du fichier', 'dots', 'data-file="' + file.id + '"') + '</div>';
}

export function library(state, page, selected, filterText) {
  const category = { masters: 'master', assets: 'graphic' }[page] ?? '';
  const titles = {
    masters: ['Masters audio', 'Écoutez et conservez les versions originales de vos enregistrements.', 'audio'],
    assets: ['Assets graphiques', 'Pochettes, visuels promotionnels et fichiers sources.', 'image'],
    files: ['Tous les fichiers', 'Vos masters, visuels, vidéos et documents stockés sur le NAS.', 'folder'],
  };
  const filter = category || selected || '';
  const [title, description, symbol] = titles[page];
  const list = state.files.filter((file) => (!filter || file.category === filter) &&
    (!filterText || slug(file.name + ' ' + (state.releases.find((release) => release.id === file.release_id)?.title ?? '')).includes(slug(filterText))));
  return pageTitle(title, description, upload(category)) +
    '<div class="tool-row media-tools">' +
    (!category ? filters('files', [['', 'Tout'], ...Object.entries(categories).map(([key, [name]]) => [key, name])], selected) : '<span class="result-count">' +
    plural(list.length, 'fichier') + '</span>') + '<label class="inline-search">' + icon('search', 17) +
    '<input aria-label="Filtrer les fichiers" data-local-filter type="search" value="' + esc(filterText) + '" placeholder="Filtrer les fichiers…"></label></div>' +
    (list.length ? (page === 'assets' ? '<div class="asset-cards">' + list.map((file) =>
      '<button type="button" class="asset-card" data-file="' + file.id + '"><div class="asset-preview">' +
      (imageFile(file.name) ? '<img src="' + fileUrl(file) + '" alt="" loading="lazy" decoding="async">' : icon('image', 37)) +
      '</div><div class="asset-text"><strong>' + esc(file.name) + '</strong><span>' + bytes(file.size) + ' · v' + file.version + '</span></div></button>').join('') + '</div>' :
      '<section class="panel files-list">' + list.map((file) => fileRow(file, state)).join('') + '</section>') :
      '<section class="panel">' + empty(symbol, 'Aucun fichier dans cette vue', filterText ? 'Essayez un autre terme de recherche.' :
        'Ajoutez un original à la bibliothèque.', upload(category)) + '</section>');
}

export function contacts(state) {
  const add = button('Ajouter un contact', 'plus', editAction('contacts'), 'primary');
  return pageTitle('Contacts', 'Vos collaborateurs et contacts professionnels.', add) +
    (state.contacts.length ? '<div class="contact-grid">' + state.contacts.map((contact) =>
      '<article class="panel contact"><div class="contact-top"><span class="avatar">' + esc(initials(contact.name)) + '</span><div class="row-main"><strong>' + esc(contact.name) +
      '</strong><span>' + esc(contact.role || 'Contact') + '</span></div>' + iconButton('Modifier le contact', 'edit', editAction('contacts', contact.id)) +
      '</div><div class="contact-info">' + (contact.email ? '<a href="mailto:' + esc(encodeURIComponent(contact.email)) + '">' + icon('mail', 16) + esc(contact.email) + '</a>' : '') +
      (contact.phone ? '<span>' + esc(contact.phone) + '</span>' : '') +
      (contact.link ? '<a target="_blank" rel="noopener noreferrer" href="' + esc(contact.link) + '">' + icon('link', 16) + 'Site web</a>' : '') +
      (contact.notes ? '<p>' + esc(contact.notes) + '</p>' : '') + '</div></article>').join('') + '</div>' :
      '<section class="panel">' + empty('users', 'Votre carnet est vide', 'Ajoutez vos contacts de studio, de distribution et de presse.', add) + '</section>');
}

export function budget(state) {
  const add = button('Ajouter un mouvement', 'plus', editAction('budget'), 'primary');
  const sum = (kind) => state.budget.filter((item) => item.kind === kind).reduce((total, item) => total + item.amount_cents, 0);
  const amount = (cents) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: state.profile.currency }).format(cents / 100);
  const income = sum('income');
  const expense = sum('expense');
  return pageTitle('Budget', 'Suivez les dépenses et les recettes de vos projets.', add) +
    '<section class="stats budget-stats">' +
    [['Recettes', income], ['Dépenses', expense], ['Solde', income - expense]].map(([label, total]) =>
      '<div class="stat-card"><div class="stat-top">' + label +
      '</div><div class="stat-value"><strong>' + amount(total) + '</strong></div></div>').join('') + '</section>' +
    '<section class="panel"><div class="panel-head"><h2>Mouvements</h2></div>' + (state.budget.length ? state.budget.map((item) => {
      const release = state.releases.find((entry) => entry.id === item.release_id);
      return '<div class="data-row"><span class="tile ' + (item.kind === 'income' ? 'green' : 'amber-tile') + '">' + icon('wallet') +
      '</span><div class="row-main"><strong>' + esc(item.label) + '</strong><span>' + (release ? esc(release.title) + ' · ' : '') +
      shortDate(item.date) + '</span></div><strong class="' + (item.kind === 'income' ? 'income' : '') + '">' +
      (item.kind === 'income' ? '+' : '−') + amount(item.amount_cents) + '</strong>' + iconButton('Modifier le mouvement', 'edit', editAction('budget', item.id)) + '</div>';
    }).join('') : empty('wallet', 'Aucun mouvement', 'Ajoutez vos frais de production, vos ventes ou vos recettes.', add)) + '</section>';
}

export function settings(state, maxBytes) {
  const { profile } = state;
  return pageTitle('Paramètres', 'Votre profil, le stockage et les exports du studio.') +
    '<div class="settings-grid"><section class="panel detail-section"><div class="panel-head"><h2>Profil du studio</h2>' +
    button('Modifier le profil', 'edit', editAction('profile'), 'secondary') + '</div><dl class="details">' +
    [['Nom du studio', profile.studio], ['Votre nom', profile.name], ['Artiste par défaut', profile.artist], ['Devise', profile.currency]].map(([label, value]) =>
      '<div><dt>' + label + '</dt><dd>' + esc(value || 'Non renseigné') + '</dd></div>').join('') + '</dl></section>' +
    '<section class="panel detail-section"><div class="panel-head"><h2>Données et exports</h2></div><dl class="details">' +
    '<div><dt>Fichiers stockés</dt><dd>' + plural(state.files.length, 'fichier') + ' · ' + bytes(state.used_bytes) + '</dd></div>' +
    '<div><dt>Limite par import</dt><dd>' + bytes(maxBytes) + '</dd></div></dl><div class="notes settings-actions">' +
    '<a class="button secondary" href="/api/export.json">' + icon('download', 17) + ' Métadonnées JSON</a>' +
    '<a class="button secondary" href="/api/calendar.ics">' + icon('calendar', 17) + ' Calendrier .ics</a></div></section></div>';
}
