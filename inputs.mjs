import { fileKinds, releaseKinds, releaseStatuses, taskKinds } from './store.mjs';

export class UserError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

export const invalid = (message) => { throw new UserError(400, message); };

function text(value, max = 180, required = false) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') invalid('Le texte saisi est invalide.');
  value = value.trim();
  if (required && !value) invalid('Renseignez le champ obligatoire.');
  if (value.length > max) invalid('Un champ dépasse la longueur autorisée.');
  return value;
}

function oneOf(value, allowed) {
  if (!allowed.includes(value)) invalid('Choisissez une valeur dans la liste.');
  return value;
}

export function integer(value, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid('Le nombre saisi est invalide.');
  return value;
}

export function inputDate(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value !== 'string' || !/^(?:19|20|21)\d{2}-\d{2}-\d{2}$/.test(value)) invalid('La date saisie est invalide.');
  const timestamp = Date.parse(value + 'T00:00:00Z');
  if (Number.isNaN(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) invalid('La date saisie est invalide.');
  return value;
}

function link(value) {
  const url = text(value, 1600);
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (['http:', 'https:'].includes(parsed.protocol)) return parsed.href;
  } catch {}
  invalid('Saisissez une adresse web commençant par http:// ou https://.');
}

function money(value) {
  if (typeof value !== 'string' && typeof value !== 'number') invalid('Saisissez un montant positif.');
  const match = /^(\d{1,8})(?:[,.](\d{1,2}))?$/.exec(String(value).trim());
  if (!match) invalid('Saisissez un montant positif avec deux décimales au maximum.');
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!cents) invalid('Saisissez un montant supérieur à zéro.');
  return cents;
}

function isrc(value) {
  const code = text(value, 20).replaceAll('-', '').toUpperCase();
  if (code && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(code)) invalid('Le code ISRC doit comporter 12 caractères (par exemple FRABC2612345).');
  return code;
}

// Clé de contrôle GS1 commune aux codes UPC-A, EAN-13 et GTIN-14 : les chiffres, hors clé, sont pondérés
// 3, 1, 3… en partant de la droite, et le total avec la clé doit être un multiple de 10.
function gtinCheckDigit(code) {
  let sum = 0;
  for (let i = 0; i < code.length - 1; i++) sum += Number(code[code.length - 2 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - sum % 10) % 10 === Number(code.at(-1));
}

// Une valeur identique à celle déjà enregistrée n'est pas recontrôlée : une fiche créée avant ces
// contrôles reste modifiable tant que le champ n'est pas touché.
function upc(value, previous) {
  const code = text(value, 18).replaceAll(' ', '');
  if (!code || code === previous) return code;
  if (!/^\d{12,14}$/.test(code)) invalid('Saisissez 12 à 14 chiffres pour le code UPC, EAN ou GTIN.');
  if (!gtinCheckDigit(code)) invalid('La clé de contrôle de ce code UPC / EAN est incorrecte : vérifiez les chiffres.');
  return code;
}

function email(value, previous) {
  const address = text(value, 254);
  if (address && address !== previous && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) invalid('Saisissez une adresse e-mail valide.');
  return address;
}

export function record(table, body, previous = {}) {
  const values = { ...previous, ...body };
  const id = (value) => value === undefined || value === null || value === '' ? null : integer(value);
  switch (table) {
    case 'releases':
      return {
        title: text(values.title, 150, true), artist: text(values.artist),
        kind: oneOf(values.kind ?? 'Single', releaseKinds),
        status: oneOf(values.status ?? 'draft', releaseStatuses),
        release_date: inputDate(values.release_date), distributor: text(values.distributor),
        upc: upc(values.upc, previous.upc), link: link(values.link), notes: text(values.notes, 12000),
      };
    case 'tracks':
      return {
        release_id: integer(values.release_id), title: text(values.title, 150, true), position: integer(values.position ?? 1, 1, 999),
        isrc: isrc(values.isrc), credits: text(values.credits, 8000), splits: text(values.splits, 8000),
        lyrics: text(values.lyrics, 12000), explicit: Number(values.explicit === true || values.explicit === 1),
      };
    case 'tasks':
      return {
        release_id: id(values.release_id), title: text(values.title, 160, true), kind: oneOf(values.kind ?? 'production', taskKinds),
        due_date: inputDate(values.due_date), done: Number(values.done === true || values.done === 1),
        notes: text(values.notes, 8000),
      };
    case 'contacts':
      return {
        name: text(values.name, 150, true), role: text(values.role), email: email(values.email, previous.email), phone: text(values.phone, 80),
        link: link(values.link), notes: text(values.notes, 8000),
      };
    case 'budget':
      if (!inputDate(values.date)) invalid('Renseignez la date du mouvement.');
      return {
        release_id: id(values.release_id), label: text(values.label, 150, true), date: inputDate(values.date),
        kind: oneOf(values.kind ?? 'expense', ['expense', 'income']),
        amount_cents: body.amount === undefined && previous.id ? previous.amount_cents : money(values.amount),
        notes: text(values.notes, 8000),
      };
    case 'profile': {
      const currency = text(values.currency ?? 'EUR', 3).toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) invalid('Saisissez le code à trois lettres de la devise.');
      return { name: text(values.name, 100), studio: text(values.studio, 100, true), artist: text(values.artist, 120), currency };
    }
  }
}

export function fileInfo(query) {
  const name = text(query.get('name'), 240, true);
  if (/[\\/\x00-\x1f\x7f]/.test(name) || name === '.' || name === '..') invalid('Le nom du fichier est invalide.');
  return {
    name,
    category: oneOf(query.get('category'), fileKinds),
    release_id: query.get('release_id') ? integer(query.get('release_id')) : null,
    track_id: query.get('track_id') ? integer(query.get('track_id')) : null,
    notes: text(query.get('notes'), 800),
  };
}
