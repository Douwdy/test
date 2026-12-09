export const CATEGORIES = ['rule', 'preference', 'fact', 'decision', 'project', 'context'] as const;
export type Category = (typeof CATEGORIES)[number];

export const STATUSES = ['active', 'superseded', 'archived'] as const;
export type Status = (typeof STATUSES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  rule: 'Règles',
  preference: 'Préférences',
  fact: 'Faits',
  decision: 'Décisions',
  project: 'Projets',
  context: 'Contexte',
};

export interface MemoryRow {
  id: number;
  uid: string;
  content: string;
  content_hash: string;
  domain: string;
  category: Category;
  key: string | null;
  confidence: number;
  status: Status;
  pinned: number;
  source_ai: string;
  token_id: number | null;
  superseded_by: number | null;
  superseded_by_uid: string | null;
  confirm_count: number;
  created_at: number;
  updated_at: number;
  last_confirmed_at: number;
  archived_at: number | null;
  embedding_model: string;
  metadata: string;
}

/** Représentation publique (exposée aux IA, à l'admin et à l'export). */
export interface MemoryDTO {
  id: string;
  content: string;
  domain: string;
  category: Category;
  key: string | null;
  confidence: number;
  status: Status;
  pinned: boolean;
  source_ai: string;
  created_at: string;
  updated_at: string;
  last_confirmed_at: string;
  confirm_count: number;
  superseded_by: string | null;
  entities: string[];
}

export interface ScoredMemory extends MemoryDTO {
  score: number;
  similarity: number | null;
}

export interface UpsertInput {
  fact: string;
  domain: string;
  category: Category;
  confidence?: number;
  source_ai?: string;
  key?: string | null;
  replaces?: string | null;
  force_new?: boolean;
  pinned?: boolean;
  entities?: string[];
  metadata?: Record<string, unknown>;
}

export type UpsertAction = 'created' | 'confirmed' | 'superseded' | 'needs_confirmation';

export interface UpsertResult {
  action: UpsertAction;
  message: string;
  memory?: MemoryDTO;
  replaced?: MemoryDTO[];
  candidates?: (MemoryDTO & { similarity: number })[];
  related?: (MemoryDTO & { similarity: number })[];
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}
