import { AccessError, type AuthContext } from '../auth/context.js';
import { createVecTable, getMeta, setMeta, vecTableExists, type DB } from '../db/connection.js';
import type { AuditLog } from '../db/repos/audit.js';
import type { EmbeddingProvider } from '../embeddings/provider.js';
import { logger } from '../util/logger.js';
import { factHash, iso, truncate, words } from '../util/text.js';
import { UUID_RE, uuidv7 } from '../util/uuidv7.js';
import { finalScore, ftsQuery, recency, rrf } from './ranking.js';
import { renderProfile } from './profile.js';
import {
  CATEGORIES,
  NotFoundError,
  ValidationError,
  type Category,
  type MemoryDTO,
  type MemoryRow,
  type ScoredMemory,
  type Status,
  type UpsertInput,
  type UpsertResult,
} from './types.js';

export interface EngineConfig {
  supersedeMode: 'confirm' | 'auto' | 'off';
  dedupThreshold: number;
  conflictThreshold: number;
  relatedThreshold: number;
  recencyHalfLifeDays: number;
  profileMaxChars: number;
  searchMinSimilarity: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  supersedeMode: 'confirm',
  dedupThreshold: 0.95,
  conflictThreshold: 0.85,
  relatedThreshold: 0.75,
  recencyHalfLifeDays: 180,
  profileMaxChars: 8000,
  searchMinSimilarity: 0.25,
};

const SELECT_MEM = `SELECT m.*, s.uid AS superseded_by_uid FROM memories m LEFT JOIN memories s ON s.id = m.superseded_by`;
const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SOURCE_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

export interface ListFilter {
  q?: string;
  domain?: string;
  category?: string;
  status?: string;
  source?: string;
  limit?: number;
  offset?: number;
}

export interface EditPatch {
  content?: string;
  domain?: string;
  category?: Category;
  key?: string | null;
  confidence?: number;
  pinned?: boolean;
}

export interface HistoryEntry {
  action: string;
  at: string;
  actor: string;
  related: string | null;
  prev_content: string | null;
  prev_confidence: number | null;
}

export class MemoryEngine {
  constructor(
    readonly db: DB,
    readonly embeddings: EmbeddingProvider,
    readonly audit: AuditLog,
    readonly cfg: EngineConfig = DEFAULT_ENGINE_CONFIG,
  ) {}

  // ---------------------------------------------------------------- init / index

  async init(): Promise<void> {
    await this.embeddings.init();
    await this.ensureIndex();
  }

  /** Crée/recrée l'index vectoriel si le modèle a changé, puis indexe les manquants. */
  async ensureIndex(): Promise<void> {
    const model = getMeta(this.db, 'embedding_model');
    const dim = Number(getMeta(this.db, 'embedding_dim') ?? 0);
    if (!vecTableExists(this.db) || model !== this.embeddings.id || dim !== this.embeddings.dim) {
      if (model && model !== this.embeddings.id) {
        logger.warn({ from: model, to: this.embeddings.id }, 'modèle d’embeddings modifié : ré-indexation complète');
      }
      this.db.transaction(() => {
        createVecTable(this.db, this.embeddings.dim);
        setMeta(this.db, 'embedding_model', this.embeddings.id);
        setMeta(this.db, 'embedding_dim', String(this.embeddings.dim));
      })();
    }
    await this.reindex(false);
  }

  /** Ré-embarque tous les souvenirs (all=true) ou seulement ceux absents de l'index. */
  async reindex(all: boolean): Promise<number> {
    const rows = this.db
      .prepare(
        all
          ? 'SELECT id, content, domain, status FROM memories'
          : 'SELECT id, content, domain, status FROM memories WHERE id NOT IN (SELECT memory_id FROM memories_vec)',
      )
      .all() as Pick<MemoryRow, 'id' | 'content' | 'domain' | 'status'>[];
    if (rows.length === 0) return 0;
    logger.info({ count: rows.length }, 'indexation vectorielle');
    for (let i = 0; i < rows.length; i += 64) {
      const batch = rows.slice(i, i + 64);
      const embs = await this.embeddings.embed(
        batch.map((r) => r.content),
        'passage',
      );
      this.db.transaction(() => {
        batch.forEach((r, j) => {
          this.vecDelete(r.id);
          this.vecInsert(r.id, embs[j]!, r.domain, r.status);
          this.db.prepare('UPDATE memories SET embedding_model = ? WHERE id = ?').run(this.embeddings.id, r.id);
        });
      })();
    }
    return rows.length;
  }

  // ---------------------------------------------------------------- domains

  listDomains(): { name: string; description: string; count: number }[] {
    return this.db
      .prepare(
        `SELECT d.name, d.description, count(m.id) AS count FROM domains d
         LEFT JOIN memories m ON m.domain = d.name AND m.status = 'active'
         GROUP BY d.name ORDER BY d.name`,
      )
      .all() as { name: string; description: string; count: number }[];
  }

  addDomain(name: string, description = ''): void {
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(name)) throw new ValidationError('Nom de domaine invalide (a-z, 0-9, _ -)');
    this.db.prepare('INSERT INTO domains (name, description) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET description = excluded.description').run(
      name,
      description,
    );
  }

  removeDomain(name: string): void {
    const n = (this.db.prepare('SELECT count(*) AS n FROM memories WHERE domain = ?').get(name) as { n: number }).n;
    if (n > 0) throw new ValidationError(`Le domaine "${name}" contient encore ${n} souvenir(s)`);
    this.db.prepare('DELETE FROM domains WHERE name = ?').run(name);
  }

  /** Domaines lisibles par le contexte (intersection avec les domaines existants). */
  readableDomains(ctx: AuthContext, requested?: string | null): string[] {
    const all = (this.db.prepare('SELECT name FROM domains').all() as { name: string }[]).map((r) => r.name);
    const allowed = ctx.domains === '*' ? all : all.filter((d) => (ctx.domains as string[]).includes(d));
    if (requested) {
      if (!all.includes(requested)) throw new ValidationError(`Domaine inconnu : ${requested}. Domaines : ${all.join(', ')}`);
      if (!allowed.includes(requested)) throw new AccessError(`Accès refusé au domaine "${requested}"`);
      return [requested];
    }
    return allowed;
  }

  private assertCan(ctx: AuthContext, perm: 'read' | 'write' | 'delete', domain?: string): void {
    const ok = perm === 'read' ? ctx.canRead : perm === 'write' ? ctx.canWrite : ctx.canDelete;
    if (!ok) throw new AccessError(`Permission "${perm}" refusée pour ce jeton`);
    if (domain !== undefined) this.readableDomains(ctx, domain);
  }

  // ---------------------------------------------------------------- search

  async search(
    ctx: AuthContext,
    p: { query: string; domain?: string | null; category?: Category | null; limit?: number; includeInactive?: boolean },
  ): Promise<ScoredMemory[]> {
    try {
      this.assertCan(ctx, 'read');
      const domains = this.readableDomains(ctx, p.domain);
      const limit = Math.min(Math.max(p.limit ?? 10, 1), 50);
      if (domains.length === 0 || !p.query.trim()) return [];
      const statuses: Status[] = p.includeInactive ? ['active', 'superseded', 'archived'] : ['active'];

      const [qv] = await this.embeddings.embed([p.query], 'query');
      const k = Math.min(Math.max(limit * 5, 25), 200);
      const vecHits = this.db
        .prepare(
          `SELECT memory_id AS id, distance FROM memories_vec
           WHERE embedding MATCH ? AND k = ? AND status IN (${ph(statuses)}) AND domain IN (${ph(domains)})
           ORDER BY distance`,
        )
        .all(qv!, k, ...statuses, ...domains) as { id: number; distance: number }[];

      const fq = ftsQuery(words(p.query));
      const ftsHits = fq
        ? (this.db
            .prepare(
              `SELECT m.id FROM memories_fts f JOIN memories m ON m.id = f.rowid
               WHERE memories_fts MATCH ? AND m.status IN (${ph(statuses)}) AND m.domain IN (${ph(domains)})
               ORDER BY bm25(memories_fts) LIMIT ?`,
            )
            .all(fq, ...statuses, ...domains, k) as { id: number }[])
        : [];

      const fused = new Map<number, { f: number; sim: number | null; lexical: boolean }>();
      vecHits.forEach((h, i) => fused.set(h.id, { f: rrf(i), sim: 1 - h.distance, lexical: false }));
      ftsHits.forEach((h, i) => {
        const e = fused.get(h.id) ?? { f: 0, sim: null, lexical: false };
        e.f += rrf(i);
        e.lexical = true;
        fused.set(h.id, e);
      });
      for (const [id, e] of fused) {
        if (!e.lexical && (e.sim ?? 0) < this.cfg.searchMinSimilarity) fused.delete(id);
      }

      const rows = this.rowsByIds([...fused.keys()]).filter((r) => !p.category || r.category === p.category);
      const ents = this.entitiesFor(rows.map((r) => r.id));
      const now = Date.now();
      const results = rows
        .map((r) => {
          const e = fused.get(r.id)!;
          const rec = recency(r.last_confirmed_at, this.cfg.recencyHalfLifeDays, r.category, !!r.pinned, now);
          const statusPenalty = r.status === 'active' ? 1 : 0.5;
          return {
            ...this.toDTO(r, ents.get(r.id)),
            score: round(finalScore(e.f, rec, r.confidence) * statusPenalty),
            similarity: e.sim == null ? null : round(e.sim),
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      this.audit.log(ctx, 'search', { domain: p.domain ?? null, uids: results.map((r) => r.id), detail: p.query });
      return results;
    } catch (e) {
      this.auditError(ctx, 'search', e, p.domain);
      throw e;
    }
  }

  // ---------------------------------------------------------------- upsert

  async upsert(ctx: AuthContext, input: UpsertInput): Promise<UpsertResult> {
    try {
      return await this.doUpsert(ctx, input);
    } catch (e) {
      this.auditError(ctx, 'upsert', e, input.domain);
      throw e;
    }
  }

  private async doUpsert(ctx: AuthContext, input: UpsertInput): Promise<UpsertResult> {
    const fact = input.fact?.trim() ?? '';
    if (!fact) throw new ValidationError('Le fait est vide');
    if (fact.length > 4000) throw new ValidationError('Le fait dépasse 4000 caractères');
    if (!CATEGORIES.includes(input.category)) throw new ValidationError(`Catégorie invalide (${CATEGORIES.join(', ')})`);
    this.assertCan(ctx, 'write', input.domain);
    const key = normalizeKey(input.key);
    const confidence = clamp(input.confidence ?? 0.8);
    // En HTTP l'identité vient du jeton (non usurpable) ; en stdio/admin on accepte le paramètre.
    const sourceAi = ctx.transport === 'http' ? ctx.sourceAi : normalizeSource(input.source_ai) ?? ctx.sourceAi;
    const hash = factHash(fact);
    const [emb] = await this.embeddings.embed([fact], 'passage');

    return this.db.transaction((): UpsertResult => {
      const now = Date.now();
      const targets = new Map<number, MemoryRow>();

      if (input.replaces) {
        const t = this.rowByUid(input.replaces);
        if (!t) throw new NotFoundError(`Souvenir à remplacer introuvable : ${input.replaces}`);
        this.readableDomains(ctx, t.domain);
        if (t.status !== 'active') throw new ValidationError(`Le souvenir ${t.uid} n'est pas actif (${t.status})`);
        targets.set(t.id, t);
      }
      if (key) {
        const t = this.db.prepare(`${SELECT_MEM} WHERE m.domain = ? AND m.key = ? AND m.status = 'active'`).get(input.domain, key) as
          | MemoryRow
          | undefined;
        if (t) targets.set(t.id, t);
      }

      // 1. Doublon exact (texte normalisé identique, même domaine)
      const exact = this.db
        .prepare(`${SELECT_MEM} WHERE m.content_hash = ? AND m.domain = ? AND m.status = 'active' ORDER BY m.id DESC LIMIT 1`)
        .get(hash, input.domain) as MemoryRow | undefined;

      // 2. Voisins sémantiques
      const neighbors = (
        this.db
          .prepare(
            `SELECT memory_id AS id, distance FROM memories_vec
             WHERE embedding MATCH ? AND k = 8 AND status = 'active' AND domain = ? ORDER BY distance`,
          )
          .all(emb!, input.domain) as { id: number; distance: number }[]
      ).map((n) => ({ id: n.id, sim: 1 - n.distance }));
      const nRows = new Map(this.rowsByIds(neighbors.map((n) => n.id)).map((r) => [r.id, r]));

      let survivor: MemoryRow | undefined = exact;
      if (!survivor && targets.size === 0 && !input.force_new) {
        const dup = neighbors.find(
          (n) => n.sim >= this.cfg.dedupThreshold && compatibleKey(nRows.get(n.id), key) && nRows.get(n.id)?.category === input.category,
        );
        if (dup) survivor = nRows.get(dup.id);
      }

      if (survivor) {
        // Confirmation d'un fait existant.
        targets.delete(survivor.id);
        const replaced = this.supersede([...targets.values()], survivor.id, ctx, sourceAi, now);
        const newKey = survivor.key ?? (key && !this.activeKeyTaken(input.domain, key, [survivor.id]) ? key : null);
        this.db
          .prepare(
            `UPDATE memories SET last_confirmed_at = ?, updated_at = ?, confirm_count = confirm_count + 1,
               confidence = max(confidence, ?), key = ?, pinned = max(pinned, ?) WHERE id = ?`,
          )
          .run(now, now, confidence, newKey, input.pinned ? 1 : 0, survivor.id);
        this.history(survivor.id, 'confirmed', ctx, sourceAi);
        this.linkEntities(survivor.id, input.domain, input.entities, now);
        const memory = this.dto(survivor.id);
        this.audit.log(ctx, 'upsert', { domain: input.domain, uids: [memory.id, ...replaced.map((r) => r.id)], detail: `confirmed: ${fact}` });
        return {
          action: replaced.length ? 'superseded' : 'confirmed',
          message: replaced.length
            ? `Fait déjà connu, confirmé ; ${replaced.length} ancien(s) souvenir(s) remplacé(s).`
            : 'Fait déjà connu : date de confirmation rafraîchie.',
          memory,
          replaced: replaced.length ? replaced : undefined,
        };
      }

      // 3. Conflits potentiels (similaires mais différents, même catégorie)
      if (targets.size === 0 && !input.force_new && this.cfg.supersedeMode !== 'off') {
        const conflicts = neighbors.filter((n) => {
          const r = nRows.get(n.id);
          return r && n.sim >= this.cfg.conflictThreshold && r.category === input.category && compatibleKey(r, key);
        });
        if (conflicts.length > 0) {
          if (this.cfg.supersedeMode === 'auto') {
            const best = nRows.get(conflicts[0]!.id)!;
            targets.set(best.id, best);
          } else {
            const ents = this.entitiesFor(conflicts.map((c) => c.id));
            const candidates = conflicts.map((c) => ({ ...this.toDTO(nRows.get(c.id)!, ents.get(c.id)), similarity: round(c.sim) }));
            this.audit.log(ctx, 'upsert', { domain: input.domain, uids: candidates.map((c) => c.id), detail: `needs_confirmation: ${fact}` });
            return {
              action: 'needs_confirmation',
              message:
                'Rien n’a été enregistré : des souvenirs très proches existent. Si le nouveau fait les met à jour ou les contredit, ' +
                'rappelle memory_upsert avec replaces="<id>". S’il s’agit d’un fait distinct, rappelle avec force_new=true.',
              candidates,
            };
          }
        }
      }

      // 4. Insertion
      if (key && this.activeKeyTaken(input.domain, key, [...targets.keys()])) {
        throw new ValidationError(`La clé "${key}" est déjà utilisée par un souvenir actif du domaine ${input.domain}`);
      }
      const uid = uuidv7(now);
      const info = this.db
        .prepare(
          `INSERT INTO memories (uid, content, content_hash, domain, category, key, confidence, status, pinned,
             source_ai, token_id, created_at, updated_at, last_confirmed_at, embedding_model, metadata)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          uid,
          fact,
          hash,
          input.domain,
          input.category,
          confidence,
          input.pinned ? 1 : 0,
          sourceAi,
          ctx.tokenId,
          now,
          now,
          now,
          this.embeddings.id,
          JSON.stringify(input.metadata ?? {}),
        );
      const id = Number(info.lastInsertRowid);
      this.vecInsert(id, emb!, input.domain, 'active');
      this.history(id, 'created', ctx, sourceAi);
      const replaced = this.supersede([...targets.values()], id, ctx, sourceAi, now);
      if (key) this.db.prepare('UPDATE memories SET key = ? WHERE id = ?').run(key, id);
      this.linkEntities(id, input.domain, input.entities, now);

      const replacedIds = new Set(targets.keys());
      const relatedN = neighbors.filter((n) => !replacedIds.has(n.id) && n.sim >= this.cfg.relatedThreshold).slice(0, 5);
      const ents = this.entitiesFor(relatedN.map((n) => n.id));
      const related = relatedN.map((n) => ({ ...this.toDTO(nRows.get(n.id)!, ents.get(n.id)), similarity: round(n.sim) }));

      const memory = this.dto(id);
      this.audit.log(ctx, 'upsert', { domain: input.domain, uids: [uid, ...replaced.map((r) => r.id)], detail: fact });
      return {
        action: replaced.length ? 'superseded' : 'created',
        message: replaced.length
          ? `Nouveau fait enregistré ; ${replaced.length} ancien(s) souvenir(s) passé(s) en "superseded".`
          : 'Nouveau fait enregistré.',
        memory,
        replaced: replaced.length ? replaced : undefined,
        related: related.length ? related : undefined,
      };
    })();
  }

  private supersede(targets: MemoryRow[], byId: number, ctx: AuthContext, actor: string, now: number): MemoryDTO[] {
    const out: MemoryDTO[] = [];
    for (const t of targets) {
      this.db
        .prepare(`UPDATE memories SET status = 'superseded', superseded_by = ?, key = NULL, updated_at = ? WHERE id = ?`)
        .run(byId, now, t.id);
      this.vecSetStatus(t.id, 'superseded');
      this.history(t.id, 'superseded', ctx, actor, { related: byId });
      // la clé est transférée au remplaçant
      out.push(this.dto(t.id));
    }
    return out;
  }

  private activeKeyTaken(domain: string, key: string, exceptIds: number[]): boolean {
    const r = this.db.prepare(`SELECT id FROM memories WHERE domain = ? AND key = ? AND status = 'active'`).get(domain, key) as
      | { id: number }
      | undefined;
    return !!r && !exceptIds.includes(r.id);
  }

  // ---------------------------------------------------------------- delete / archive

  /** Outil memory_delete : un id archive (ou supprime avec hard) ; une requête ne fait que lister des candidats. */
  async remove(
    ctx: AuthContext,
    p: { id_or_query: string; hard?: boolean; reason?: string },
  ): Promise<{ action: 'archived' | 'deleted' | 'candidates'; message: string; memory?: MemoryDTO; candidates?: ScoredMemory[] }> {
    const v = p.id_or_query.trim();
    if (UUID_RE.test(v)) {
      if (p.hard) {
        const m = this.hardDelete(ctx, v);
        return { action: 'deleted', message: 'Souvenir supprimé définitivement.', memory: m };
      }
      const m = this.archive(ctx, v, p.reason);
      return { action: 'archived', message: 'Souvenir archivé (récupérable depuis l’interface d’administration).', memory: m };
    }
    const candidates = await this.search(ctx, { query: v, limit: 5 });
    return {
      action: 'candidates',
      message:
        candidates.length > 0
          ? 'Aucune suppression effectuée. Voici les souvenirs correspondants : rappelle memory_delete avec l’id exact à archiver.'
          : 'Aucun souvenir correspondant.',
      candidates,
    };
  }

  archive(ctx: AuthContext, uid: string, reason?: string): MemoryDTO {
    return this.guard(ctx, 'archive', () => {
      const r = this.mustGet(uid);
      this.assertCan(ctx, 'write', r.domain);
      if (r.status === 'archived') return this.dto(r.id);
      const now = Date.now();
      this.db.transaction(() => {
        this.db.prepare(`UPDATE memories SET status = 'archived', archived_at = ?, updated_at = ?, key = NULL, superseded_by = NULL WHERE id = ?`).run(now, now, r.id);
        this.vecSetStatus(r.id, 'archived');
        this.history(r.id, 'archived', ctx, ctx.sourceAi, { prevContent: reason ? `raison : ${reason}` : null });
      })();
      this.audit.log(ctx, 'archive', { domain: r.domain, uids: [uid], detail: reason ?? null });
      return this.dto(r.id);
    });
  }

  restore(ctx: AuthContext, uid: string): MemoryDTO {
    return this.guard(ctx, 'restore', () => {
      const r = this.mustGet(uid);
      this.assertCan(ctx, 'write', r.domain);
      if (r.status === 'active') return this.dto(r.id);
      const now = Date.now();
      this.db.transaction(() => {
        this.db
          .prepare(`UPDATE memories SET status = 'active', superseded_by = NULL, archived_at = NULL, updated_at = ?, last_confirmed_at = ? WHERE id = ?`)
          .run(now, now, r.id);
        this.vecSetStatus(r.id, 'active');
        this.history(r.id, 'restored', ctx, ctx.sourceAi);
      })();
      this.audit.log(ctx, 'restore', { domain: r.domain, uids: [uid] });
      return this.dto(r.id);
    });
  }

  hardDelete(ctx: AuthContext, uid: string): MemoryDTO {
    return this.guard(ctx, 'delete', () => {
      const r = this.mustGet(uid);
      this.assertCan(ctx, 'delete', r.domain);
      const dto = this.dto(r.id);
      this.db.transaction(() => {
        this.vecDelete(r.id);
        this.db.prepare('DELETE FROM memories WHERE id = ?').run(r.id);
      })();
      this.audit.log(ctx, 'delete', { domain: r.domain, uids: [uid], detail: r.content });
      return dto;
    });
  }

  // ---------------------------------------------------------------- edit (admin)

  async edit(ctx: AuthContext, uid: string, patch: EditPatch): Promise<MemoryDTO> {
    const r = this.mustGet(uid);
    this.assertCan(ctx, 'write', r.domain);
    if (patch.domain && patch.domain !== r.domain) this.assertCan(ctx, 'write', patch.domain);
    if (patch.category && !CATEGORIES.includes(patch.category)) throw new ValidationError('Catégorie invalide');
    const content = patch.content?.trim();
    if (content !== undefined && (!content || content.length > 4000)) throw new ValidationError('Contenu invalide');
    const contentChanged = content !== undefined && content !== r.content;
    const domain = patch.domain ?? r.domain;
    const emb = contentChanged ? (await this.embeddings.embed([content], 'passage'))[0] : undefined;
    const key = patch.key === undefined ? r.key : normalizeKey(patch.key);
    if (key && r.status === 'active' && this.activeKeyTaken(domain, key, [r.id])) {
      throw new ValidationError(`La clé "${key}" est déjà utilisée dans ${domain}`);
    }
    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE memories SET content = ?, content_hash = ?, domain = ?, category = ?, key = ?, confidence = ?,
             pinned = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          content ?? r.content,
          contentChanged ? factHash(content) : r.content_hash,
          domain,
          patch.category ?? r.category,
          key,
          clamp(patch.confidence ?? r.confidence),
          patch.pinned === undefined ? r.pinned : patch.pinned ? 1 : 0,
          now,
          r.id,
        );
      if (emb || domain !== r.domain) {
        const vec = emb ?? this.vecGet(r.id);
        this.vecDelete(r.id);
        if (vec) this.vecInsert(r.id, vec, domain, r.status);
      }
      this.history(r.id, 'edited', ctx, ctx.sourceAi, { prevContent: r.content, prevConfidence: r.confidence });
    })();
    this.audit.log(ctx, 'edit', { domain, uids: [uid] });
    return this.dto(r.id);
  }

  // ---------------------------------------------------------------- profile

  profile(ctx: AuthContext, domain?: string | null): { markdown: string; count: number } {
    return this.guard(ctx, 'profile', () => {
      this.assertCan(ctx, 'read');
      const domains = this.readableDomains(ctx, domain);
      if (domains.length === 0) return { markdown: '# Profil Cross-Brain\n\n_Aucun domaine accessible._\n', count: 0 };
      const rows = this.db
        .prepare(
          `${SELECT_MEM} WHERE m.status = 'active' AND m.domain IN (${ph(domains)})
           AND (m.category IN ('rule','preference','project','decision') OR m.pinned = 1)
           ORDER BY m.pinned DESC, m.confidence DESC, m.last_confirmed_at DESC LIMIT 500`,
        )
        .all(...domains) as MemoryRow[];
      const out = renderProfile(rows, this.cfg.profileMaxChars, this.listDomains());
      this.audit.log(ctx, 'profile', { domain: domain ?? null, detail: `${out.count} faits` });
      return out;
    });
  }

  // ---------------------------------------------------------------- lecture / admin

  get(ctx: AuthContext, uid: string): MemoryDTO {
    const r = this.mustGet(uid);
    this.assertCan(ctx, 'read', r.domain);
    return this.dto(r.id);
  }

  list(ctx: AuthContext, f: ListFilter): { items: MemoryDTO[]; total: number } {
    const domains = this.readableDomains(ctx, f.domain || null);
    if (domains.length === 0) return { items: [], total: 0 };
    const where = [`m.domain IN (${ph(domains)})`];
    const args: unknown[] = [...domains];
    if (f.category) (where.push('m.category = ?'), args.push(f.category));
    if (f.status) (where.push('m.status = ?'), args.push(f.status));
    if (f.source) (where.push('m.source_ai = ?'), args.push(f.source));
    if (f.q?.trim()) {
      const fq = ftsQuery(words(f.q));
      if (fq) {
        where.push('m.id IN (SELECT rowid FROM memories_fts WHERE memories_fts MATCH ?)');
        args.push(fq);
      }
    }
    const w = where.join(' AND ');
    const total = (this.db.prepare(`SELECT count(*) AS n FROM memories m WHERE ${w}`).get(...args) as { n: number }).n;
    const rows = this.db
      .prepare(`${SELECT_MEM} WHERE ${w} ORDER BY m.updated_at DESC LIMIT ? OFFSET ?`)
      .all(...args, Math.min(f.limit ?? 50, 500), f.offset ?? 0) as MemoryRow[];
    const ents = this.entitiesFor(rows.map((r) => r.id));
    return { items: rows.map((r) => this.toDTO(r, ents.get(r.id))), total };
  }

  sources(): string[] {
    return (this.db.prepare('SELECT DISTINCT source_ai FROM memories ORDER BY 1').all() as { source_ai: string }[]).map((r) => r.source_ai);
  }

  stats(): Record<Status, number> {
    const out: Record<Status, number> = { active: 0, superseded: 0, archived: 0 };
    for (const r of this.db.prepare('SELECT status, count(*) AS n FROM memories GROUP BY status').all() as { status: Status; n: number }[]) {
      out[r.status] = r.n;
    }
    return out;
  }

  /** Historique d'un souvenir + lignée (prédécesseurs remplacés / successeur). */
  lineage(ctx: AuthContext, uid: string): { memory: MemoryDTO; history: HistoryEntry[]; predecessors: MemoryDTO[]; successors: MemoryDTO[] } {
    const r = this.mustGet(uid);
    this.assertCan(ctx, 'read', r.domain);
    const history = this.db
      .prepare(
        `SELECT h.action, h.at, h.actor, rel.uid AS related, h.prev_content, h.prev_confidence
         FROM memory_history h LEFT JOIN memories rel ON rel.id = h.related_id WHERE h.memory_id = ? ORDER BY h.id`,
      )
      .all(r.id) as (Omit<HistoryEntry, 'at'> & { at: number })[];
    const predecessors: MemoryDTO[] = [];
    const seen = new Set<number>([r.id]);
    let frontier = [r.id];
    while (frontier.length && predecessors.length < 100) {
      const rows = this.db.prepare(`${SELECT_MEM} WHERE m.superseded_by IN (${ph(frontier)}) ORDER BY m.created_at DESC`).all(...frontier) as MemoryRow[];
      frontier = [];
      for (const p of rows) if (!seen.has(p.id)) (seen.add(p.id), frontier.push(p.id), predecessors.push(this.toDTO(p)));
    }
    const successors: MemoryDTO[] = [];
    let cur = r.superseded_by;
    while (cur && !seen.has(cur) && successors.length < 100) {
      seen.add(cur);
      const s = this.rowsByIds([cur])[0];
      if (!s) break;
      successors.push(this.toDTO(s));
      cur = s.superseded_by;
    }
    return { memory: this.dto(r.id), history: history.map((h) => ({ ...h, at: iso(h.at)! })), predecessors, successors };
  }

  // ---------------------------------------------------------------- helpers internes

  rowByUid(uid: string): MemoryRow | undefined {
    return this.db.prepare(`${SELECT_MEM} WHERE m.uid = ?`).get(uid) as MemoryRow | undefined;
  }

  private mustGet(uid: string): MemoryRow {
    const r = this.rowByUid(uid);
    if (!r) throw new NotFoundError(`Souvenir introuvable : ${uid}`);
    return r;
  }

  private rowsByIds(ids: number[]): MemoryRow[] {
    if (ids.length === 0) return [];
    return this.db.prepare(`${SELECT_MEM} WHERE m.id IN (${ph(ids)})`).all(...ids) as MemoryRow[];
  }

  dto(id: number): MemoryDTO {
    const r = this.rowsByIds([id])[0];
    if (!r) throw new NotFoundError(`Souvenir ${id} introuvable`);
    return this.toDTO(r, this.entitiesFor([id]).get(id));
  }

  toDTO(r: MemoryRow, entities: string[] = []): MemoryDTO {
    return {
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
      superseded_by: r.superseded_by_uid,
      entities,
    };
  }

  entitiesFor(ids: number[]): Map<number, string[]> {
    const out = new Map<number, string[]>();
    if (ids.length === 0) return out;
    const rows = this.db
      .prepare(`SELECT me.memory_id, e.name FROM memory_entities me JOIN entities e ON e.id = me.entity_id WHERE me.memory_id IN (${ph(ids)}) ORDER BY e.name`)
      .all(...ids) as { memory_id: number; name: string }[];
    for (const r of rows) out.set(r.memory_id, [...(out.get(r.memory_id) ?? []), r.name]);
    return out;
  }

  linkEntities(memoryId: number, domain: string, names: string[] | undefined, now = Date.now()): void {
    for (const raw of names ?? []) {
      const name = raw.trim().slice(0, 100);
      if (!name) continue;
      this.db.prepare('INSERT INTO entities (name, domain, created_at) VALUES (?, ?, ?) ON CONFLICT(name, domain) DO NOTHING').run(name, domain, now);
      const e = this.db.prepare('SELECT id FROM entities WHERE name = ? AND domain = ?').get(name, domain) as { id: number };
      this.db.prepare('INSERT OR IGNORE INTO memory_entities (memory_id, entity_id) VALUES (?, ?)').run(memoryId, e.id);
    }
  }

  history(
    memoryId: number,
    action: string,
    ctx: AuthContext,
    actor: string,
    o: { related?: number | null; prevContent?: string | null; prevConfidence?: number | null; at?: number } = {},
  ): void {
    this.db
      .prepare(
        `INSERT INTO memory_history (memory_id, action, related_id, prev_content, prev_confidence, actor, token_id, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(memoryId, action, o.related ?? null, o.prevContent ?? null, o.prevConfidence ?? null, actor, ctx.tokenId, o.at ?? Date.now());
  }

  vecInsert(id: number, emb: Float32Array, domain: string, status: Status): void {
    this.db.prepare('INSERT INTO memories_vec (memory_id, embedding, domain, status) VALUES (?, ?, ?, ?)').run(BigInt(id), emb, domain, status);
  }
  private vecDelete(id: number): void {
    this.db.prepare('DELETE FROM memories_vec WHERE memory_id = ?').run(BigInt(id));
  }
  vecSetStatus(id: number, status: Status): void {
    this.db.prepare('UPDATE memories_vec SET status = ? WHERE memory_id = ?').run(status, BigInt(id));
  }
  private vecGet(id: number): Float32Array | undefined {
    const r = this.db.prepare('SELECT embedding FROM memories_vec WHERE memory_id = ?').get(BigInt(id)) as { embedding: Buffer } | undefined;
    return r ? new Float32Array(r.embedding.buffer.slice(r.embedding.byteOffset, r.embedding.byteOffset + r.embedding.byteLength)) : undefined;
  }

  private guard<T>(ctx: AuthContext, action: string, fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      this.auditError(ctx, action, e);
      throw e;
    }
  }

  private auditError(ctx: AuthContext, action: string, e: unknown, domain?: string | null): void {
    const denied = e instanceof AccessError;
    this.audit.log(ctx, action, { outcome: denied ? 'denied' : 'error', domain: domain ?? null, detail: truncate(String((e as Error)?.message ?? e), 300) });
  }
}

// ---------------------------------------------------------------- utilitaires

function ph(a: readonly unknown[]): string {
  return a.map(() => '?').join(',');
}
function round(x: number): number {
  return Math.round(x * 10000) / 10000;
}
function clamp(x: number): number {
  if (!Number.isFinite(x)) return 0.8;
  return Math.min(1, Math.max(0, x));
}
function compatibleKey(r: MemoryRow | undefined, key: string | null): boolean {
  return !!r && (!r.key || !key || r.key === key);
}
export function normalizeKey(k: string | null | undefined): string | null {
  if (k == null) return null;
  const v = k.trim().toLowerCase().replace(/\s+/g, '.');
  if (!v) return null;
  if (!KEY_RE.test(v)) throw new ValidationError(`Clé invalide "${k}" (ex: dev.editor ; a-z, 0-9, . _ -)`);
  return v;
}
function normalizeSource(s: string | null | undefined): string | null {
  if (!s) return null;
  const v = s.trim().toLowerCase();
  return SOURCE_RE.test(v) ? v : null;
}
