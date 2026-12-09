export type Transport = 'stdio' | 'http' | 'admin';

/** Identité et droits de l'appelant, appliqués par le moteur. */
export interface AuthContext {
  tokenId: number | null;
  tokenName: string;
  sourceAi: string;
  /** '*' = tous les domaines. */
  domains: '*' | string[];
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
  transport: Transport;
}

export class AccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccessError';
  }
}

export function adminContext(): AuthContext {
  return {
    tokenId: null,
    tokenName: 'admin',
    sourceAi: 'admin',
    domains: '*',
    canRead: true,
    canWrite: true,
    canDelete: true,
    transport: 'admin',
  };
}

export function stdioContext(sourceAi: string, domains: string): AuthContext {
  const list = domains
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);
  return {
    tokenId: null,
    tokenName: 'stdio',
    sourceAi,
    domains: list.length === 0 || list.includes('*') ? '*' : list,
    canRead: true,
    canWrite: true,
    canDelete: true,
    transport: 'stdio',
  };
}
