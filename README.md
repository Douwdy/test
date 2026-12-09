# Cross-Brain

**Une mémoire long terme commune à toutes vos IA.** Cross-Brain est un serveur [MCP](https://modelcontextprotocol.io) local-first : Claude, ChatGPT, Gemini ou un modèle local via Ollama lisent et enrichissent le même « cerveau », structuré par domaines, versionné dans le temps, sans aucune donnée envoyée à un cloud tiers.

- 🔎 **Recherche hybride** : sens (embeddings ONNX locaux, multilingues) + mots-clés (SQLite FTS5), pondérée par la récence et la confiance.
- 🕰️ **Gestion temporelle** : doublons → confirmation ; mises à jour → l'ancien fait passe `superseded` avec un lien vers son remplaçant. Historique complet.
- 🔐 **Cloisonnement** : une clé API par IA, limitée à certains domaines (`dev`, `personal`…) et à certains droits (lecture, écriture, suppression).
- 📜 **Audit** : qui (quelle IA) a lu ou écrit quoi, et quand.
- 🖥️ **Administration web** minimaliste : parcourir, éditer, archiver, voir les versions, gérer les clés, exporter/importer.
- 📦 **Zéro lock-in** : export JSON (complet) et Markdown (lisible), réimportables.
- 🐳 Un seul conteneur, un seul fichier SQLite.

Architecture détaillée : [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Démarrage rapide (Docker)

```bash
cp .env.example .env
# Choisissez un jeton admin solide :
sed -i "s|^ADMIN_TOKEN=.*|ADMIN_TOKEN=$(openssl rand -base64 32)|" .env

docker compose up -d --build
docker compose logs -f   # 1er démarrage : téléchargement du modèle (~120 Mo) dans le volume
```

Créez une clé API par client IA :

```bash
docker compose exec cross-brain cross-brain token create --name "Claude Desktop" --source claude
docker compose exec cross-brain cross-brain token create --name "ChatGPT (pro)" --source chatgpt --domains general,dev
docker compose exec cross-brain cross-brain token create --name "Ollama" --source local --read-only
```

La clé (`cb_…`) n'est affichée qu'une fois. Vous pouvez aussi la générer depuis l'administration.

| Service | URL | Exposition |
|---|---|---|
| MCP (Streamable HTTP) | `http://<hôte>:8787/mcp` | `Authorization: Bearer cb_…` obligatoire |
| Administration | `http://127.0.0.1:8788` | locale uniquement (tunnel SSH : `ssh -L 8788:127.0.0.1:8788 nas`) |

**100 % hors-ligne** : construisez l'image avec le modèle intégré (`docker compose build --build-arg PRELOAD_MODEL=1`) puis mettez `EMBEDDINGS_ALLOW_DOWNLOAD=false`. Alternatives : `EMBEDDINGS_PROVIDER=ollama` (avec `nomic-embed-text` ou `bge-m3`), ou `hash` (lexical, sans modèle, pour les machines très modestes).

## Sans Docker

```bash
npm ci && npm run build
export DATA_DIR=~/.cross-brain ADMIN_TOKEN=$(openssl rand -base64 32)
node dist/index.js serve          # HTTP + admin
node dist/index.js stdio          # MCP local sur stdin/stdout
```

Node.js ≥ 22 requis.

---

## Connecter vos IA

### Claude Code

```bash
claude mcp add --transport http cross-brain https://brain.example.com/mcp \
  --header "Authorization: Bearer cb_xxx"
```

### Claude Desktop (local, stdio)

```json
{
  "mcpServers": {
    "cross-brain": {
      "command": "node",
      "args": ["/chemin/vers/cross-brain/dist/index.js", "stdio"],
      "env": { "DATA_DIR": "/Users/moi/.cross-brain", "CROSS_BRAIN_SOURCE_AI": "claude" }
    }
  }
}
```

Pour utiliser le serveur distant depuis un client qui ne parle que stdio, passez par le pont [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) :

```json
{
  "mcpServers": {
    "cross-brain": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://brain.example.com/mcp", "--header", "Authorization: Bearer ${CB_TOKEN}"],
      "env": { "CB_TOKEN": "cb_xxx" }
    }
  }
}
```

### Gemini CLI (`~/.gemini/settings.json`)

```json
{
  "mcpServers": {
    "cross-brain": {
      "httpUrl": "https://brain.example.com/mcp",
      "headers": { "Authorization": "Bearer cb_xxx" }
    }
  }
}
```

### Modèles locaux (Ollama via LM Studio, Open WebUI, etc.)

Tout client MCP qui accepte une URL HTTP avec en-têtes fonctionne de la même façon. Pour ceux qui ne gèrent que stdio, utilisez `mcp-remote` ci-dessus, ou lancez `cross-brain stdio` sur la même machine (même `DATA_DIR`).

### ChatGPT

Les connecteurs personnalisés de ChatGPT n'acceptent pas toujours un jeton Bearer statique (ils attendent souvent OAuth). Selon votre offre, passez par un client MCP intermédiaire ou un reverse proxy qui ajoute l'en-tête. Le serveur, lui, n'accepte jamais de requête sans jeton.

> **Mode stdio** : aucune clé n'est nécessaire (processus local). L'identité vient de `CROSS_BRAIN_SOURCE_AI` et les domaines accessibles de `CROSS_BRAIN_DOMAINS` (défaut `*`).

---

## Ce que voient les IA

| Outil | Rôle |
|---|---|
| `memory_search(query, domain?, category?, limit?)` | Recherche hybride, faits actifs triés par pertinence × récence × confiance |
| `memory_upsert(fact, domain, category, confidence, source_ai, key?, replaces?, force_new?, entities?, pinned?)` | Ajout / confirmation / remplacement |
| `memory_delete(id_or_query, hard?)` | Archive par id ; un texte ne fait que lister les candidats |
| `memory_get_profile(domain?)` | Synthèse Markdown des règles, préférences, projets et décisions |

- **Ressources** : `memory://core-profile` (à injecter en début de session), `memory://profile/{domaine}`.
- **Prompt** : `cross-brain-instructions` (quand lire, quoi enregistrer, quoi ignorer), envoyé aussi comme `instructions` du serveur à l'initialisation.

**Remplacement des faits.** Pour un attribut à valeur unique, l'IA fournit une clé (`key: "dev.editor"`) : le prochain fait avec la même clé remplace l'ancien. Sans clé, si un fait très proche existe déjà, le serveur répond `needs_confirmation` avec les candidats, et l'IA rappelle avec `replaces=<id>` ou `force_new=true`. Rien n'est écrasé en silence. Pour un remplacement automatique, mettez `SUPERSEDE_MODE=auto`.

**Identité.** En HTTP, `source_ai` est imposé par la clé API : une IA ne peut pas écrire au nom d'une autre.

---

## Derrière un reverse proxy

`TRUST_PROXY=true` (ou le nombre de proxys) pour journaliser la vraie IP. Exemple Caddy :

```
brain.example.com {
    reverse_proxy /mcp* 127.0.0.1:8787
    reverse_proxy /healthz 127.0.0.1:8787
}
```

Cloudflare Tunnel : `cloudflared tunnel --url http://localhost:8787`. N'exposez l'administration (8788) que derrière une authentification supplémentaire (Cloudflare Access, VPN, tunnel SSH).

## Sauvegarde et portabilité

- **Fichier** : tout est dans `DATA_DIR/cross-brain.db` (+ `-wal`). Sauvegarde à chaud : `sqlite3 cross-brain.db ".backup backup.db"`.
- **Export** : `cross-brain export > memoire.json`, `cross-brain export --format md > memoire.md`, ou depuis l'administration.
- **Import** : `cross-brain import memoire.json` (fusion par id, la version la plus récente gagne). Le Markdown est réimportable : chaque puce sous `## domaine` / `### Catégorie` devient un souvenir.
- **Changement de modèle d'embeddings** : détecté au démarrage, ré-indexation automatique (`cross-brain reindex` pour la forcer).

## Développement

```bash
npm ci
npm test            # vitest : moteur, jetons, export/import, HTTP + admin de bout en bout
npm run typecheck
npm run dev         # tsx, sans build
```

Les tests utilisent le fournisseur `hash` et une base en mémoire : aucun téléchargement.
