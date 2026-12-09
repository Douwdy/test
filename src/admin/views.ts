import type { TokenRow } from '../auth/tokens.js';
import type { AuditEntry } from '../db/repos/audit.js';
import type { HistoryEntry } from '../engine/engine.js';
import { CATEGORIES, CATEGORY_LABELS, STATUSES, type MemoryDTO } from '../engine/types.js';
import { html, raw, type Raw } from './html.js';

export interface PageCtx {
  csrf: string;
  flash?: { kind: 'ok' | 'err'; text: string } | null;
}

const d = (s: string | null | undefined) => (s ? s.slice(0, 16).replace('T', ' ') : '—');
const dms = (n: number | null | undefined) => (n ? new Date(n).toISOString().slice(0, 16).replace('T', ' ') : '—');

export function layout(title: string, p: PageCtx | null, body: Raw, active = ''): string {
  const nav = (href: string, label: string) => html`<a href="${href}" class="${active === href ? 'on' : ''}">${label}</a>`;
  return `<!doctype html>${html`<html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="htmx-config" content='{"includeIndicatorStyles":false,"allowEval":false}'>
<title>${title} · Cross-Brain</title>
<link rel="stylesheet" href="/static/style.css">
<script src="/static/htmx.min.js" defer></script>
<script src="/static/admin.js" defer></script>
</head><body ${p ? raw(`hx-headers='{"x-csrf-token":"${p.csrf}"}'`) : ''}>
<header><strong>cross-brain</strong>${
    p
      ? html`<nav>${nav('/', 'Souvenirs')}${nav('/tokens', 'Clés API')}${nav('/domains', 'Domaines')}${nav('/audit', 'Audit')}${nav('/portability', 'Export / Import')}</nav>
<form method="post" action="/logout" class="inline"><input type="hidden" name="_csrf" value="${p.csrf}"><button class="link">Déconnexion</button></form>`
      : ''
  }</header>
<main>${p?.flash ? html`<p class="flash ${p.flash.kind}">${p.flash.text}</p>` : ''}${body}</main>
</body></html>`}`;
}

export function loginPage(error?: string): string {
  return layout(
    'Connexion',
    null,
    html`<form method="post" action="/login" class="card narrow">
<h1>Administration</h1>
${error ? html`<p class="flash err">${error}</p>` : ''}
<label>Jeton administrateur<input type="password" name="token" autocomplete="current-password" autofocus required></label>
<button>Entrer</button></form>`,
  );
}

const opt = (v: string, cur: string | undefined, label = v) => html`<option value="${v}" ${cur === v ? 'selected' : ''}>${label}</option>`;

export function memoriesPage(
  p: PageCtx,
  f: Record<string, string | number | undefined>,
  domains: string[],
  sources: string[],
  stats: Record<string, number>,
  table: Raw,
): string {
  return layout(
    'Souvenirs',
    p,
    html`<div class="bar"><h1>Souvenirs</h1><span class="muted">${stats.active} actifs · ${stats.superseded} remplacés · ${stats.archived} archivés</span>
<a class="btn" href="/memories/new">+ Nouveau</a></div>
<form class="filters" hx-get="/memories/table" hx-target="#table" hx-trigger="input changed delay:300ms from:input, change from:select" hx-push-url="true" action="/" method="get">
<input type="search" name="q" placeholder="Rechercher…" value="${String(f.q ?? '')}">
<select name="domain"><option value="">Tous domaines</option>${domains.map((x) => opt(x, f.domain as string))}</select>
<select name="category"><option value="">Toutes catégories</option>${CATEGORIES.map((x) => opt(x, f.category as string, CATEGORY_LABELS[x]))}</select>
<select name="status"><option value="">Tous statuts</option>${STATUSES.map((x) => opt(x, f.status as string))}</select>
<select name="source"><option value="">Toutes sources</option>${sources.map((x) => opt(x, f.source as string))}</select>
<noscript><button>Filtrer</button></noscript>
</form>
<div id="table">${table}</div>`,
    '/',
  );
}

export function memoriesTable(items: MemoryDTO[], total: number, offset: number, limit: number, query: string): Raw {
  const qs = (o: number) => `?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(query)), offset: String(o) })}`;
  return html`<table><thead><tr><th>Fait</th><th>Domaine</th><th>Catégorie</th><th>Conf.</th><th>Source</th><th>Confirmé</th><th>Statut</th><th></th></tr></thead>
<tbody>${items.length ? items.map(memoryRow) : html`<tr><td colspan="8" class="muted">Aucun souvenir.</td></tr>`}</tbody></table>
<div class="pager"><span class="muted">${total} résultat(s)</span>
${offset > 0 ? html`<a href="/${qs(Math.max(0, offset - limit))}">← Précédent</a>` : ''}
${offset + limit < total ? html`<a href="/${qs(offset + limit)}">Suivant →</a>` : ''}</div>`;
}

export function memoryRow(m: MemoryDTO): Raw {
  const act = (path: string, label: string, cls = '', confirm = '') =>
    html`<button class="link ${cls}" hx-post="/memories/${m.id}/${path}" hx-target="closest tr" hx-swap="outerHTML" ${confirm ? html`hx-confirm="${confirm}"` : ''}>${label}</button>`;
  return html`<tr class="st-${m.status}">
<td><a href="/memories/${m.id}">${m.content}</a>${m.key ? html` <code>${m.key}</code>` : ''}${m.pinned ? html` <span class="tag">épinglé</span>` : ''}</td>
<td>${m.domain}</td><td>${CATEGORY_LABELS[m.category]}</td><td>${m.confidence.toFixed(2)}</td><td>${m.source_ai}</td>
<td class="nowrap">${d(m.last_confirmed_at)}</td><td><span class="tag ${m.status}">${m.status}</span></td>
<td class="nowrap">${m.status === 'active' ? act('archive', 'Archiver') : act('restore', 'Restaurer')} ${act('delete', 'Supprimer', 'danger', 'Supprimer définitivement ce souvenir ?')}</td></tr>`;
}

export function memoryForm(p: PageCtx, domains: string[], m?: MemoryDTO): Raw {
  return html`<form method="post" action="${m ? `/memories/${m.id}` : '/memories'}" class="card">
<input type="hidden" name="_csrf" value="${p.csrf}">
<label>Fait<textarea name="content" rows="3" required maxlength="4000">${m?.content ?? ''}</textarea></label>
<div class="grid">
<label>Domaine<select name="domain">${domains.map((x) => opt(x, m?.domain ?? 'general'))}</select></label>
<label>Catégorie<select name="category">${CATEGORIES.map((x) => opt(x, m?.category ?? 'fact', CATEGORY_LABELS[x]))}</select></label>
<label>Clé (optionnelle)<input name="key" value="${m?.key ?? ''}" placeholder="dev.editor" pattern="[a-z0-9][a-z0-9._\\-]*"></label>
<label>Confiance<input name="confidence" type="number" min="0" max="1" step="0.05" value="${m?.confidence ?? 1}"></label>
</div>
<label class="check"><input type="checkbox" name="pinned" value="1" ${m?.pinned ? 'checked' : ''}> Épinglé (toujours dans le profil, pas de décroissance)</label>
<button>${m ? 'Enregistrer' : 'Créer'}</button></form>`;
}

export function newMemoryPage(p: PageCtx, domains: string[]): string {
  return layout('Nouveau souvenir', p, html`<h1>Nouveau souvenir</h1>${memoryForm(p, domains)}`, '/');
}

export function memoryDetailPage(
  p: PageCtx,
  domains: string[],
  l: { memory: MemoryDTO; history: HistoryEntry[]; predecessors: MemoryDTO[]; successors: MemoryDTO[] },
): string {
  const m = l.memory;
  const link = (x: MemoryDTO) => html`<li><a href="/memories/${x.id}">${x.content}</a> <span class="muted">${x.status} · ${x.source_ai} · ${d(x.created_at)}</span></li>`;
  return layout(
    'Souvenir',
    p,
    html`<p><a href="/">← Souvenirs</a></p>
<h1>Souvenir <code>${m.id}</code> <span class="tag ${m.status}">${m.status}</span></h1>
<p class="muted">Créé ${d(m.created_at)} par <b>${m.source_ai}</b> · modifié ${d(m.updated_at)} · confirmé ${d(m.last_confirmed_at)} (${m.confirm_count}×)${m.entities.length ? html` · entités : ${m.entities.join(', ')}` : ''}</p>
${memoryForm(p, domains, m)}
<div class="actions">
${m.status === 'active' ? postBtn(p, `/memories/${m.id}/archive`, 'Archiver') : postBtn(p, `/memories/${m.id}/restore`, 'Restaurer (rendre actif)')}
${postBtn(p, `/memories/${m.id}/delete`, 'Supprimer définitivement', 'danger')}
</div>
<div class="cols">
<section><h2>Lignée</h2>
${l.successors.length ? html`<h3>Remplacé par</h3><ul>${l.successors.map(link)}</ul>` : ''}
${l.predecessors.length ? html`<h3>A remplacé</h3><ul>${l.predecessors.map(link)}</ul>` : ''}
${!l.successors.length && !l.predecessors.length ? html`<p class="muted">Aucune version liée.</p>` : ''}
</section>
<section><h2>Historique</h2><table><thead><tr><th>Date</th><th>Action</th><th>Par</th><th>Détail</th></tr></thead><tbody>
${l.history.map(
  (h) => html`<tr><td class="nowrap">${d(h.at)}</td><td>${h.action}</td><td>${h.actor}</td><td>${h.related ? html`→ <a href="/memories/${h.related}">${h.related.slice(0, 13)}…</a> ` : ''}${h.prev_content ? html`<span class="muted">avant : ${h.prev_content}</span>` : ''}${h.prev_confidence != null ? html` <span class="muted">(conf. ${h.prev_confidence})</span>` : ''}</td></tr>`,
)}
</tbody></table></section></div>`,
    '/',
  );
}

function postBtn(p: PageCtx, action: string, label: string, cls = ''): Raw {
  return html`<form method="post" action="${action}" class="inline" ${cls === 'danger' ? raw('data-confirm="Confirmer ?"') : ''}><input type="hidden" name="_csrf" value="${p.csrf}"><button class="${cls}">${label}</button></form>`;
}

export function tokensPage(p: PageCtx, tokens: TokenRow[], domains: string[], created?: { token: string; name: string }): string {
  return layout(
    'Clés API',
    p,
    html`<h1>Clés API</h1>
${created ? html`<div class="card ok"><p><b>Clé créée pour « ${created.name} ».</b> Copiez-la maintenant, elle ne sera plus affichée :</p><pre class="secret">${created.token}</pre></div>` : ''}
<table><thead><tr><th>Nom</th><th>Préfixe</th><th>IA</th><th>Domaines</th><th>Droits</th><th>Créée</th><th>Dernier usage</th><th>Expire</th><th></th></tr></thead><tbody>
${tokens.map((t) => {
  const revoked = !!t.revoked_at;
  const expired = !!t.expires_at && t.expires_at < Date.now();
  return html`<tr class="${revoked || expired ? 'st-archived' : ''}"><td>${t.name}</td><td><code>${t.token_prefix}…</code></td><td>${t.source_ai}</td>
<td>${(JSON.parse(t.allowed_domains) as string[]).join(', ')}</td>
<td>${[t.can_read ? 'lecture' : '', t.can_write ? 'écriture' : '', t.can_delete ? 'suppression' : ''].filter(Boolean).join(', ')}</td>
<td class="nowrap">${dms(t.created_at)}</td><td class="nowrap">${dms(t.last_used_at)}</td><td class="nowrap">${dms(t.expires_at)}</td>
<td class="nowrap">${revoked ? html`<span class="tag archived">révoquée</span> ${postBtn(p, `/tokens/${t.id}/delete`, 'Supprimer', 'danger')}` : postBtn(p, `/tokens/${t.id}/revoke`, 'Révoquer', 'danger')}</td></tr>`;
})}
</tbody></table>
<h2>Nouvelle clé</h2>
<form method="post" action="/tokens" class="card">
<input type="hidden" name="_csrf" value="${p.csrf}">
<div class="grid">
<label>Nom<input name="name" required placeholder="Claude Desktop (pro)"></label>
<label>Identité IA (source_ai)<input name="source_ai" required list="ais" placeholder="claude" pattern="[a-z0-9][a-z0-9._\\-]*"></label>
<label>Expiration (jours, vide = jamais)<input name="expires_days" type="number" min="1"></label>
</div>
<datalist id="ais"><option value="claude"><option value="chatgpt"><option value="gemini"><option value="local"><option value="mistral"></datalist>
<fieldset><legend>Domaines autorisés</legend>
<label class="check"><input type="checkbox" name="domains" value="*" checked> Tous</label>
${domains.map((x) => html`<label class="check"><input type="checkbox" name="domains" value="${x}"> ${x}</label>`)}
</fieldset>
<fieldset><legend>Droits</legend>
<label class="check"><input type="checkbox" name="can_read" value="1" checked> Lecture</label>
<label class="check"><input type="checkbox" name="can_write" value="1" checked> Écriture</label>
<label class="check"><input type="checkbox" name="can_delete" value="1"> Suppression définitive</label>
</fieldset>
<button>Générer la clé</button></form>`,
    '/tokens',
  );
}

export function domainsPage(p: PageCtx, domains: { name: string; description: string; count: number }[]): string {
  return layout(
    'Domaines',
    p,
    html`<h1>Domaines</h1>
<table><thead><tr><th>Nom</th><th>Description</th><th>Actifs</th><th></th></tr></thead><tbody>
${domains.map((x) => html`<tr><td><a href="/?domain=${x.name}">${x.name}</a></td><td>${x.description}</td><td>${x.count}</td><td>${x.count === 0 ? postBtn(p, `/domains/${x.name}/delete`, 'Supprimer', 'danger') : ''}</td></tr>`)}
</tbody></table>
<h2>Ajouter / modifier</h2>
<form method="post" action="/domains" class="card"><input type="hidden" name="_csrf" value="${p.csrf}">
<div class="grid"><label>Nom<input name="name" required pattern="[a-z][a-z0-9_\\-]*" placeholder="work"></label>
<label>Description<input name="description"></label></div><button>Enregistrer</button></form>`,
    '/domains',
  );
}

export function auditPage(p: PageCtx, entries: AuditEntry[], sources: string[], f: { source?: string; action?: string }, tokenNames: Map<number, string>): string {
  const actions = ['search', 'upsert', 'delete', 'archive', 'restore', 'edit', 'profile', 'export', 'import'];
  return layout(
    'Audit',
    p,
    html`<h1>Journal d’audit</h1>
<form class="filters" method="get" action="/audit">
<select name="source" data-autosubmit><option value="">Toutes IA</option>${sources.map((x) => opt(x, f.source))}</select>
<select name="action" data-autosubmit><option value="">Toutes actions</option>${actions.map((x) => opt(x, f.action))}</select>
<noscript><button>Filtrer</button></noscript></form>
<table><thead><tr><th>Date</th><th>IA</th><th>Clé</th><th>Transport</th><th>Action</th><th>Résultat</th><th>Domaine</th><th>Détail</th><th>Souvenirs</th></tr></thead><tbody>
${entries.map((e) => {
  const uids = JSON.parse(e.memory_uids) as string[];
  return html`<tr class="${e.outcome !== 'ok' ? 'st-archived' : ''}"><td class="nowrap">${dms(e.at)}</td><td>${e.source_ai}</td><td>${e.token_id ? tokenNames.get(e.token_id) ?? `#${e.token_id}` : '—'}</td><td>${e.transport}</td>
<td>${e.action}</td><td><span class="tag ${e.outcome}">${e.outcome}</span></td><td>${e.domain ?? ''}</td><td>${e.detail ?? ''}</td>
<td>${uids.slice(0, 3).map((u) => html`<a href="/memories/${u}"><code>${u.slice(-6)}</code></a> `)}${uids.length > 3 ? `+${uids.length - 3}` : ''}</td></tr>`;
})}
</tbody></table>`,
    '/audit',
  );
}

export function portabilityPage(p: PageCtx, report?: { imported: number; updated: number; skipped: number; errors: string[] }): string {
  return layout(
    'Export / Import',
    p,
    html`<h1>Export / Import</h1>
<section class="card"><h2>Exporter</h2>
<p>Toute la mémoire (souvenirs, historique, entités). Aucun format propriétaire : JSON pour la sauvegarde/migration, Markdown pour la lecture.</p>
<p><a class="btn" href="/export.json">Télécharger JSON</a> <a class="btn" href="/export.md">Télécharger Markdown</a></p></section>
<section class="card"><h2>Importer</h2>
${report ? html`<p class="flash ${report.errors.length ? 'err' : 'ok'}">Importés : ${report.imported} · mis à jour : ${report.updated} · ignorés : ${report.skipped}${report.errors.length ? html`<br>${report.errors.slice(0, 20).map((e) => html`${e}<br>`)}` : ''}</p>` : ''}
<form method="post" action="/import">
<input type="hidden" name="_csrf" value="${p.csrf}">
<label>Fichier (.json ou .md)<input type="file" id="import-file" accept=".json,.md,.markdown,.txt"></label>
<label>…ou contenu collé<textarea name="content" id="import-content" rows="10" required placeholder='{"format":"cross-brain",…} ou Markdown'></textarea></label>
<label>Format<select name="format" id="import-format"><option value="json">JSON Cross-Brain</option><option value="md">Markdown</option></select></label>
<p class="muted">JSON : fusion par identifiant (la version la plus récente gagne). Markdown : chaque puce sous « ## domaine » / « ### Catégorie » devient un souvenir.</p>
<button>Importer</button></form></section>`,
    '/portability',
  );
}
