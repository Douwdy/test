-- Cross-Brain — schéma initial
-- Exécuté par src/db/migrate.ts dans une transaction.
-- La table vectorielle (memories_vec) est créée séparément par le code,
-- car sa dimension dépend du modèle d'embeddings configuré (voir meta).

-- ---------------------------------------------------------------------------
-- Métadonnées du schéma et du moteur (version, modèle d'embeddings, dimension)
-- ---------------------------------------------------------------------------
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- ---------------------------------------------------------------------------
-- Domaines (cloisonnement). Extensible depuis l'admin.
-- ---------------------------------------------------------------------------
CREATE TABLE domains (
  name        TEXT PRIMARY KEY CHECK (name GLOB '[a-z]*' AND length(name) <= 32),
  description TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
) STRICT;

INSERT INTO domains (name, description) VALUES
  ('general',  'Contexte général'),
  ('dev',      'Développement, stack technique, architecture'),
  ('music',    'Musique, production, écriture'),
  ('admin',    'Administratif, finances, démarches'),
  ('personal', 'Vie personnelle (sensible)');

-- ---------------------------------------------------------------------------
-- Souvenirs
--   id    : rowid entier (requis par FTS5 external content et vec0)
--   uid   : identifiant public stable (UUIDv7, triable par date)
--   key   : "slot" optionnel fourni par l'IA (ex: "dev.editor") — un seul
--           souvenir actif par (domain, key) ; sert au remplacement déterministe.
--   Dates : millisecondes epoch UTC.
-- ---------------------------------------------------------------------------
CREATE TABLE memories (
  id                INTEGER PRIMARY KEY,
  uid               TEXT    NOT NULL UNIQUE,
  content           TEXT    NOT NULL CHECK (length(content) BETWEEN 1 AND 4000),
  content_hash      TEXT    NOT NULL,             -- sha256 du contenu normalisé
  domain            TEXT    NOT NULL REFERENCES domains(name) ON UPDATE CASCADE,
  category          TEXT    NOT NULL CHECK (category IN
                      ('rule','preference','fact','decision','project','context')),
  key               TEXT    CHECK (key IS NULL OR key GLOB '[a-z0-9]*'),
  confidence        REAL    NOT NULL DEFAULT 0.8 CHECK (confidence BETWEEN 0 AND 1),
  status            TEXT    NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','superseded','archived')),
  pinned            INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)), -- exclu de la décroissance temporelle
  source_ai         TEXT    NOT NULL,             -- claude | chatgpt | gemini | local | admin | ...
  token_id          INTEGER REFERENCES api_tokens(id) ON DELETE SET NULL,
  superseded_by     INTEGER REFERENCES memories(id) ON DELETE SET NULL,
  confirm_count     INTEGER NOT NULL DEFAULT 1,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  last_confirmed_at INTEGER NOT NULL,
  archived_at       INTEGER,
  embedding_model   TEXT    NOT NULL,             -- permet de détecter un ré-indexage nécessaire
  metadata          TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(metadata)),
  -- superseded_by peut redevenir NULL si le remplaçant est supprimé définitivement
  CHECK (superseded_by IS NULL OR status = 'superseded')
) STRICT;

CREATE INDEX idx_mem_domain_status   ON memories(domain, status, last_confirmed_at DESC);
CREATE INDEX idx_mem_hash            ON memories(content_hash, domain) WHERE status = 'active';
CREATE INDEX idx_mem_superseded_by   ON memories(superseded_by);
CREATE UNIQUE INDEX uq_mem_active_key ON memories(domain, key)
  WHERE key IS NOT NULL AND status = 'active';

-- ---------------------------------------------------------------------------
-- Recherche plein texte (FTS5, external content synchronisé par triggers)
-- unicode61 + remove_diacritics : "prefere" trouve "préféré".
-- ---------------------------------------------------------------------------
CREATE VIRTUAL TABLE memories_fts USING fts5(
  content,
  key,
  content = 'memories',
  content_rowid = 'id',
  tokenize = "unicode61 remove_diacritics 2",
  prefix = '2 3'
);

CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, content, key) VALUES (new.id, new.content, new.key);
END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content, key)
    VALUES ('delete', old.id, old.content, old.key);
END;
CREATE TRIGGER memories_au AFTER UPDATE OF content, key ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content, key)
    VALUES ('delete', old.id, old.content, old.key);
  INSERT INTO memories_fts(rowid, content, key) VALUES (new.id, new.content, new.key);
END;

-- ---------------------------------------------------------------------------
-- Historique des versions : chaque mutation d'un souvenir laisse une trace.
-- Permet "qu'est-ce qui a écrasé quoi" + restauration depuis l'admin.
-- ---------------------------------------------------------------------------
CREATE TABLE memory_history (
  id            INTEGER PRIMARY KEY,
  memory_id     INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  action        TEXT    NOT NULL CHECK (action IN
                  ('created','confirmed','superseded','edited','archived','restored')),
  related_id    INTEGER REFERENCES memories(id) ON DELETE SET NULL, -- ex: le remplaçant
  prev_content  TEXT,
  prev_confidence REAL,
  actor         TEXT    NOT NULL,     -- source_ai ou 'admin'
  token_id      INTEGER REFERENCES api_tokens(id) ON DELETE SET NULL,
  at            INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_hist_memory ON memory_history(memory_id, at);

-- ---------------------------------------------------------------------------
-- Entités et liens (graphe léger) : "Cross-Brain" (project), "Ollama" (tool)…
-- ---------------------------------------------------------------------------
CREATE TABLE entities (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL COLLATE NOCASE,
  type       TEXT NOT NULL DEFAULT 'thing', -- project | tool | person | place | thing
  domain     TEXT NOT NULL REFERENCES domains(name) ON UPDATE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (name, domain)
) STRICT;

CREATE TABLE memory_entities (
  memory_id INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  PRIMARY KEY (memory_id, entity_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX idx_me_entity ON memory_entities(entity_id);

CREATE TABLE memory_links (
  src_id   INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  dst_id   INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  relation TEXT    NOT NULL CHECK (relation IN ('related','depends_on','derived_from')),
  PRIMARY KEY (src_id, dst_id, relation)
) STRICT, WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- Jetons API (un par client IA). Seul le hash SHA-256 est stocké.
--   allowed_domains : tableau JSON, ex ["general","dev"] ; '["*"]' = tous.
--   source_ai       : identité imposée côté serveur (non usurpable par le client).
-- ---------------------------------------------------------------------------
CREATE TABLE api_tokens (
  id              INTEGER PRIMARY KEY,
  name            TEXT    NOT NULL,
  token_prefix    TEXT    NOT NULL,          -- "cb_a1b2c3" pour l'affichage
  token_hash      TEXT    NOT NULL UNIQUE,
  source_ai       TEXT    NOT NULL,
  allowed_domains TEXT    NOT NULL DEFAULT '["*"]' CHECK (json_valid(allowed_domains)),
  can_read        INTEGER NOT NULL DEFAULT 1 CHECK (can_read IN (0,1)),
  can_write       INTEGER NOT NULL DEFAULT 1 CHECK (can_write IN (0,1)),
  can_delete      INTEGER NOT NULL DEFAULT 0 CHECK (can_delete IN (0,1)),
  created_at      INTEGER NOT NULL,
  last_used_at    INTEGER,
  expires_at      INTEGER,
  revoked_at      INTEGER
) STRICT;

-- ---------------------------------------------------------------------------
-- Journal d'audit (léger, purgé selon AUDIT_RETENTION_DAYS)
-- ---------------------------------------------------------------------------
CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY,
  at           INTEGER NOT NULL,
  token_id     INTEGER REFERENCES api_tokens(id) ON DELETE SET NULL,
  source_ai    TEXT    NOT NULL,
  transport    TEXT    NOT NULL CHECK (transport IN ('stdio','http','admin')),
  action       TEXT    NOT NULL,            -- search | upsert | delete | profile | resource | export | import
  outcome      TEXT    NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok','denied','error')),
  domain       TEXT,
  memory_uids  TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(memory_uids)),
  detail       TEXT                         -- requête tronquée / message d'erreur
) STRICT;

CREATE INDEX idx_audit_at     ON audit_log(at DESC);
CREATE INDEX idx_audit_source ON audit_log(source_ai, at DESC);
