export type EmbedKind = 'query' | 'passage';

export interface EmbeddingProvider {
  /** Identifiant stocké avec chaque souvenir (ex: "transformers:Xenova/multilingual-e5-small"). */
  readonly id: string;
  /** Dimension, connue après init(). */
  readonly dim: number;
  init(): Promise<void>;
  /** Retourne des vecteurs normalisés L2. */
  embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]>;
}

export function l2normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] = v[i]! / n;
  return v;
}
