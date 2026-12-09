import { fold } from '../util/text.js';
import { l2normalize, type EmbeddingProvider } from './provider.js';

/**
 * Embeddings lexicaux par "feature hashing" (mots + trigrammes de caractères).
 * Sans modèle, instantané, déterministe : utile pour les tests, les machines très
 * modestes ou un mode dégradé. Ne capture pas la synonymie.
 */
export class HashEmbeddings implements EmbeddingProvider {
  readonly id: string;
  constructor(readonly dim = 384) {
    this.id = `hash:${dim}`;
  }
  async init(): Promise<void> {}

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => this.one(t));
  }

  private one(text: string): Float32Array {
    const v = new Float32Array(this.dim);
    const toks = fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
    const add = (f: string, w: number) => {
      const h = fnv1a(f);
      v[h % this.dim]! += (h & 0x80000000 ? -1 : 1) * w;
    };
    for (const tok of toks) {
      add(`w:${tok}`, 1);
      const p = `^${tok}$`;
      for (let i = 0; i + 3 <= p.length; i++) add(`c:${p.slice(i, i + 3)}`, 0.4);
    }
    return l2normalize(v);
  }
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
