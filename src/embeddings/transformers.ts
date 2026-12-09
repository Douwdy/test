import { mkdirSync } from 'node:fs';
import { logger } from '../util/logger.js';
import { l2normalize, type EmbedKind, type EmbeddingProvider } from './provider.js';

type Extractor = (
  texts: string[],
  opts: { pooling: 'mean'; normalize: boolean },
) => Promise<{ tolist(): number[][] }>;

/** Embeddings ONNX 100 % locaux via Transformers.js (CPU). */
export class TransformersEmbeddings implements EmbeddingProvider {
  readonly id: string;
  dim = 0;
  private extractor: Extractor | null = null;
  private readonly e5: boolean;

  constructor(
    private readonly model: string,
    private readonly cacheDir: string,
    private readonly allowDownload: boolean,
  ) {
    this.id = `transformers:${model}`;
    this.e5 = /e5/i.test(model);
  }

  async init(): Promise<void> {
    if (this.extractor) return;
    mkdirSync(this.cacheDir, { recursive: true });
    const tf = await import('@huggingface/transformers');
    tf.env.cacheDir = this.cacheDir;
    tf.env.allowRemoteModels = this.allowDownload;
    tf.env.allowLocalModels = true;
    logger.info({ model: this.model, cacheDir: this.cacheDir }, 'chargement du modèle d’embeddings');
    const t0 = Date.now();
    try {
      this.extractor = (await tf.pipeline('feature-extraction', this.model, {
        dtype: 'q8',
      })) as unknown as Extractor;
    } catch (err) {
      throw new Error(
        `Impossible de charger le modèle "${this.model}" (${(err as Error).message}). ` +
          (this.allowDownload
            ? `Le premier démarrage télécharge le modèle depuis huggingface.co : vérifiez l'accès réseau, ou pré-chargez-le dans ${this.cacheDir}.`
            : `EMBEDDINGS_ALLOW_DOWNLOAD=false : placez le modèle dans ${this.cacheDir} (cross-brain download-model sur une machine connectée).`),
      );
    }
    const [probe] = await this.embed(['init'], 'passage');
    this.dim = probe!.length;
    logger.info({ dim: this.dim, ms: Date.now() - t0 }, 'modèle d’embeddings prêt');
  }

  async embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]> {
    if (!this.extractor) throw new Error('Modèle d’embeddings non initialisé');
    const input = this.e5 ? texts.map((t) => `${kind}: ${t}`) : texts;
    const out: Float32Array[] = [];
    for (let i = 0; i < input.length; i += 16) {
      const res = await this.extractor(input.slice(i, i + 16), { pooling: 'mean', normalize: true });
      for (const row of res.tolist()) out.push(l2normalize(Float32Array.from(row)));
    }
    return out;
  }
}
