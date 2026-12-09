import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AccessError, type AuthContext } from '../auth/context.js';
import type { MemoryEngine } from '../engine/engine.js';
import { CATEGORIES, NotFoundError, ValidationError } from '../engine/types.js';
import { logger } from '../util/logger.js';
import { SERVER_INSTRUCTIONS } from './instructions.js';

export const SERVER_NAME = 'cross-brain';
export const SERVER_VERSION = '1.0.0';

/** Construit un serveur MCP lié à une identité (jeton ou stdio). */
export function createMcpServer(engine: MemoryEngine, ctx: AuthContext): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION, title: 'Cross-Brain — mémoire partagée' },
    { instructions: SERVER_INSTRUCTIONS, capabilities: { logging: {} } },
  );
  const domainList = () => engine.readableDomains(ctx).join(', ');

  server.registerTool(
    'memory_search',
    {
      title: 'Rechercher dans la mémoire',
      description:
        'Recherche hybride (sens + mots-clés) dans la mémoire long terme de l’utilisateur. Retourne les faits actifs les plus pertinents, ' +
        'avec date de dernière confirmation et niveau de confiance. À utiliser avant de répondre à toute question qui dépend des préférences, ' +
        'outils, projets ou décisions de l’utilisateur.',
      inputSchema: {
        query: z.string().min(1).max(1000).describe('Question ou mots-clés en langage naturel'),
        domain: z.string().optional().describe('Restreindre à un domaine (general, dev, music, admin, personal…)'),
        category: z.enum(CATEGORIES).optional().describe('Restreindre à une catégorie'),
        limit: z.number().int().min(1).max(50).optional().describe('Nombre max de résultats (défaut 10)'),
        include_inactive: z.boolean().optional().describe('Inclure les souvenirs remplacés/archivés (historique)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (a) =>
      run(async () => {
        const results = await engine.search(ctx, {
          query: a.query,
          domain: a.domain,
          category: a.category,
          limit: a.limit,
          includeInactive: a.include_inactive,
        });
        return {
          count: results.length,
          results: results.map((r) => ({
            id: r.id,
            fact: r.content,
            domain: r.domain,
            category: r.category,
            key: r.key ?? undefined,
            confidence: r.confidence,
            status: r.status === 'active' ? undefined : r.status,
            last_confirmed: r.last_confirmed_at.slice(0, 10),
            created: r.created_at.slice(0, 10),
            source_ai: r.source_ai,
            entities: r.entities.length ? r.entities : undefined,
            score: r.score,
          })),
        };
      }),
  );

  server.registerTool(
    'memory_upsert',
    {
      title: 'Enregistrer / mettre à jour un souvenir',
      description:
        'Ajoute un fait durable ou met à jour un fait existant. Doublon → simple confirmation. Même `key` ou `replaces` → l’ancien fait passe ' +
        'en "superseded" et le nouveau devient actif. Fait très proche mais différent → réponse "needs_confirmation" (rappeler avec replaces ou force_new). ' +
        'Ne sauvegarder que des faits durables (préférences, règles, décisions, projets), jamais le bruit conversationnel ni des secrets.',
      inputSchema: {
        fact: z.string().min(3).max(4000).describe('Une phrase autonome à la 3e personne. Ex : "L’utilisateur utilise Neovim comme éditeur."'),
        domain: z.string().describe('Domaine : general, dev, music, admin, personal (ou autre domaine existant)'),
        category: z.enum(CATEGORIES).describe('rule | preference | fact | decision | project | context'),
        confidence: z.number().min(0).max(1).default(0.8).describe('1.0 = dit explicitement par l’utilisateur ; 0.6-0.8 = déduit'),
        source_ai: z.string().optional().describe('Nom de l’IA qui écrit (claude, chatgpt, gemini, local…). Imposé par le jeton en HTTP.'),
        key: z.string().max(64).optional().describe('Clé stable pour un attribut à valeur unique (ex: dev.editor). Un seul fait actif par clé.'),
        replaces: z.string().optional().describe('Id d’un souvenir que ce fait remplace (mise à jour / contradiction)'),
        force_new: z.boolean().optional().describe('Forcer l’insertion même si un souvenir proche existe'),
        entities: z.array(z.string().max(100)).max(20).optional().describe('Entités mentionnées (projets, outils, personnes)'),
        pinned: z.boolean().optional().describe('Toujours inclure dans le profil, sans décroissance temporelle'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (a) =>
      run(async () => {
        const r = await engine.upsert(ctx, a);
        return {
          action: r.action,
          message: r.message,
          memory: r.memory && brief(r.memory),
          replaced: r.replaced?.map(brief),
          candidates: r.candidates?.map((c) => ({ ...brief(c), similarity: c.similarity })),
          related: r.related?.map((c) => ({ ...brief(c), similarity: c.similarity })),
        };
      }),
  );

  server.registerTool(
    'memory_delete',
    {
      title: 'Archiver / supprimer un souvenir',
      description:
        'Avec un id : archive le souvenir (récupérable), ou le supprime définitivement si hard=true (permission spéciale requise). ' +
        'Avec un texte : ne supprime rien, retourne les souvenirs candidats pour choisir l’id exact.',
      inputSchema: {
        id_or_query: z.string().min(1).max(1000).describe('Id du souvenir, ou description pour retrouver les candidats'),
        hard: z.boolean().optional().describe('Suppression définitive (défaut : archivage)'),
        reason: z.string().max(300).optional().describe('Raison (journalisée)'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (a) =>
      run(async () => {
        const r = await engine.remove(ctx, a);
        return {
          action: r.action,
          message: r.message,
          memory: r.memory && brief(r.memory),
          candidates: r.candidates?.map(brief),
        };
      }),
  );

  server.registerTool(
    'memory_get_profile',
    {
      title: 'Profil de l’utilisateur',
      description:
        'Synthèse structurée (Markdown) des règles permanentes, préférences, projets en cours et décisions de l’utilisateur. ' +
        'À appeler en début de conversation pour adapter les réponses.',
      inputSchema: { domain: z.string().optional().describe('Limiter à un domaine') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (a) => {
      try {
        return { content: [{ type: 'text', text: engine.profile(ctx, a.domain).markdown }] };
      } catch (e) {
        return toolError(e);
      }
    },
  );

  server.registerResource(
    'core-profile',
    'memory://core-profile',
    {
      title: 'Profil de base Cross-Brain',
      description: 'Règles, préférences, projets et décisions actifs de l’utilisateur — à injecter en début de session.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: engine.profile(ctx).markdown }] }),
  );

  server.registerResource(
    'domain-profile',
    new ResourceTemplate('memory://profile/{domain}', {
      list: async () => ({
        resources: engine.readableDomains(ctx).map((d) => ({
          uri: `memory://profile/${d}`,
          name: `profile-${d}`,
          title: `Profil — ${d}`,
          mimeType: 'text/markdown',
        })),
      }),
    }),
    { title: 'Profil par domaine', description: 'Profil restreint à un domaine', mimeType: 'text/markdown' },
    async (uri, { domain }) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: engine.profile(ctx, String(domain)).markdown }],
    }),
  );

  server.registerPrompt(
    'cross-brain-instructions',
    {
      title: 'Instructions Cross-Brain',
      description: 'Explique au modèle quand et comment lire/enrichir la mémoire partagée, et injecte le profil actuel.',
      argsSchema: { include_profile: z.enum(['yes', 'no']).optional().describe('Inclure le profil actuel (défaut : yes)') },
    },
    async (a) => {
      let text = `${SERVER_INSTRUCTIONS}\n\nDomaines accessibles : ${domainList()}.`;
      if (a.include_profile !== 'no') {
        try {
          text += `\n\n---\n\n${engine.profile(ctx).markdown}`;
        } catch {
          /* lecture non autorisée : instructions seules */
        }
      }
      return { messages: [{ role: 'user', content: { type: 'text', text } }] };
    },
  );

  return server;
}

function brief(m: { id: string; content: string; domain: string; category: string; key: string | null; confidence: number; status: string; last_confirmed_at: string }) {
  return {
    id: m.id,
    fact: m.content,
    domain: m.domain,
    category: m.category,
    key: m.key ?? undefined,
    confidence: m.confidence,
    status: m.status,
    last_confirmed: m.last_confirmed_at.slice(0, 10),
  };
}

async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const data = await fn();
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] };
  } catch (e) {
    return toolError(e);
  }
}

function toolError(e: unknown): CallToolResult {
  const known = e instanceof AccessError || e instanceof NotFoundError || e instanceof ValidationError;
  if (!known) logger.error({ err: e }, 'erreur outil MCP');
  const msg = known ? (e as Error).message : 'Erreur interne du serveur Cross-Brain';
  return { isError: true, content: [{ type: 'text', text: msg }] };
}
