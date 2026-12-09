import { describe, expect, it } from 'vitest';
import { AccessError } from '../src/auth/context.js';
import { local, testApp } from './helpers.js';

describe('memory_upsert', () => {
  it('crée puis confirme un doublon exact', async () => {
    const { engine } = await testApp();
    const a = await engine.upsert(local, { fact: "L'utilisateur utilise Neovim.", domain: 'dev', category: 'preference', confidence: 0.9 });
    expect(a.action).toBe('created');
    const b = await engine.upsert(local, { fact: "l'utilisateur utilise   neovim", domain: 'dev', category: 'preference', confidence: 1 });
    expect(b.action).toBe('confirmed');
    expect(b.memory!.id).toBe(a.memory!.id);
    expect(b.memory!.confirm_count).toBe(2);
    expect(b.memory!.confidence).toBe(1);
  });

  it('remplace via une clé stable (superseded + superseded_by)', async () => {
    const { engine } = await testApp();
    const a = await engine.upsert(local, { fact: 'Éditeur principal : VS Code', domain: 'dev', category: 'preference', key: 'dev.editor' });
    const b = await engine.upsert(local, { fact: 'Éditeur principal : Zed', domain: 'dev', category: 'preference', key: 'dev.editor' });
    expect(b.action).toBe('superseded');
    expect(b.replaced![0]!.id).toBe(a.memory!.id);
    const old = engine.get(local, a.memory!.id);
    expect(old.status).toBe('superseded');
    expect(old.superseded_by).toBe(b.memory!.id);
    expect(b.memory!.key).toBe('dev.editor');
    const lin = engine.lineage(local, b.memory!.id);
    expect(lin.predecessors.map((p) => p.id)).toEqual([a.memory!.id]);
    // la recherche ne renvoie que l'actif
    const res = await engine.search(local, { query: 'éditeur principal' });
    expect(res.map((r) => r.id)).toEqual([b.memory!.id]);
  });

  it('remplace via replaces', async () => {
    const { engine } = await testApp();
    const a = await engine.upsert(local, { fact: 'Le projet X est en pause', domain: 'dev', category: 'project' });
    const b = await engine.upsert(local, { fact: 'Le projet X a repris en décembre', domain: 'dev', category: 'project', replaces: a.memory!.id });
    expect(b.action).toBe('superseded');
    expect(engine.get(local, a.memory!.id).status).toBe('superseded');
  });

  it('demande confirmation pour un fait très proche (mode confirm)', async () => {
    const { engine } = await testApp({ CONFLICT_THRESHOLD: '0.6' });
    await engine.upsert(local, { fact: "L'utilisateur produit sa musique avec Ableton Live 11", domain: 'music', category: 'preference' });
    const r = await engine.upsert(local, { fact: "L'utilisateur produit sa musique avec Ableton Live 12", domain: 'music', category: 'preference' });
    expect(r.action).toBe('needs_confirmation');
    expect(r.candidates!.length).toBe(1);
    expect(engine.stats().active).toBe(1);
    const forced = await engine.upsert(local, { fact: "L'utilisateur produit sa musique avec Ableton Live 12", domain: 'music', category: 'preference', replaces: r.candidates![0]!.id });
    expect(forced.action).toBe('superseded');
  });

  it('remplace automatiquement en mode auto', async () => {
    const { engine } = await testApp({ CONFLICT_THRESHOLD: '0.6', SUPERSEDE_MODE: 'auto' });
    await engine.upsert(local, { fact: "L'utilisateur produit sa musique avec Ableton Live 11", domain: 'music', category: 'preference' });
    const r = await engine.upsert(local, { fact: "L'utilisateur produit sa musique avec Ableton Live 12", domain: 'music', category: 'preference' });
    expect(r.action).toBe('superseded');
  });

  it('refuse un domaine non autorisé et journalise le refus', async () => {
    const { engine, audit } = await testApp();
    const ctx = { ...local, domains: ['dev'] };
    await expect(engine.upsert(ctx, { fact: 'secret perso', domain: 'personal', category: 'fact' })).rejects.toBeInstanceOf(AccessError);
    expect(audit.list({ action: 'upsert' })[0]!.outcome).toBe('denied');
  });
});

describe('memory_search', () => {
  it('cloisonne par domaine et combine mots-clés + vecteurs', async () => {
    const { engine } = await testApp();
    await engine.upsert(local, { fact: 'Stack backend : TypeScript et PostgreSQL', domain: 'dev', category: 'fact' });
    await engine.upsert(local, { fact: 'Rendez-vous médecin le 12 janvier', domain: 'personal', category: 'context' });
    const all = await engine.search(local, { query: 'postgresql typescript' });
    expect(all[0]!.content).toContain('PostgreSQL');
    const pro = { ...local, domains: ['dev', 'general'] };
    const r = await engine.search(pro, { query: 'médecin rendez-vous' });
    expect(r.every((x) => x.domain !== 'personal')).toBe(true);
    await expect(engine.search(pro, { query: 'x', domain: 'personal' })).rejects.toBeInstanceOf(AccessError);
  });

  it('ignore les accents (FTS5 remove_diacritics)', async () => {
    const { engine } = await testApp();
    await engine.upsert(local, { fact: "L'utilisateur préfère des réponses concises", domain: 'general', category: 'rule' });
    const r = await engine.search(local, { query: 'prefere reponses' });
    expect(r).toHaveLength(1);
  });

  it('favorise les faits récemment confirmés', async () => {
    const { engine, db } = await testApp();
    const a = await engine.upsert(local, { fact: 'Projet Alpha : refonte du site', domain: 'dev', category: 'project', confidence: 0.8 });
    const b = await engine.upsert(local, { fact: 'Projet Alpha : migration du serveur', domain: 'dev', category: 'project', confidence: 0.8, force_new: true });
    db.prepare('UPDATE memories SET last_confirmed_at = ? WHERE uid = ?').run(Date.now() - 400 * 86_400_000, a.memory!.id);
    const r = await engine.search(local, { query: 'projet alpha' });
    expect(r[0]!.id).toBe(b.memory!.id);
  });
});

describe('memory_delete', () => {
  it('archive par id, liste des candidats par texte, supprime avec hard', async () => {
    const { engine } = await testApp();
    const a = await engine.upsert(local, { fact: 'Utilise Windows 10', domain: 'general', category: 'fact' });
    const c = await engine.remove(local, { id_or_query: 'windows' });
    expect(c.action).toBe('candidates');
    expect(engine.get(local, a.memory!.id).status).toBe('active');
    expect((await engine.remove(local, { id_or_query: a.memory!.id })).action).toBe('archived');
    expect(await engine.search(local, { query: 'windows' })).toHaveLength(0);
    engine.restore(local, a.memory!.id);
    expect(await engine.search(local, { query: 'windows' })).toHaveLength(1);
    await expect(engine.remove({ ...local, canDelete: false }, { id_or_query: a.memory!.id, hard: true })).rejects.toBeInstanceOf(AccessError);
    expect((await engine.remove(local, { id_or_query: a.memory!.id, hard: true })).action).toBe('deleted');
    expect(engine.stats().active).toBe(0);
  });

  it('supprimer le remplaçant ne casse pas la chaîne', async () => {
    const { engine } = await testApp();
    const a = await engine.upsert(local, { fact: 'DAW : FL Studio', domain: 'music', category: 'preference', key: 'music.daw' });
    const b = await engine.upsert(local, { fact: 'DAW : Bitwig', domain: 'music', category: 'preference', key: 'music.daw' });
    engine.hardDelete(local, b.memory!.id);
    const old = engine.get(local, a.memory!.id);
    expect(old.status).toBe('superseded');
    expect(old.superseded_by).toBeNull();
  });
});

describe('profil', () => {
  it('regroupe règles et préférences par domaine', async () => {
    const { engine } = await testApp();
    await engine.upsert(local, { fact: 'Toujours répondre en français', domain: 'general', category: 'rule', confidence: 1 });
    await engine.upsert(local, { fact: 'Préfère Docker Compose', domain: 'dev', category: 'preference' });
    await engine.upsert(local, { fact: 'A mangé des pâtes hier', domain: 'personal', category: 'fact' });
    const p = engine.profile(local);
    expect(p.count).toBe(2);
    expect(p.markdown).toMatch(/## general[\s\S]*### Règles[\s\S]*Toujours répondre en français/);
    expect(p.markdown).not.toContain('pâtes');
  });

  it('édition admin : ré-embedding et historique', async () => {
    const { engine } = await testApp();
    const a = await engine.upsert(local, { fact: 'Langage favori : Go', domain: 'dev', category: 'preference' });
    await engine.edit(local, a.memory!.id, { content: 'Langage favori : Rust' });
    expect((await engine.search(local, { query: 'rust' }))[0]!.id).toBe(a.memory!.id);
    const h = engine.lineage(local, a.memory!.id).history;
    expect(h.map((x) => x.action)).toEqual(['created', 'edited']);
    expect(h[1]!.prev_content).toBe('Langage favori : Go');
  });
});
