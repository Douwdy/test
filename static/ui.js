const paths = {
  logo: '<path d="M2 12h2.5L7 6l3.2 12L14 3l3.5 15 2.5-6H22"/>',
  home: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-13 5h.01m4 0h.01m4 0h.01"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M7 10a5.4 5.4 0 0 1 3-3m7 7a5.4 5.4 0 0 1-3 3"/>',
  tasks: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 12l2 2 4-4M9 17h6"/>',
  audio: '<path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 8V6.5a2 2 0 0 1 1.6-2l12-2a2 2 0 0 1 2.4 2V5m2 6h-6a2 2 0 0 0 0 4h6m-5.5-2h.01"/>',
  settings: '<path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .35 1.88l.07.07a2 2 0 1 1-2.83 2.83l-.07-.07a1.7 1.7 0 0 0-1.88-.35 1.7 1.7 0 0 0-1.04 1.55V21a2 2 0 0 1-4 0v-.1A1.7 1.7 0 0 0 8.96 19.4a1.7 1.7 0 0 0-1.88.35l-.07.07a2 2 0 1 1-2.83-2.83l.07-.07A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1.04H3a2 2 0 0 1 0-4h.1A1.7 1.7 0 0 0 4.6 8.92a1.7 1.7 0 0 0-.35-1.88l-.07-.07a2 2 0 1 1 2.83-2.83l.07.07A1.7 1.7 0 0 0 8.96 4.56 1.7 1.7 0 0 0 10 3V3a2 2 0 0 1 4 0v.1A1.7 1.7 0 0 0 15.04 4.6a1.7 1.7 0 0 0 1.88-.35l.07-.07a2 2 0 1 1 2.83 2.83l-.07.07A1.7 1.7 0 0 0 19.4 8.96 1.7 1.7 0 0 0 21 10h0a2 2 0 0 1 0 4h-.1A1.7 1.7 0 0 0 19.4 15Z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2.1 2.1 0 0 0 4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  drive: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 13h18m-14 3h.01m4 0h.01"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  play: '<path d="m8 5 12 7-12 7Z"/>',
  pause: '<path d="M9 5v14m6-14v14"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  circleCheck: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  edit: '<path d="m14 7 3 3M5 19l4-.8L20 7l-3-3L6 15Z"/>',
  trash: '<path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-2 2m3 3a4 4 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l2-2"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4m-6.8 7 6.8 4"/>',
  file: '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10l-7-7Zm0 0v7h7m-12 5h8"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>',
  logout: '<path d="M10 5H4v14h6m0-7h10m-4-4 4 4-4 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  external: '<path d="M13 4h7v7m0-7-9 9m7-1v7H5V6h7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
};

export const icon = (name, size = 18) => '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] ?? paths.file) + '</svg>';
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
export const slug = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const localDate = (date = new Date()) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
export const fromDate = (date) => new Date(date + 'T12:00:00Z');
const formatter = (options) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...options });
export const shortDate = (date) => date ? formatter({ day: 'numeric', month: 'short' }).format(fromDate(date)).replace('.', '') : 'Sans date';
export const longDate = (date) => date ? formatter({ day: 'numeric', month: 'long', year: 'numeric' }).format(fromDate(date)) : 'Sans date';
export const monthLabel = (date) => formatter({ month: 'long', year: 'numeric' }).format(date);
export const createdDate = (date) => shortDate(date?.slice(0, 10));
export const delta = (date) => Math.round((fromDate(date) - fromDate(localDate())) / 86400000);
export const plural = (number, unit, many = unit + 's') => number + ' ' + (number === 1 ? unit : many);
export function bytes(size) {
  const limits = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const power = size ? Math.min(Math.floor(Math.log(size) / Math.log(1024)), limits.length - 1) : 0;
  return new Intl.NumberFormat('fr', { maximumFractionDigits: power ? 1 : 0 }).format(size / 1024 ** power) + ' ' + limits[power];
}
export const initials = (value = '') => value.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase() || 'RS';
export const ago = (date) => {
  const difference = delta(date);
  if (difference < 0) return 'En retard';
  if (!difference) return 'Aujourd’hui';
  if (difference === 1) return 'Demain';
  return shortDate(date);
};
export const statuses = {
  draft: ['Brouillon', 'muted'], preparation: ['En préparation', 'amber'],
  scheduled: ['Programmée', 'scheduled'], published: ['Publiée', 'green'],
};
export const categories = {
  master: ['Master audio', 'audio'], graphic: ['Asset graphique', 'image'],
  document: ['Document', 'file'], video: ['Vidéo', 'video'], other: ['Autre', 'folder'],
};
export const taskTypes = { production: 'Production', distribution: 'Distribution', promotion: 'Promotion', admin: 'Administration' };
export const imageFile = (name) => /\.(avif|gif|jpe?g|png|webp)$/i.test(name);
export const audioFile = (name) => /\.(wav|wave|mp3|flac|m4a|ogg|opus|aac)$/i.test(name);
export const videoFile = (name) => /\.(mp4|webm)$/i.test(name);
export const fileUrl = (file, action = 'preview') => '/api/files/' + file.id + '/' + action;

export function art(release, extra = '') {
  const url = release.cover_id ? '/api/files/' + release.cover_id + '/preview' : '';
  return '<span class="cover ' + extra + '">' + (url ? '<img src="' + url + '" alt="" loading="lazy" decoding="async">' : icon('disc', 24)) + '</span>';
}
export function badge(status) {
  const [label, tone] = statuses[status] ?? statuses.draft;
  return '<span class="badge ' + tone + '"><span class="badge-dot"></span>' + label + '</span>';
}
export function button(label, symbol, attributes = '', mode = '') {
  return '<button type="button" class="button ' + mode + '" ' + attributes + '>' + (symbol ? icon(symbol) : '') + '<span>' + label + '</span></button>';
}
export function iconButton(label, symbol, attributes = '', mode = '') {
  return '<button type="button" class="icon-button ' + mode + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" ' + attributes + '>' + icon(symbol, 18) + '</button>';
}
export function pageTitle(title, detail, actions = '') {
  return '<div class="page-heading"><div><h1>' + esc(title) + '</h1>' + (detail ? '<p>' + esc(detail) + '</p>' : '') + '</div>' +
    (actions ? '<div class="heading-actions">' + actions + '</div>' : '') + '</div>';
}
export function empty(symbol, title, detail, action = '') {
  return '<div class="empty"><div class="tile lilac">' + icon(symbol, 23) + '</div><h3>' + esc(title) + '</h3><p>' + esc(detail) + '</p>' + action + '</div>';
}

// Message affiché après un import : un fichier identique à une version déjà enregistrée n'en crée pas de nouvelle.
export function importSummary(total, duplicates) {
  const added = total - duplicates;
  if (!duplicates) return total === 1 ? 'Fichier importé.' : total + ' fichiers importés.';
  if (!added) {
    return (total === 1 ? 'Ce fichier est identique à la version déjà enregistrée' : 'Ces ' + total + ' fichiers sont identiques aux versions déjà enregistrées') +
      ' : aucune nouvelle version créée.';
  }
  return (added === 1 ? '1 fichier importé' : added + ' fichiers importés') + ' · ' +
    (duplicates === 1 ? '1 identique à une version déjà enregistrée, ignoré.' : duplicates + ' identiques à des versions déjà enregistrées, ignorés.');
}
