# Cross-Brain — Architecture

> Serveur MCP de mémoire partagée, persistante, local-first et agnostique au fournisseur d'IA.

## 1. Choix techniques (et pourquoi)

| Sujet | Choix | Justification |
|---|---|---|
| Langage | **TypeScript strict, Node.js 22 LTS** (ESM) | Le SDK MCP TypeScript est la référence (Streamable HTTP, sessions, resources/prompts). Un seul runtime pour le MCP, l'admin et les embeddings. |
| Protocole | `@modelcontextprotocol/sdk` (dernière 1.x stable) | `McpServer` + `StdioServerTransport` + `StreamableHTTPServerTransport` (SSE inclus pour le streaming). |
| Base | **SQLite** via `better-sqlite3` (WAL) | Synchrone, très rapide, transactions réelles : la dédup « lire voisins → superseder → insérer » est atomique. Un seul fichier = sauvegarde triviale. |
| Vecteurs | **`sqlite-vec`** (extension `vec0`) | Même fichier, même transaction que les métadonnées. LanceDB écarté : second stockage à synchroniser, aucune atomicité inter-stores, binaire plus lourd. À l'échelle d'une mémoire perso (≤ 100k faits), le KNN exact de vec0 suffit (< 10 ms). |
| Plein texte | **FTS5** (inclus dans SQLite) | `unicode61 remove_diacritics 2` : « prefere » trouve « préféré ». Index préfixe pour l'autocomplétion. |
| Embeddings | **`@huggingface/transformers`** (ONNX, CPU) + modèle **`Xenova/multilingual-e5-small`** (384 dim, quantifié q8, ~120 Mo) | 100 % hors-ligne, multilingue (FR/EN). Modèle téléchargé une seule fois dans le volume (ou pré-embarqué dans l'image). Fournisseur **Ollama** optionnel (`nomic-embed-text`, `bge-m3`) derrière la même interface. |
| HTTP | `express` 5 | Compatible directement avec `StreamableHTTPServerTransport` (req/res Node). Écosystème proxy (`trust proxy`). |
| Validation | `zod` | Requis par le SDK pour les schémas d'outils ; réutilisé pour la config et l'import. |
| Admin UI | **HTMX** + rendu serveur (template literals échappés, sans moteur) | Pas de build front, pas de bundle, design brut. `htmx.min.js` servi localement (aucun CDN). |
| Logs | `pino` | JSON structuré, sur **stderr** (stdout est réservé au protocole en mode stdio). |
| Tests | `vitest` | Rapide, ESM natif. |
| Build | `tsc` | Pas besoin de bundler pour un serveur. |

Image Docker : `node:22-bookworm-slim` (glibc — `onnxruntime-node` et `sqlite-vec` publient des binaires glibc ; Alpine/musl est source d'ennuis).

### Dépendances

```
dependencies:
  @modelcontextprotocol/sdk   # serveur MCP
  better-sqlite3              # SQLite (FTS5 inclus)
  sqlite-vec                  # recherche vectorielle
  @huggingface/transformers   # embeddings ONNX locaux
  express                     # HTTP (MCP + admin)
  zod                         # validation
  pino                        # logs
devDependencies:
  typescript @types/node @types/better-sqlite3 @types/express vitest tsx
```

Pas d'ORM, pas de framework front, pas d'ID lib (UUIDv7 maison, ~15 lignes), pas de bcrypt (les jetons sont aléatoires 256 bits → SHA-256 suffit et permet un lookup O(1)).

## 2. Arborescence

```
cross-brain/
├── package.json · tsconfig.json · vitest.config.ts
├── Dockerfile · docker-compose.yml · .env.example · .dockerignore
├── .github/workflows/ci.yml       # typecheck + tests + build
├── docs/ARCHITECTURE.md
├── scripts/copy-assets.mjs        # copie SQL + fichiers statiques dans dist/
├── src/
│   ├── index.ts                   # CLI : serve | stdio | token | export | import | reindex | download-model
│   ├── config.ts                  # Variables d'environnement validées (zod)
│   ├── app.ts                     # Assemblage DB + embeddings + moteur + jetons + audit
│   ├── db/
│   │   ├── connection.ts          # SQLite (WAL), sqlite-vec, migrations, table vec0
│   │   ├── migrations/001_init.sql
│   │   └── repos/audit.ts         # Journal d'audit
│   ├── embeddings/
│   │   ├── provider.ts            # Interface EmbeddingProvider
│   │   ├── transformers.ts        # ONNX local (défaut, multilingual-e5-small)
│   │   ├── ollama.ts              # Optionnel
│   │   ├── hash.ts                # Lexical sans modèle (tests / machines modestes)
│   │   └── index.ts
│   ├── engine/
│   │   ├── engine.ts              # Recherche hybride, upsert/dédup/remplacement, archivage, édition, lignée
│   │   ├── ranking.ts             # RRF, récence, requête FTS5 sûre
│   │   ├── profile.ts             # Synthèse Markdown déterministe
│   │   └── types.ts
│   ├── mcp/
│   │   ├── server.ts              # 4 outils, ressources memory://…, prompt cross-brain-instructions
│   │   └── instructions.ts        # Consignes d'usage pour les LLM
│   ├── auth/
│   │   ├── context.ts             # AuthContext (identité, domaines, droits)
│   │   └── tokens.ts              # Clés cb_… (hash SHA-256), vérification, révocation
│   ├── transport/
│   │   ├── stdio.ts
│   │   └── http.ts                # POST /mcp (Bearer, rate-limit, trust proxy), /healthz
│   ├── admin/
│   │   ├── app.ts                 # Routes, session, CSRF, CSP
│   │   ├── views.ts · html.ts     # Gabarits HTML échappés
│   │   └── public/                # style.css, admin.js (htmx servi depuis node_modules)
│   ├── portability/portability.ts # Export/Import JSON & Markdown
│   └── util/                      # logger (stderr), uuidv7, normalisation texte
└── tests/                         # moteur, jetons, export/import, HTTP + admin de bout en bout
```

## 3. Schéma de base de données

Fichier complet : [`src/db/migrations/001_init.sql`](../src/db/migrations/001_init.sql) (validé sur SQLite 3.54 + sqlite-vec 0.1.9).

```
domains ──< memories >── api_tokens
               │  ▲ superseded_by (auto-référence → chaîne de versions)
               ├──< memory_history        (created / confirmed / superseded / edited / archived / restored)
               ├──< memory_entities >── entities
               ├──< memory_links (src→dst)
               ├── memories_fts  (FTS5, external content, triggers)
               └── memories_vec  (vec0, rowid = memories.id)
audit_log, meta
```

Points clés :

- **`memories.id` entier** (exigé par FTS5 external content et vec0) + **`uid` UUIDv7** public, triable chronologiquement. Les IA ne voient que `uid`.
- **Trois dates** : `created_at`, `updated_at`, `last_confirmed_at` (rafraîchie à chaque doublon confirmé) — base du scoring temporel. `confirm_count` mesure la stabilité d'un fait.
- **`key` (slot optionnel)**, ex. `dev.editor`, `music.daw` : un **index unique partiel** garantit un seul souvenir *actif* par `(domain, key)`. C'est le mécanisme de remplacement **déterministe** (voir §4).
- **Contrainte d'intégrité** : `status = 'superseded'` ⇔ `superseded_by IS NOT NULL`.
- **`embedding_model`** par ligne + `meta.embedding_model/dim` : changer de modèle déclenche `cross-brain reindex` au lieu de mélanger des espaces vectoriels.
- **Table vectorielle** créée par le code (dimension issue du modèle) :

  ```sql
  CREATE VIRTUAL TABLE memories_vec USING vec0(
    memory_id  INTEGER PRIMARY KEY,
    embedding  float[384] distance_metric=cosine,
    domain     TEXT,   -- colonne de métadonnées : filtrée DANS le KNN
    status     TEXT
  );
  ```
  Filtrer `domain`/`status` à l'intérieur du KNN évite qu'un domaine interdit « consomme » les k résultats.
- **Jetons** : seul `sha256(token)` est stocké ; `source_ai` est **lié au jeton** (en HTTP, le paramètre `source_ai` de l'outil est ignoré → pas d'usurpation). `allowed_domains` + `can_read / can_write / can_delete`.
- **Audit** : qui (jeton, IA), quoi (action, uids), où (transport), résultat (`ok/denied/error`). Requêtes tronquées à 200 caractères ; purge selon `AUDIT_RETENTION_DAYS`.

## 4. Logique moteur

### Recherche hybride `memory_search`
1. Embedding de la requête (préfixe `query:` pour e5) → KNN vec0 (k = 50, filtré domaines autorisés + `status='active'`).
2. FTS5 `MATCH` (requête échappée, termes en OR + préfixe) → top 50 par `bm25`.
3. **Fusion RRF** : `rrf = Σ 1/(60 + rang)` — robuste, sans calibrer bm25 vs cosinus.
4. **Pondération** : `score = rrf × (0.6 + 0.4·récence) × (0.5 + 0.5·confiance)`,
   `récence = 0.5^(âge_jours(last_confirmed_at) / demi-vie)`, demi-vie 180 j par défaut, **pas de décroissance** pour `rule`, `preference` et `pinned`.
5. Retour : `uid, content, domain, category, key, confidence, created_at, last_confirmed_at, source_ai, score`.

### Upsert avec remplacement temporel `memory_upsert`
Signature : `fact, domain, category, confidence, source_ai` + optionnels `key`, `replaces` (uid), `force_new`, `entities[]`, `pinned`.
Le tout dans **une transaction** :

1. **Doublon exact** (hash du texte normalisé, même domaine) → `last_confirmed_at = now`, `confirm_count++`, `confidence = max(…)`. Action `confirmed`.
2. **Remplacement explicite** : `replaces` fourni, ou même `(domain, key)` actif → l'ancien passe `superseded` (+ `superseded_by`, la clé est transférée), le nouveau est inséré `active`. Action `superseded`.
3. **Similarité sémantique** (KNN top 8, même domaine, actifs) :
   - cos ≥ `DEDUP_THRESHOLD` (0.95), même catégorie → traité comme doublon (étape 1).
   - cos ≥ `CONFLICT_THRESHOLD` (0.85), même catégorie → selon `SUPERSEDE_MODE` :
     - `confirm` (**défaut**) : rien n'est écrit, réponse `needs_confirmation` avec les candidats ; l'IA rappelle avec `replaces=<id>` (mise à jour/contradiction) ou `force_new=true` (fait distinct). C'est l'IA connectée, qui a le contexte de la conversation, qui tranche : aucun écrasement silencieux.
     - `auto` : le plus proche est remplacé automatiquement et renvoyé dans `replaced`.
     - `off` : insertion simple.
   - sinon → insertion ; les voisins ≥ `RELATED_THRESHOLD` sont renvoyés en `related`.
4. Réponse explicite : `{ action: "created" | "confirmed" | "superseded" | "needs_confirmation", memory, replaced?, candidates?, related? }`.

### Suppression `memory_delete`
`id_or_query` : un uid → archivage (`status='archived'`), suppression physique seulement avec `hard=true` et la permission `can_delete`. Une requête texte → renvoie les candidats sans rien supprimer (évite les suppressions de masse par une IA).

### Profil `memory_get_profile` / `memory://core-profile`
Faits actifs `rule`, `preference`, `project`, `decision` (+ `pinned`), groupés par domaine puis catégorie, triés par confiance et récence, plafonnés (~2 000 tokens). Rendu Markdown compact, déterministe (pas de LLM ; synthèse externe = option désactivée par défaut).

## 5. Transports, ports et sécurité

| Service | Port | Exposition par défaut | Auth |
|---|---|---|---|
| MCP stdio | — | processus local | identité via `CROSS_BRAIN_SOURCE_AI`, tous domaines (ou `CROSS_BRAIN_DOMAINS`) |
| MCP HTTP (`/mcp`) | 8787 | `0.0.0.0` dans le conteneur | `Authorization: Bearer cb_…` obligatoire, sinon 401 |
| Admin UI | 8788 | **`127.0.0.1`** | `ADMIN_TOKEN` (cookie de session `HttpOnly; SameSite=Strict`) + jeton CSRF |

- `/healthz` : renvoie seulement `ok` (désactivable).
- Sans jeton actif, toutes les requêtes MCP reçoivent 401 (avertissement au démarrage). Sans `ADMIN_TOKEN` (≥ 16 caractères), l'administration n'est pas démarrée.
- Transport HTTP **sans état** (un serveur MCP par requête, réponses JSON) : compatible avec tout reverse proxy, pas d'affinité de session.
- `TRUST_PROXY` pour Caddy / Nginx / Cloudflare Tunnel (IP réelle dans l'audit, TLS terminé au proxy).
- Filtre `Origin` optionnel (`ALLOWED_ORIGINS`), limite de taille des requêtes (1 Mo), rate-limit en mémoire par jeton (`RATE_LIMIT_PER_MIN`). Admin : CSP stricte (aucun script inline), cookie `HttpOnly; SameSite=Strict`, jeton CSRF, blocage après 10 échecs de connexion.
- Les scopes de domaine sont appliqués **dans le moteur** (requêtes SQL), pas seulement dans les outils : les resources et l'export respectent les mêmes règles.

## 6. Configuration

Voir [`.env.example`](../.env.example) (toutes les variables, commentées).
