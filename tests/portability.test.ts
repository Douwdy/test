import { describe, expect, it } from 'vitest';
import { exportJson, exportMarkdown, importJson, importMarkdown } from '../src/portability/portability.js';
import { local, testApp } from './helpers.js';

describe('export / import', () => {
  it('JSON aller-retour conserve ids, statuts et lignée', async () => {
    const a = await testApp();
    const x = await a.engine.upsert(local, { fact: 'DAW : Ableton', domain: 'music', category: 'preference', key: 'music.daw', entities: ['Ableton'] });
    const y = await a.engine.upsert(local, { fact: 'DAW : Bitwig', domain: 'music', category: 'preference', key: 'music.daw' });
    a.engine.addDomain('work', 'Travail');
    await a.engine.upsert(local, { fact: 'Réunion hebdo le lundi', domain: 'work', category: 'context' });
    const dump = JSON.parse(JSON.stringify(exportJson(a.engine, local)));

    const b = await testApp();
    const rep = await importJson(b.engine, local, dump);
    expect(rep).toMatchObject({ imported: 3, skipped: 0, errors: [] });
    const old = b.engine.get(local, x.memory!.id);
    expect(old.status).toBe('superseded');
    expect(old.superseded_by).toBe(y.memory!.id);
    expect(old.entities).toEqual(['Ableton']);
    expect(b.engine.get(local, y.memory!.id).key).toBe('music.daw');
    expect((await b.engine.search(local, { query: 'bitwig' }))[0]!.id).toBe(y.memory!.id);
    expect(b.engine.lineage(local, x.memory!.id).history.length).toBeGreaterThan(0);
    // ré-import idempotent
    expect((await importJson(b.engine, local, dump)).skipped).toBe(3);
  });

  it('Markdown aller-retour', async () => {
    const a = await testApp();
    await a.engine.upsert(local, { fact: 'Toujours répondre en français', domain: 'general', category: 'rule', confidence: 1 });
    await a.engine.upsert(local, { fact: 'Éditeur : Neovim', domain: 'dev', category: 'preference', key: 'dev.editor' });
    const md = exportMarkdown(a.engine, local);
    expect(md).toContain('### Règles');
    const b = await testApp();
    const rep = await importMarkdown(b.engine, local, md);
    expect(rep.imported).toBe(2);
    const p = b.engine.profile(local).markdown;
    expect(p).toContain('Toujours répondre en français');
    expect(p).toContain('[dev.editor]');
  });

  it('export restreint aux domaines du contexte', async () => {
    const a = await testApp();
    await a.engine.upsert(local, { fact: 'Info perso', domain: 'personal', category: 'fact' });
    await a.engine.upsert(local, { fact: 'Info dev', domain: 'dev', category: 'fact' });
    const dump = exportJson(a.engine, { ...local, domains: ['dev'] });
    expect(dump.memories.map((m) => m.content)).toEqual(['Info dev']);
  });
});
