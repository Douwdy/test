import { createHash } from 'node:crypto';

/** Normalisation utilisée pour la détection de doublons exacts. */
export function normalizeFact(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[\s.!;]+$/u, '')
    .trim();
}

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function factHash(s: string): string {
  return sha256(normalizeFact(s));
}

/** Supprime les accents et met en minuscules (tokenisation lexicale). */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

export function words(s: string): string[] {
  return fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

export function iso(ms: number | null | undefined): string | null {
  return ms == null ? null : new Date(ms).toISOString();
}
