# Résonance

Résonance est un studio privé pour artiste indépendant. Il centralise les sorties, les pistes, les masters et les visuels dans une application française à héberger sur un NAS avec Docker Compose.

## Installer sur le NAS

1. Décompressez l’archive dans un dossier du NAS, par exemple docker/resonance.
2. Copiez `.env.example` vers `.env`. Décommentez `STUDIO_PASSWORD` et choisissez un mot de passe unique d’au moins 12 caractères.
3. Depuis ce dossier, lancez la commande suivante avec Docker Compose v2.

   ```sh
   docker compose up -d --build
   ```

4. Ouvrez `http://ADRESSE-DU-NAS:8787` et connectez-vous avec le mot de passe choisi. Configurez votre nom d’artiste dans Paramètres.

Sur Synology ou QNAP, lancez la commande depuis le terminal du NAS ou créez un projet Compose dans Container Manager ou Container Station avec ce dossier comme contexte de build et les mêmes variables. L’image se construit à partir de Node 24 pour les NAS Docker 64 bits x86-64 ou ARM64. Le premier build récupère l’image de base. L’application fonctionne ensuite sans service tiers.

Pour mettre à jour une installation, extrayez les nouveaux fichiers dans le dossier du projet existant, conservez son `.env` et relancez `docker compose up -d --build`. Docker Compose réutilise le volume de ce projet. La base est migrée automatiquement au démarrage : sauvegardez le volume avant une mise à jour, car une migration ne se défait pas.

### Configuration

| Variable dans .env | Usage |
| --- | --- |
| STUDIO_PASSWORD | Mot de passe obligatoire. Changez-le en modifiant .env puis en recréant le conteneur avec docker compose up -d. Les sessions précédentes seront révoquées. |
| STUDIO_PORT | Port du NAS, 8787 par défaut. |
| BIND_ADDRESS | Adresse à laquelle Docker publie le port, 0.0.0.0 par défaut. Réglez-la sur 127.0.0.1 si un reverse proxy local est le seul point d’entrée. |
| MAX_UPLOAD_MB | Taille maximale par fichier en Mio, 4096 par défaut. Si vous utilisez un reverse proxy, adaptez également sa limite d’envoi et ses délais, et laissez-lui mettre les requêtes en tampon : le studio refuse les envois sans Content-Length (avec nginx, gardez proxy_request_buffering à on, sa valeur par défaut). |
| COOKIE_SECURE | Passez à 1 si vous accédez à l’application par HTTPS. Gardez 0 pour un accès HTTP sur le réseau local. |
| TRUST_PROXY | 0 par défaut. Passez à 1 si un reverse proxy est le seul point d’entrée (BIND_ADDRESS=127.0.0.1) : la limite de 12 tentatives de connexion par 15 minutes s’applique alors à l’adresse de chaque visiteur, lue dans X-Forwarded-For, et non à celle du proxy. N’activez pas cette option si le port reste joignable directement, l’en-tête pourrait être falsifié. |
| STUDIO_STORAGE | Répertoire absolu local facultatif, par exemple /volume1/docker/resonance/data. Accordez au conteneur (UID 1000, GID 1000) la lecture et l’écriture sur ce dossier. Utilisez un disque du NAS, pas un partage réseau SMB ou NFS monté : le mode WAL de SQLite n’y est pas fiable. Le volume Docker resonance_data est utilisé par défaut. |

L’accès au studio utilise un compte privé unique. Pour accéder au NAS depuis l’extérieur, utilisez votre VPN ou un reverse proxy HTTPS. Un lien de partage donne accès au fichier concerné jusqu’à expiration ou révocation et fonctionne depuis les réseaux qui peuvent joindre le NAS.

## Préparer une sortie

- **Sorties et pistes** — Statut, date, artiste, distributeur, code UPC/EAN, liens, crédits, parts, paroles et code ISRC par enregistrement.
- **Rétroplanning** — Une checklist facultative couvre les masters, la pochette, les droits, la distribution, le pitch, la promo et le bilan. Déplacer la date de sortie recalcule les tâches issues du modèle. La modification manuelle d’une échéance la rend indépendante.
- **Fichiers** — Import multiple de masters, visuels, fichiers de création, vidéos et documents. Le studio conserve les originaux et calcule leur empreinte SHA-256. Un nouvel original avec le même nom, la même catégorie et la même association reçoit une version supérieure. Un fichier identique déjà présent est réutilisé. Désignez le master final associé à chaque piste depuis la fiche du fichier ou de la piste. Les aperçus audio ou vidéo dépendent des formats lus par votre navigateur.
- **Partage** — Créez un lien temporaire depuis la fiche d’un fichier, avec une durée de 1, 7 ou 30 jours. Chaque fichier peut avoir un lien actif.
- **Organisation** — Calendrier exportable en .ics, recherche, carnet de contacts, dépenses et recettes. Le budget est saisi manuellement dans une seule devise et les liens de sortie sont renseignés par vos soins. L’envoi et le pitch restent dans vos outils de distribution.

Le [dossier de recherche](docs/recherche.md) relie ces fonctionnalités aux exigences de Spotify, DistroKid, Apple Music, de l’IFPI et de la Sacem.

## Sauvegarder et restaurer

Le volume /data contient la base SQLite et le dossier files avec les originaux. Sauvegardez ensemble ces deux éléments. L’export JSON sert à récupérer les métadonnées. Pour une restauration complète, utilisez la sauvegarde du volume.

Arrêtez brièvement le service pour obtenir une sauvegarde cohérente, puis redémarrez-le.

    docker compose stop studio
    docker compose run --rm --no-deps -T --entrypoint tar studio -czf - -C /data . > resonance-sauvegarde.tgz
    docker compose start studio

Pour vérifier une restauration dans un nouveau volume, utilisez un autre nom de projet et un port libre. Avec STUDIO_STORAGE personnalisé, préparez un dossier de restauration distinct avant ces commandes.

    docker compose -p resonance-restauration run --rm --no-deps -T --entrypoint tar studio -xzf - -C /data < resonance-sauvegarde.tgz
    STUDIO_PORT=8788 docker compose -p resonance-restauration up -d

Conservez une copie des sauvegardes hors du NAS et gardez votre .env dans un emplacement privé.

## Développement

Le serveur utilise Node.js 24 et SQLite, sans dépendance npm externe. `npm test` lance les tests HTTP, ceux de la base et ceux du rendu de l’interface, tous sans navigateur. Si Playwright est installé (`npm install --no-save playwright` puis `npx playwright install chromium`), le même lancement ajoute un parcours dans un vrai navigateur : écrans, débordements à 320, 390 et 1440 px, création d’une sortie, import. Sans Playwright, ces tests sont ignorés. L’intégration continue (`.github/workflows/ci.yml`) exécute les tests, le parcours navigateur et la construction de l’image.

Le schéma SQLite est versionné (`PRAGMA user_version`). Pour le faire évoluer, ajoutez une fonction à la fin de `migrations` dans `store.mjs` sans modifier une entrée déjà livrée. Une base plus récente que l’application est refusée au démarrage avec un message explicite, ce qui protège une restauration faite avec une ancienne image.

Pour une démo locale, utilisez un dossier de données dédié.

    DEMO_MODE=1 DATA_DIR=./data/demo npm start

Les pochettes et extraits audio de démonstration sont fictifs. L’aperçu n’est pas destiné à héberger des masters confidentiels.

La refonte de l’interface suit la méthode [Unslop de Damir Sokolovsky](https://github.com/heydamir/unslop). Le skill est installé dans `.agents/skills/unslop` dans le projet de développement.
