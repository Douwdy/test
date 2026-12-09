import { z } from 'zod';
import type { AuthContext } from '../auth/context.js';
import type { MemoryEngine } from '../engine/engine.js';
import { CATEGORIES, CATEGORY_LABELS, STATUSES, type Category, type MemoryRow } from '../engine/types.js';
import { factHash, iso } from '../util/text.js';
import { UUID_RE } from '../util/uuidv7.js';

export const EXPORT_FORMAT = 'cross-brain';
export const EXPORT_VERSION = 1;

const memorySchema = z.object({
  id: z.string().regex(UUID_RE),
  content: z.string().min(1).max(4000),
  domain: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  category: z.enum(CATEGORIES),
  key: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1),
  status: z.enum(STATUSES),
  pinned: z.boolean().optional(),
  source_ai: z.string().min(1).max(32),
  created_at: z.string(),
  updated_at: z.string().optional(),
  last_confirmed_at: z.string().optional(),
  confirm_count: z.number().int().min(1).optional(),
  archived_at: z.string().nullable().optional(),
  superseded_by: z.string().nullable().optional(),
  entities: z.array(z.string()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const exportSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.number().int(),
  exported_at: z.string().optional(),
  domains: z.array(z.object({ name: z.string(), description: z.string().optional() })).optional(),
  memories: z.array(memorySchema),
  history: z
    .array(
      z.object({
        memory_id: z.string(),
        action: z.string(),
        related_id: z.string().nullable().optional(),
        prev_content: z.string().nullable().optional(),
        prev_confidence: z.number().nullable().optional(),
        actor: z.string(),
        at: z.string(),
      }),
    )
    .optional(),
});
export type ExportFile = z.infer<typeof exportSchema>;

function scopedRows(engine: MemoryEngine, ctx: AuthContext): MemoryRow[] {
  const domains = engine.readableDomains(ctx);
  if (domains.length === 0) return [];
  return engine.db
    .prepare(
      `SELECT m.*, s.uid AS superseded_by_uid FROM memories m LEFT JOIN memories s ON s.id = m.superseded_by
       WHERE m.domain IN (${domains.map(() => '?').join(',')}) ORDER BY m.created_at`,
    )
    .all(...domains) as MemoryRow[];
}

/** Export complet et portable (sans embeddings : ils sont recalculés à l'import). */
export function exportJson(engine: MemoryEngine, ctx: AuthContext): ExportFile {
  const rows = scopedRows(engine, ctx);
  const ents = engine.entitiesFor(rows.map((r) => r.id));
  const ids = rows.map((r) => r.id);
  const history = ids.length
    ? (engine.db
        .prepare(
          `SELECT m.uid AS memory_id, h.action, r.uid AS related_id, h.prev_content, h.prev_confidence, h.actor, h.at
           FROM memory_history h JOIN memories m ON m.id = h.memory_id LEFT JOIN memories r ON r.id = h.related_id
           WHERE h.memory_id IN (${ids.map(() => '?').join(',')}) ORDER BY h.id`,
        )
        .all(...ids) as { memory_id: string; action: string; related_id: string | null; prev_content: string | null; prev_confidence: number | null; actor: string; at: number }[])
    : [];
  const readable = new Set(engine.readableDomains(ctx));
  engine.audit.log(ctx, 'export', { detail: `json: ${rows.length} souvenirs` });
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: new Date().toISOString(),
    domains: engine.listDomains().filter((d) => readable.has(d.name)).map((d) => ({ name: d.name, description: d.description })),
    memories: rows.map((r) => ({
      id: r.uid,
      content: r.content,
      domain: r.domain,
      category: r.category,
      key: r.key,
      confidence: r.confidence,
      status: r.status,
      pinned: !!r.pinned,
      source_ai: r.source_ai,
      created_at: iso(r.created_at)!,
      updated_at: iso(r.updated_at)!,
      last_confirmed_at: iso(r.last_confirmed_at)!,
      confirm_count: r.confirm_count,
      archived_at: iso(r.archived_at),
      superseded_by: r.superseded_by_uid,
      entities: ents.get(r.id) ?? [],
      metadata: JSON.parse(r.metadata) as Record<string, unknown>,
    })),
    history: history.map((h) => ({ ...h, at: iso(h.at)! })),
  };
}

const CAT_ORDER: Category[] = ['rule', 'preference', 'project', 'decision', 'fact', 'context'];
const LABEL_TO_CAT = new Map(Object.entries(CATEGORY_LABELS).map(([k, v]) => [v.toLowerCase(), k as Category]));

/** Export Markdown lisible (et ré-importable) : actifs par domaine/catégorie, puis historique. */
export function exportMarkdown(engine: MemoryEngine, ctx: AuthContext): string {
  const rows = scopedRows(engine, ctx);
  const active = rows.filter((r) => r.status === 'active');
  const inactive = rows.filter((r) => r.status !== 'active');
  let md = `# Mémoire Cross-Brain\n\n> Export du ${new Date().toISOString()} — ${active.length} souvenirs actifs, ${inactive.length} remplacés/archivés.\n`;
  const domains = [...new Set(active.map((r) => r.domain))].sort();
  for (const d of domains) {
    md += `\n## ${d}\n`;
    for (const c of CAT_ORDER) {
      const items = active.filter((r) => r.domain === d && r.category === c);
      if (!items.length) continue;
      md += `\n### ${CATEGORY_LABELS[c]}\n\n`;
      for (const r of items) md += `- ${oneLine(r.content)} ${meta(r)}\n`;
    }
  }
  if (inactive.length) {
    md += `\n---\n\n## Historique (remplacés / archivés)\n\n`;
    for (const r of inactive) {
      md += `- ~~${oneLine(r.content)}~~ — ${r.status}${r.superseded_by_uid ? ` par ${r.superseded_by_uid}` : ''} (${r.domain}/${r.category}, ${iso(r.updated_at)!.slice(0, 10)})\n`;
    }
  }
  engine.audit.log(ctx, 'export', { detail: `markdown: ${rows.length} souvenirs` });
  return md;
}

function oneLine(s: string): string {
  return s.replace(/\s*\n\s*/g, ' ');
}
function meta(r: MemoryRow): string {
  const parts = [`id:${r.uid}`, `conf:${r.confidence}`, `src:${r.source_ai}`, `date:${iso(r.last_confirmed_at)!.slice(0, 10)}`];
  if (r.key) parts.push(`key:${r.key}`);
  if (r.pinned) parts.push('pinned');
  return `<!-- ${parts.join(' ')} -->`;
}

export interface ImportReport {
  imported: number;
  skipped: number;
  updated: number;
  errors: string[];
}

/**
 * Import JSON : fusion par id. Un souvenir déjà présent est mis à jour seulement si la version importée
 * est plus récente (updated_at). Les embeddings sont recalculés.
 */
export async function importJson(engine: MemoryEngine, ctx: AuthContext, data: unknown): Promise<ImportReport> {
  const file = exportSchema.parse(data);
  const report: ImportReport = { imported: 0, skipped: 0, updated: 0, errors: [] };
  if (!ctx.canWrite) throw new Error('Permission "write" requise');
  const db = engine.db;
  const allowed = ctx.domains === '*' ? null : new Set(ctx.domains);

  for (const d of file.domains ?? []) {
    if (allowed && !allowed.has(d.name)) continue;
    if (!db.prepare('SELECT 1 FROM domains WHERE name = ?').get(d.name)) engine.addDomain(d.name, d.description ?? '');
  }
  const ms = (s: string | null | undefined, def: number) => (s ? Date.parse(s) || def : def);

  const toInsert: { m: z.infer<typeof memorySchema>; existing: number | null }[] = [];
  for (const m of file.memories) {
    if (allowed && !allowed.has(m.domain)) {
      report.skipped++;
      continue;
    }
    if (!db.prepare('SELECT 1 FROM domains WHERE name = ?').get(m.domain)) engine.addDomain(m.domain);
    const ex = db.prepare('SELECT id, updated_at FROM memories WHERE uid = ?').get(m.id) as { id: number; updated_at: number } | undefined;
    if (ex && ms(m.updated_at, 0) <= ex.updated_at) {
      report.skipped++;
      continue;
    }
    toInsert.push({ m, existing: ex?.id ?? null });
  }

  const embs: Float32Array[] = [];
  for (let i = 0; i < toInsert.length; i += 64) {
    embs.push(...(await engine.embeddings.embed(toInsert.slice(i, i + 64).map((x) => x.m.content), 'passage')));
  }

  db.transaction(() => {
    const idOf = (uid: string) => (db.prepare('SELECT id FROM memories WHERE uid = ?').get(uid) as { id: number } | undefined)?.id ?? null;
    toInsert.forEach(({ m, existing }, i) => {
      const created = ms(m.created_at, Date.now());
      const vals = [
        m.content,
        factHash(m.content),
        m.domain,
        m.category,
        m.confidence,
        m.status === 'superseded' ? 'archived' : m.status, // lien superseded_by rétabli au 2e passage
        m.pinned ? 1 : 0,
        m.source_ai.toLowerCase(),
        ms(m.updated_at, created),
        ms(m.last_confirmed_at, created),
        m.confirm_count ?? 1,
        m.archived_at ? ms(m.archived_at, created) : null,
        engine.embeddings.id,
        JSON.stringify(m.metadata ?? {}),
      ] as const;
      let id: number;
      if (existing) {
        db.prepare(
          `UPDATE memories SET content=?, content_hash=?, domain=?, category=?, confidence=?, status=?, pinned=?, source_ai=?,
             updated_at=?, last_confirmed_at=?, confirm_count=?, archived_at=?, embedding_model=?, metadata=?, key=NULL, superseded_by=NULL
           WHERE id=?`,
        ).run(...vals, existing);
        db.prepare('DELETE FROM memories_vec WHERE memory_id = ?').run(BigInt(existing));
        id = existing;
        report.updated++;
      } else {
        const info = db
          .prepare(
            `INSERT INTO memories (content, content_hash, domain, category, confidence, status, pinned, source_ai,
               updated_at, last_confirmed_at, confirm_count, archived_at, embedding_model, metadata, uid, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(...vals, m.id, created);
        id = Number(info.lastInsertRowid);
        report.imported++;
      }
      engine.vecInsert(id, embs[i]!, m.domain, m.status === 'superseded' ? 'archived' : m.status);
      engine.linkEntities(id, m.domain, m.entities);
    });

    // 2e passage : liens de remplacement et clés (sans violer l'unicité des clés actives)
    for (const { m } of toInsert) {
      const id = idOf(m.id)!;
      if (m.status === 'superseded') {
        const by = m.superseded_by ? idOf(m.superseded_by) : null;
        db.prepare(`UPDATE memories SET status='superseded', superseded_by=? WHERE id=?`).run(by, id);
        engine.vecSetStatus(id, 'superseded');
      }
      if (m.key && m.status === 'active') {
        try {
          db.prepare('UPDATE memories SET key = ? WHERE id = ?').run(m.key, id);
        } catch {
          report.errors.push(`clé "${m.key}" déjà utilisée dans ${m.domain} : ignorée pour ${m.id}`);
        }
      }
    }

    // Historique (uniquement pour les souvenirs nouvellement importés)
    const fresh = new Set(toInsert.filter((x) => !x.existing).map((x) => x.m.id));
    for (const h of file.history ?? []) {
      if (!fresh.has(h.memory_id)) continue;
      const mid = idOf(h.memory_id);
      if (!mid) continue;
      engine.history(mid, h.action, ctx, h.actor, {
        related: h.related_id ? idOf(h.related_id) : null,
        prevContent: h.prev_content ?? null,
        prevConfidence: h.prev_confidence ?? null,
        at: ms(h.at, Date.now()),
      });
    }
  })();

  engine.audit.log(ctx, 'import', { detail: `json: +${report.imported} ~${report.updated} =${report.skipped}` });
  return report;
}

/** Import Markdown (format de exportMarkdown, ou liste à puces libre sous "## domaine" / "### Catégorie"). */
export async function importMarkdown(engine: MemoryEngine, ctx: AuthContext, md: string): Promise<ImportReport> {
  const report: ImportReport = { imported: 0, skipped: 0, updated: 0, errors: [] };
  let domain = 'general';
  let category: Category = 'fact';
  let inHistory = false;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      const name = h2[1]!.split(/\s+—\s+/)[0]!.trim().toLowerCase();
      inHistory = /^historique/.test(name);
      if (!inHistory) domain = name;
      continue;
    }
    const h3 = /^###\s+(.+)$/.exec(line);
    if (h3) {
      const lbl = h3[1]!.trim().toLowerCase();
      category = LABEL_TO_CAT.get(lbl) ?? ((CATEGORIES as readonly string[]).includes(lbl) ? (lbl as Category) : 'fact');
      continue;
    }
    const b = /^[-*]\s+(.+)$/.exec(line);
    if (!b || inHistory) continue;
    let text = b[1]!;
    const metaM = /<!--(.*?)-->/.exec(text);
    const metaKV = new Map<string, string>();
    if (metaM) {
      for (const part of metaM[1]!.trim().split(/\s+/)) {
        const [k, ...v] = part.split(':');
        metaKV.set(k!, v.join(':') || 'true');
      }
      text = text.replace(metaM[0], '').trim();
    }
    if (!text) continue;
    try {
      if (!engine.db.prepare('SELECT 1 FROM domains WHERE name = ?').get(domain)) engine.addDomain(domain);
      const r = await engine.upsert(ctx, {
        fact: text,
        domain,
        category,
        confidence: metaKV.has('conf') ? Number(metaKV.get('conf')) : 0.8,
        source_ai: metaKV.get('src') ?? 'import',
        key: metaKV.get('key') ?? null,
        pinned: metaKV.has('pinned'),
        force_new: true,
      });
      if (r.action === 'confirmed') report.skipped++;
      else report.imported++;
    } catch (e) {
      report.errors.push(`${text.slice(0, 60)} : ${(e as Error).message}`);
    }
  }
  return report;
}

