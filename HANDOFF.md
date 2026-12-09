# Cross-Brain — Document de passation

_État au 2026-12-09. Version 1.0.0. Branche `claude/awesome-mayer-s5qfhi`._

## 1. En une phrase

Serveur MCP de mémoire partagée entre IA (Claude, ChatGPT, Gemini, modèles locaux). Tout est stocké dans un seul fichier SQLite, avec des embeddings calculés en local. Il s'utilise en stdio ou en HTTP protégé par clé API, et dispose d'une interface d'administration web et d'un export JSON/Markdown. Les 4 étapes du cahier des charges sont implémentées.

## 2. État : ce qui est vérifié / ce qui ne l'est pas

| Élément | État |
|---|---|
| Typage strict (`npm run typecheck`) | ✅ sans erreur |
| Tests (`npm test`) | ✅ 22/22 : moteur, jetons, export/import, client MCP HTTP réel, admin |
| Mode stdio | ✅ testé avec un vrai client MCP sur `dist/` |
| Image Docker | ✅ construite (139 Mo compressée) et lancée en lecture seule sans privilèges : 401 sans clé, enregistrement et recherche OK, admin OK, healthcheck `healthy` |
| Admin web | ✅ parcourue dans un navigateur automatisé (création, remplacement, filtres, archivage, clés), aucune erreur console |
| **Inférence avec le vrai modèle `Xenova/multilingual-e5-small`** | ⚠️ **NON testée** : huggingface.co était inaccessible depuis l'environnement de développement. Le module se charge et l'API (`pipeline`, `dtype: 'q8'`) correspond aux types de la v4, mais aucune inférence réelle n'a tourné. Tous les tests utilisent le fournisseur `hash` (lexical). |
| Seuils de similarité calibrés pour e5 | ⚠️ valeurs par défaut non calibrées (voir §6) |
| Connexion depuis ChatGPT | ⚠️ non traitée (voir §7) |

**Première chose à faire :** `docker compose up -d --build`, puis vérifier dans les logs `modèle d'embeddings prêt` avec `dim: 384`, puis lancer quelques recherches réelles (§6).

## 3. Démarrage

```bash
cp .env.example .env
sed -i "s|^ADMIN_TOKEN=.*|ADMIN_TOKEN=$(openssl rand -base64 32)|" .env
docker compose up -d --build
docker compose exec cross-brain cross-brain token create --name "Claude" --source claude
```

- MCP : `http://<hôte>:8787/mcp` avec l'en-tête `Authorization: Bearer cb_…`
- Admin : `http://127.0.0.1:8788` (accessible seulement depuis la machine ; tunnel SSH pour y accéder à distance)
- Dev local : `npm ci && npm test && npm run dev` (Node ≥ 22)

Le README couvre la configuration des clients (Claude Code, Claude Desktop, Gemini CLI, `mcp-remote`) et les reverse proxies.

## 4. Carte du code (où regarder)

| Besoin | Fichier |
|---|---|
| Logique métier (recherche, upsert, dédup, remplacement, archivage, édition, lignée) | `src/engine/engine.ts` |
| Formule de score (RRF, récence) et requête FTS5 | `src/engine/ranking.ts` |
| Rendu du profil | `src/engine/profile.ts` |
| Outils, ressources et prompt MCP | `src/mcp/server.ts` ; consignes LLM dans `src/mcp/instructions.ts` |
| Schéma SQL | `src/db/migrations/001_init.sql` (la table `memories_vec` est créée dans `src/db/connection.ts`, sa dimension dépend du modèle) |
| Auth HTTP, limite de débit | `src/transport/http.ts` ; clés API dans `src/auth/tokens.ts` |
| Admin web | `src/admin/app.ts` (routes, session, CSRF) + `views.ts` |
| Export/Import | `src/portability/portability.ts` |
| Configuration | `src/config.ts` + `.env.example` (référence de toutes les variables) |
| CLI | `src/index.ts` |

Le design complet est dans `docs/ARCHITECTURE.md`.

## 5. Décisions de conception à connaître

1. **`SUPERSEDE_MODE=confirm` par défaut.** Si un nouveau fait est très proche d'un fait existant sans être un doublon, rien n'est écrit. L'outil répond `needs_confirmation` avec les candidats, et l'IA rappelle avec `replaces=<id>` ou `force_new=true`. Détecter une contradiction sans LLM est peu fiable ; on laisse donc trancher l'IA, qui a le contexte de la conversation. `auto` remplace sans demander, `off` désactive la détection.
2. **Champ `key` (slot).** Un seul souvenir actif par `(domain, key)`, garanti par un index unique partiel. Avec la même clé, le nouveau fait remplace l'ancien de façon déterministe. C'est le chemin recommandé dans les instructions données aux IA.
3. **`source_ai` imposé par la clé API en HTTP.** Le paramètre envoyé par l'outil est ignoré, pour qu'une IA ne puisse pas écrire au nom d'une autre. En stdio, il vient de `CROSS_BRAIN_SOURCE_AI` ou du paramètre de l'outil.
4. **`memory_delete` avec du texte ne supprime rien** : il renvoie seulement les candidats. Avec un id, il archive. La suppression définitive demande `hard=true` et le droit `can_delete`.
5. **HTTP sans état** : un `McpServer` par requête, réponses JSON (`enableJsonResponse`). Pas d'affinité de session, compatible avec n'importe quel proxy. Les requêtes GET/DELETE sur `/mcp` renvoient 405.
6. **IDs** : `memories.id` est un entier interne (exigé par FTS5 et vec0) ; `uid` est un UUIDv7 public, le seul visible par les IA.
7. **Changement de modèle d'embeddings** détecté au démarrage via la table `meta`, avec ré-indexation complète automatique.
8. **Image Docker** : build sur `node:22-bookworm` (compilateurs nécessaires à better-sqlite3), runtime sur `-slim`. Les binaires onnxruntime inutiles (CUDA, autres OS et architectures) sont supprimés, soit environ 500 Mo de gagnés.

## 6. Calibrage à faire avec le vrai modèle

e5 produit des similarités cosinus « compressées » : souvent 0,75 à 0,9, même entre phrases peu liées. Seuils par défaut :

| Variable | Défaut | Effet |
|---|---|---|
| `DEDUP_THRESHOLD` | 0.95 | au-dessus : simple confirmation |
| `CONFLICT_THRESHOLD` | 0.85 | au-dessus, même catégorie : `needs_confirmation` |
| `RELATED_THRESHOLD` | 0.75 | voisins renvoyés pour info |
| `SEARCH_MIN_SIMILARITY` | 0.25 | coupe les résultats purement vectoriels trop faibles (effet quasi nul avec e5) |

Procédure suggérée : enregistrer une vingtaine de faits réels, puis tester des reformulations (doivent être confirmées), des mises à jour (doivent passer en `needs_confirmation`) et des faits distincts du même domaine (ne doivent pas y passer). Lire les `similarity` renvoyées par `memory_upsert` et `memory_search`, et ajuster. Si les confirmations sont trop fréquentes, essayer `CONFLICT_THRESHOLD=0.90`. Idéalement, ajouter ensuite un test d'intégration optionnel avec le vrai modèle (sauté si absent).

## 7. Limites connues

- **ChatGPT** : ses connecteurs personnalisés attendent généralement OAuth et non une clé Bearer statique. Il n'y a pas de serveur OAuth. Contournement : `mcp-remote` ou un proxy qui ajoute l'en-tête. Piste : implémenter le flux d'autorisation MCP (le SDK fournit les briques `auth`).
- **Limite de débit et sessions admin en mémoire** : réinitialisées au redémarrage, valables pour une seule instance (ce qui est la cible).
- **Renommer un domaine** n'est pas supporté (la colonne `domain` de `memories_vec` ne suit pas). L'admin permet seulement d'ajouter un domaine, de changer sa description ou de le supprimer s'il est vide.
- **Entités** : stockées et liées (`entities`, `memory_entities`) mais pas encore exploitées par la recherche ; `memory_links` n'est pas utilisé.
- **Pas de synthèse par LLM** du profil : le rendu est déterministe. L'option d'une API externe, prévue « désactivée par défaut », n'est pas implémentée.
- **Seule la recherche (`include_inactive`) et l'admin** donnent accès à l'historique ; il n'y a pas d'outil MCP dédié à la lignée.
- **Tests du fournisseur Transformers et d'Ollama** : absents (réseau indisponible pendant le développement).

## 8. Pistes d'évolution (par priorité)

1. Calibrer les seuils avec e5 et ajouter un test d'intégration avec le vrai modèle (§6).
2. OAuth MCP pour ChatGPT et les clients web.
3. Exploiter les entités dans la recherche (bonus quand une entité de la requête correspond).
4. Outil `memory_history(id)` pour que les IA voient l'évolution d'un fait.
5. Sauvegarde planifiée (`VACUUM INTO` quotidien dans `DATA_DIR/backups`).
6. Synthèse optionnelle du profil par un LLM (local via Ollama d'abord), désactivée par défaut.
7. Image multi-arch (`docker buildx --platform linux/amd64,linux/arm64`) pour les NAS ARM.

## 9. Commandes utiles

```bash
cross-brain token list | revoke <id>
cross-brain export [--format md] > sauvegarde.json
cross-brain import sauvegarde.json
cross-brain reindex
cross-brain download-model
sqlite3 /data/cross-brain.db ".backup /data/backup.db"
```
