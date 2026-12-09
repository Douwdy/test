import type { Category } from './types.js';

export const RRF_K = 60;

/** Reciprocal Rank Fusion : rang 0-based. */
export function rrf(rank: number): number {
  return 1 / (RRF_K + rank + 1);
}

const DAY = 86_400_000;

/** Facteur de récence ∈ ]0,1] : demi-vie exprimée en jours sur last_confirmed_at. */
export function recency(lastConfirmedAt: number, halfLifeDays: number, category: Category, pinned: boolean, now = Date.now()): number {
  if (pinned || category === 'rule' || category === 'preference' || halfLifeDays <= 0) return 1;
  const ageDays = Math.max(0, (now - lastConfirmedAt) / DAY);
  return Math.pow(0.5, ageDays / halfLifeDays);
}

export function finalScore(fused: number, rec: number, confidence: number): number {
  // Normalise la fusion (max théorique = 2 listes × 1/(K+1)) puis pondère.
  const base = fused / (2 / (RRF_K + 1));
  return base * (0.6 + 0.4 * rec) * (0.5 + 0.5 * confidence);
}

/** Construit une requête FTS5 sûre : termes en OR, préfixe sur les termes ≥ 3 lettres. */
export function ftsQuery(tokens: string[]): string | null {
  const uniq = [...new Set(tokens.filter((t) => t.length >= 2))].slice(0, 24);
  if (uniq.length === 0) return null;
  return uniq.map((t) => (t.length >= 3 ? `"${t}"*` : `"${t}"`)).join(' OR ');
}
