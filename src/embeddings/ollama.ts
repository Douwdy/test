import { l2normalize, type EmbedKind, type EmbeddingProvider } from './provider.js';

/** Embeddings via une instance Ollama locale (API /api/embed). */
export class OllamaEmbeddings implements EmbeddingProvider {
  readonly id: string;
  dim = 0;
  constructor(
    private readonly url: string,
    private readonly model: string,
  ) {
    this.id = `ollama:${model}`;
  }

  async init(): Promise<void> {
    const [probe] = await this.embed(['init'], 'passage');
    this.dim = probe!.length;
  }

  async embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]> {
    const prefix = /nomic/i.test(this.model) ? (kind === 'query' ? 'search_query: ' : 'search_document: ') : '';
    const res = await fetch(new URL('/api/embed', this.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.model, input: texts.map((t) => prefix + t) }),
    });
    if (!res.ok) throw new Error(`Ollama /api/embed: HTTP ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { embeddings: number[][] };
    return body.embeddings.map((e) => l2normalize(Float32Array.from(e)));
  }
}
