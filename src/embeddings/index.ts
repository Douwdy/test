import type { Config } from '../config.js';
import { HashEmbeddings } from './hash.js';
import { OllamaEmbeddings } from './ollama.js';
import type { EmbeddingProvider } from './provider.js';
import { TransformersEmbeddings } from './transformers.js';

export function createEmbeddings(cfg: Config): EmbeddingProvider {
  switch (cfg.EMBEDDINGS_PROVIDER) {
    case 'hash':
      return new HashEmbeddings(Number(cfg.embeddingsModel.match(/\d+/)?.[0] ?? 384));
    case 'ollama':
      return new OllamaEmbeddings(cfg.OLLAMA_URL, cfg.embeddingsModel);
    default:
      return new TransformersEmbeddings(cfg.embeddingsModel, cfg.modelsDir, cfg.EMBEDDINGS_ALLOW_DOWNLOAD);
  }
}
export type { EmbeddingProvider } from './provider.js';
