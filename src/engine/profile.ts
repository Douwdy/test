import { CATEGORY_LABELS, type Category, type MemoryRow } from './types.js';

const ORDER: Category[] = ['rule', 'preference', 'project', 'decision', 'fact', 'context'];

/** Synthèse Markdown déterministe (sans LLM) des faits durables, bornée en taille. */
export function renderProfile(
  rows: MemoryRow[],
  maxChars: number,
  domains: { name: string; description: string }[],
): { markdown: string; count: number } {
  const header = `# Profil Cross-Brain\n\n_Synthèse des règles, préférences, projets et décisions actifs — générée le ${new Date().toISOString().slice(0, 10)}._\n`;
  if (rows.length === 0) return { markdown: `${header}\n_Aucun fait durable enregistré pour l’instant._\n`, count: 0 };

  const byDomain = new Map<string, Map<Category, MemoryRow[]>>();
  for (const r of rows) {
    const d = byDomain.get(r.domain) ?? new Map<Category, MemoryRow[]>();
    d.set(r.category, [...(d.get(r.category) ?? []), r]);
    byDomain.set(r.domain, d);
  }
  const desc = new Map(domains.map((d) => [d.name, d.description]));
  let out = header;
  let count = 0;
  let truncated = false;
  const domainOrder = [...byDomain.keys()].sort((a, b) => (a === 'general' ? -1 : b === 'general' ? 1 : a.localeCompare(b)));
  outer: for (const domain of domainOrder) {
    const cats = byDomain.get(domain)!;
    let block = `\n## ${domain}${desc.get(domain) ? ` — ${desc.get(domain)}` : ''}\n`;
    for (const cat of ORDER) {
      const items = cats.get(cat);
      if (!items?.length) continue;
      block += `\n### ${CATEGORY_LABELS[cat]}\n`;
      for (const r of items) {
        const line = `- ${r.content.replace(/\s*\n\s*/g, ' ')}${r.key ? ` \`[${r.key}]\`` : ''} _(confiance ${r.confidence.toFixed(1)}, ${new Date(r.last_confirmed_at).toISOString().slice(0, 10)}, id ${r.uid})_\n`;
        if (out.length + block.length + line.length > maxChars) {
          truncated = true;
          out += block;
          break outer;
        }
        block += line;
        count++;
      }
    }
    out += block;
  }
  if (truncated) out += '\n_(profil tronqué — utilise memory_search pour le reste)_\n';
  return { markdown: out, count };
}
