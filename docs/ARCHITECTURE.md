# Cross-Brain — Architecture (Étape 1)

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
├── package.json
├── tsconfig.json
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── README.md
├── docs/
│   └── ARCHITECTURE.md
├── src/
│   ├── index.ts                  # CLI : `cross-brain stdio | serve | token <create|list|revoke> | reindex`
│   ├── config.ts                 # Lecture env + validation zod
│   ├── db/
│   │   ├── connection.ts         # Ouverture SQLite, PRAGMA (WAL, foreign_keys), chargement sqlite-vec
│   │   ├── migrate.ts            # Migrations versionnées + création de memories_vec selon la dimension
│   │   ├── migrations/
│   │   │   └── 001_init.sql
│   │   └── repos/
│   │       ├── memories.ts       # CRUD + historique
│   │       ├── tokens.ts
│   │       └── audit.ts
│   ├── embeddings/
│   │   ├── provider.ts           # interface EmbeddingProvider { model, dim, embed(texts, kind) }
│   │   ├── transformers.ts       # ONNX local (défaut)
│   │   └── ollama.ts             # optionnel
│   ├── engine/
│   │   ├── search.ts             # Hybride FTS5 + vec0, fusion RRF
│   │   ├── ranking.ts            # Récence, confiance, statut
│   │   ├── upsert.ts             # Déduplication / remplacement temporel
│   │   └── profile.ts            # Synthèse structurée (rules, preferences, projects…)
│   ├── mcp/
│   │   ├── server.ts             # Construit le McpServer pour un contexte (identité + scopes)
│   │   ├── tools.ts              # memory_search, memory_upsert, memory_delete, memory_get_profile
│   │   ├── resources.ts          # memory://core-profile, memory://domain/{name}
│   │   └── prompts.ts            # cross-brain-instructions
│   ├── auth/
│   │   ├── tokens.ts             # Génération (cb_…), hash, vérification
│   │   ├── context.ts            # AuthContext { tokenId, sourceAi, domains, perms }
│   │   └── middleware.ts         # Bearer obligatoire, comparaison en temps constant
│   ├── transport/
│   │   ├── stdio.ts
│   │   └── http.ts               # POST/GET/DELETE /mcp, /healthz, rate-limit, trust proxy
│   ├── admin/
│   │   ├── app.ts                # Express sur port dédié, auth admin
│   │   ├── routes/               # memories, history, tokens, audit, export, import
│   │   ├── views/                # fonctions html`` → fragments HTMX
│   │   └── public/               # htmx.min.js, style.css
│   ├── portability/
│   │   ├── export-json.ts        # Dump complet (souvenirs + historique + entités), sans embeddings
│   │   ├── export-markdown.ts    # Un fichier lisible par domaine/catégorie
│   │   └── import.ts             # JSON → ré-embedding, fusion via la même logique d'upsert
│   └── util/
│       ├── uuidv7.ts
│       ├── normalize.ts          # Normalisation texte + hash
│       ├── time.ts
│       └── logger.ts
└── tests/
    ├── engine.upsert.test.ts
    ├── engine.search.test.ts
    ├── auth.test.ts
    └── mcp.e2e.test.ts           # Client MCP in-memory ↔ serveur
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

## 4. Logique moteur (spécification pour l'étape 2)

### Recherche hybride `memory_search`
1. Embedding de la requête (préfixe `query:` pour e5) → KNN vec0 (k = 50, filtré domaines autorisés + `status='active'`).
2. FTS5 `MATCH` (requête échappée, termes en OR + préfixe) → top 50 par `bm25`.
3. **Fusion RRF** : `rrf = Σ 1/(60 + rang)` — robuste, sans calibrer bm25 vs cosinus.
4. **Pondération** : `score = rrf × (0.6 + 0.4·récence) × (0.5 + 0.5·confiance)`,
   `récence = 0.5^(âge_jours(last_confirmed_at) / demi-vie)`, demi-vie 180 j par défaut, **pas de décroissance** pour `rule`, `preference` et `pinned`.
5. Retour : `uid, content, domain, category, key, confidence, created_at, last_confirmed_at, source_ai, score`.

### Upsert avec remplacement temporel `memory_upsert`
Signature : `fact, domain, category, confidence, source_ai` + optionnels `key`, `replaces` (uid), `entities[]`.
Le tout dans **une transaction** :

1. **Doublon exact** (hash du texte normalisé, même domaine) → `last_confirmed_at = now`, `confirm_count++`, `confidence = max(…)`. Action `confirmed`.
2. **Remplacement explicite** : `replaces` fourni, ou même `(domain, key)` actif → l'ancien passe `superseded` (+ `superseded_by`), le nouveau est inséré `active`. Action `superseded`.
3. **Similarité sémantique** (KNN top 5, même domaine, actifs) :
   - cos ≥ **0.95** → traité comme doublon (étape 1).
   - **0.82 ≤ cos < 0.95** et même catégorie → **supersession automatique** (paramétrable `AUTO_SUPERSEDE=true`), l'ancien fait est renvoyé dans la réponse pour que l'IA puisse corriger.
   - sinon → insertion simple ; les voisins proches (≥ 0.75) sont renvoyés en `related` pour information.
4. Réponse explicite : `{ action: "created" | "confirmed" | "superseded", memory, replaced?, related[] }`.

Pourquoi ce design : détecter une *contradiction* sans LLM est peu fiable hors-ligne. On combine donc un chemin **déterministe** (`key` / `replaces`, que l'IA appelante est très bonne à fournir) et un chemin **heuristique** (similarité) réversible et transparent. Aucun appel cloud.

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
- Le serveur **refuse de démarrer** en HTTP sans aucun jeton actif ou sans `ADMIN_TOKEN`.
- `TRUST_PROXY` pour Caddy / Nginx / Cloudflare Tunnel (IP réelle dans l'audit, TLS terminé au proxy).
- Validation `Origin` (anti DNS-rebinding), limite de taille des requêtes, rate-limit simple en mémoire par jeton.
- Les scopes de domaine sont appliqués **dans le moteur** (requêtes SQL), pas seulement dans les outils : les resources et l'export respectent les mêmes règles.

## 6. Configuration (`.env`)

```
DATA_DIR=/data                       # cross-brain.db + cache des modèles
EMBEDDINGS_PROVIDER=transformers     # transformers | ollama
EMBEDDINGS_MODEL=Xenova/multilingual-e5-small
OLLAMA_URL=http://ollama:11434       # si provider=ollama
MCP_HTTP_PORT=8787
ADMIN_PORT=8788
ADMIN_BIND=127.0.0.1
ADMIN_TOKEN=                         # obligatoire si admin activé
TRUST_PROXY=false
AUTO_SUPERSEDE=true
DEDUP_THRESHOLD=0.95
SUPERSEDE_THRESHOLD=0.82
RECENCY_HALF_LIFE_DAYS=180
AUDIT_RETENTION_DAYS=90
```

## 7. Prochaine étape

**Étape 2** : `package.json`/`tsconfig`, connexion + migrations, fournisseur d'embeddings local, moteur (recherche hybride, upsert/dédup, profil), les 4 outils + resource + prompt, transport stdio, tests du moteur.
