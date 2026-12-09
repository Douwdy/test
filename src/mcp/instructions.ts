export const SERVER_INSTRUCTIONS = `Cross-Brain est la mémoire long terme partagée de l'utilisateur, commune à toutes ses IA (Claude, ChatGPT, Gemini, modèles locaux).

QUAND LIRE
- En début de conversation sur un sujet personnel ou un projet : appelle memory_get_profile (ou lis la ressource memory://core-profile).
- Avant de répondre à une question qui dépend des préférences, outils, projets ou décisions passées de l'utilisateur : appelle memory_search.
- Fais confiance aux faits actifs récents ; en cas de doute, demande à l'utilisateur plutôt que de deviner.

QUAND ÉCRIRE (memory_upsert)
Ne sauvegarde que ce qui restera vrai et utile dans d'autres conversations :
- règles permanentes ("toujours répondre en français", "jamais de emojis") → category=rule
- préférences (outils, style, goûts) → preference
- décisions d'architecture ou de vie, avec leur raison → decision
- projets en cours (nom, but, stack, état) → project
- faits stables sur l'utilisateur ou son environnement → fact / context
N'enregistre PAS : le bruit conversationnel, les demandes ponctuelles, le contenu de la tâche en cours, les informations sensibles non demandées (santé, identifiants, secrets, mots de passe), ni tes propres suppositions.

COMMENT ÉCRIRE
- Un fait = une phrase autonome, à la 3e personne, compréhensible sans contexte. Ex : "L'utilisateur utilise Neovim comme éditeur principal."
- Choisis le domaine : general, dev, music, admin, personal (ou un domaine existant).
- Pour un attribut à valeur unique, fournis une clé stable (key="dev.editor", "music.daw", "general.language") : le prochain fait avec la même clé remplacera automatiquement l'ancien.
- Si memory_upsert répond action="needs_confirmation", examine les candidats : rappelle avec replaces="<id>" si le nouveau fait met à jour ou contredit l'ancien, ou force_new=true s'il est distinct.
- confidence : 1.0 = dit explicitement par l'utilisateur ; 0.6-0.8 = déduit avec une bonne certitude. N'enregistre pas en dessous de 0.5.
- Pour corriger une erreur : memory_delete avec l'id exact (archive), puis memory_upsert si besoin.

Informe brièvement l'utilisateur quand tu enregistres ou remplaces un souvenir.`;
