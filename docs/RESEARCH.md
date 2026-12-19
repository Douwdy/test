# VOKO — Recherche & cahier des charges

Ce document résume la recherche qui a guidé la conception de VOKO : les projets open source étudiés, ce qui fait un vocodeur « de qualité », et comment chaque besoin se traduit dans le code.

## 1. Projets open source étudiés

| Projet | Licence | Ce qu'on en retient |
|---|---|---|
| **Surge XT, effet Vocoder** (`src/common/dsp/effects/VocoderEffect.cpp`) | GPL-3 | Banc de 20 bandes calé sur le **Roland VSM‑201** (≈180 Hz → 7,5 kHz), Q réglable, *gate* d'entrée, *shift* du banc de synthèse. Leur doc note un problème d'ergonomie : quand le synthé est sur une autre piste, il faut **deux sidechains**, ce que la plupart des DAW ne gèrent pas. → VOKO embarque donc son propre synthé porteur. |
| **mda Vocoder** (mda‑plugins) | MIT/GPL | Design minimal à 8/16 bandes avec un réglage *HI THRU* (le haut du spectre de la voix est passé tel quel) et *HI BAND* : c'est le traitement des sibilantes, simple et efficace. → repris dans le chemin SIBILANCE. |
| **Calf Vocoder** | LGPL | Choix du nombre de bandes, sortie avec niveau par bande, ajout de bruit pour les consonnes. |
| **JUCEVocoder** (dbaylies), **DamRsn/VocoderProject**, **green‑vocoder** (a5632645/dev‑plugins), **FreeVox8** | variées | Squelettes JUCE de vocodeurs (souvent projets étudiants / expérimentaux). Utiles pour la structure JUCE (bus sidechain + MIDI), peu pour la qualité DSP. |
| Logic **EVOC 20**, TAL‑Vocoder, Audacity Vocoder (référence non open source / doc) | — | EVOC 20 plafonne à 20 bandes, Audacity propose 10 → 240 bandes (40 par défaut). Ces deux‑là séparent aussi clairement les parties « signal porteur » et « détection de la voix ». |

Littérature : modèle du *channel vocoder* de Dudley (CCRMA / J.O. Smith), notes de cours de l'Indiana University (CMtext), brevet US3903366 sur l'excitation « voisée + non voisée » simultanée, et articles sur les vocodeurs à bandes de bruit (intelligibilité en fonction du nombre de bandes).

## 2. Ce qui fait un vocodeur de qualité (besoins → solution dans VOKO)

| # | Besoin | Pourquoi | Implémentation |
|---|---|---|---|
| 1 | **Bandes espacées en log** | L'oreille et les formants sont logarithmiques | 120 Hz → 8 kHz, espacement géométrique (`VocoderEngine::updateCoefficients`) |
| 2 | **Bonne séparation entre bandes** | Avec des bandes qui fuient, la voix devient floue et « baveuse » | Passe‑bande du 4ᵉ ordre (2 biquads RBJ en cascade), Q dérivé de la largeur en octaves × 1,45 pour garder un recouvrement correct |
| 3 | **Nombre de bandes réglable** | Peu de bandes = robot ; beaucoup = intelligible (compromis classique dans la littérature) | 8 / 12 / 16 / 20 / 24 / 32 |
| 4 | **Suiveur d'enveloppe propre** | Le redressement simple ondule (*ripple*) sur les bandes graves | Suiveur RMS (sur la puissance) avec attaque et relâche séparées ; temps corrigés pour que la valeur affichée corresponde à l'amplitude réelle |
| 5 | **Porteur « blanchi »** | Une dent de scie est très brillante, un pad très sourd : sans correction, l'intelligibilité dépend du son choisi | Normalisation par bande du porteur (aplatissement spectral, max +20 dB par bande) **qui garde les nuances du porteur** (le relâchement d'une note, l'arrêt du sidechain) grâce à une référence lente du niveau global |
| 6 | **Consonnes / sibilantes** | Un porteur à hauteur fixe ne peut pas produire « s, t, f, ch » : c'est la 1ʳᵉ cause d'un vocodeur inintelligible | Chemin non voisé : voix passe‑haut 5 kHz (façon mda *HI THRU*) + bruit passe‑haut modulé par l'enveloppe HF de la voix → bouton SIBILANCE |
| 7 | **Gate / bruit de fond** | Le souffle de la pièce ou du micro « joue » le synthé entre les mots | Expandeur doux par bande (`env × e/(e+thr²)`), pas de clic |
| 8 | **Formant shift** | Effet « grosse voix » ou « petite voix » sans changer la hauteur | Décalage du banc de synthèse par rapport au banc d'analyse (±12 demi‑tons) |
| 9 | **Stéréo** | Un vocodeur mono sonne petit | Bandes paires et impaires panoramiquées de part et d'autre (WIDTH) + mode SUPER du synthé (3 dents de scie désaccordées, gauche ≠ droite) |
| 10 | **Zéro latence** (hors AUTO) | Pour chanter ou jouer en direct dans le DAW | Filtres IIR uniquement ; 0 échantillon en MIDI / DRONE / SIDECHAIN. AUTO : 350 ms d'anticipation, compensés par le DAW |
| 11 | **Faible CPU** | On empile souvent plusieurs instances | Pas d'allocation dans le thread audio, `ScopedNoDenormals` ; mesuré : **≈2–2,5 % d'un cœur** pour 32 bandes avec le synthé SUPER |
| 12 | **Niveau de sortie stable** | Changer de porteur ou de nombre de bandes ne doit pas faire sauter le niveau | Grâce au blanchiment, le niveau de sortie suit celui de l'entrée ; limiteur de sécurité à −0,3 dBFS |

## 3. Simplicité d'utilisation (le vrai problème des vocodeurs)

La difficulté n° 1 des vocodeurs en plugin, c'est le **routage**. VOKO la contourne :

1. **Le signal à traiter arrive sur l’entrée principale** (une voix ou une prod complète) : on insère simplement VOKO sur la piste.
2. **Le porteur a quatre sources**, choisies en un clic :
   - **AUTO** : le synthé intégré suit les accords détectés dans le morceau. Sur une prod, rien à router ni à écrire.
   - **MIDI** : synthé polyphonique intégré (8 voix), on joue les notes sur la piste.
   - **DRONE** : accord fixe (fondamentale + octave basse + quinte) dans la tonalité choisie. **Aucun routage nécessaire**, ça marche aussi dans les DAW qui n'envoient pas de MIDI aux effets (ex. Ableton Live).
   - **SIDECHAIN** : n'importe quel synthé du projet, envoyé sur l'entrée « Carrier ».
3. **L'interface explique ce qui manque** : l'écran affiche une étiquette « PLAY MIDI NOTES », « NO SIDECHAIN SIGNAL » ou « WAITING FOR A VOICE » au lieu de rester silencieux sans explication.
4. **9 boutons, pas plus**, rangés en étapes numérotées (1. Carrier → 2. Wave → 3. Voice → 4. Output), infobulles sur chaque bouton, double‑clic pour revenir à la valeur par défaut.
5. **7 presets** (CLASSIC, ROBOT, CHOIR, WHISPER, DEEP, CHIPMUNK, SLOW PAD) qui ne touchent jamais au routage.

## 4. Direction artistique : néo‑brutalisme

- Couleurs plates et franches (jaune #FFD400, rose #FF4F9A, bleu #3D7BFF, lilas #B69CFF) sur un fond « papier » pointillé.
- Contours noirs épais (3 px), **ombres portées dures décalées** (5 px), aucun dégradé ni flou.
- Typo grasse en capitales + monospace pour les valeurs et les étiquettes techniques.
- Les boutons actifs « s'enfoncent » sur leur ombre (retour visuel physique).
- Écran noir central avec barres jaunes = ce que le vocodeur « entend », bande par bande.
- Interface redimensionnable (60 % → 200 %) en gardant les proportions.

## 5. Faire marcher VOKO sur une prod complète (instru en WAV)

Sur une prod instrumentale complète, il n'y a pas de voix : c'est **la prod elle‑même** (batterie, basse, accords) qui pilote le vocodeur. Quatre problèmes spécifiques sont apparus, chacun mesuré puis corrigé :

| Problème | Mesure avant | Solution | Après |
|---|---|---|---|
| Un porteur à accord fixe (DRONE) sonne faux dès que les accords du morceau changent | — | Mode **AUTO** : détection d'accords en temps réel (profil de classes de hauteur, Fujishima 1999), comparaison aux 24 accords majeurs et mineurs, la note de basse aidant à trouver la fondamentale, et une hystérésis pour éviter que l'accord détecté clignote | voir lignes suivantes |
| Les accords mineurs sont pris pour des majeurs (Em → E) : la basse est bien plus forte que le pad, et ses harmoniques (5ᵉ harmonique = tierce majeure) noient la vraie tierce | 86–88 % d'accords justes sur des grilles jamais vues | (1) on ne garde que les **pics tonals**, ce qui écarte la batterie et le bruit ; (2) on **atténue les harmoniques** (un pic avec un pic plus fort à 1/5 ou 1/7 de sa fréquence) ; (3) on sépare le registre grave (pour la fondamentale) du registre des accords (pour le majeur/mineur) ; (4) on compresse les niveaux en **log** (chroma CLP, Müller) pour que la tierce discrète d'un pad compte face à une basse forte | **95–100 %** sur 3 grilles, de 44,1 à 192 kHz |
| La détection prend ~0,35 s pour reconnaître un nouvel accord, donc une fausse note au début de chaque mesure | retard mesuré de 0,29 à 0,42 s | **Anticipation (look‑ahead)** : l'audio est retardé de 350 ms et la latence est signalée au DAW (compensation automatique, PDC) ; `voko-render` retire ce décalage du fichier rendu | changements d'accords à ±70 ms de la mesure, fichier calé à l'échantillon près |
| Le blanchiment du porteur fait des pics quand une note démarre (la bande monte plus vite que son suiveur d'enveloppe), d'où une saturation sur une prod forte | limiteur jusqu'à −12 dB, sur 2 % du temps | Chaque bande est plafonnée à 2× son amplitude attendue ; le `tanh` qui saturait est remplacé par un limiteur instantané (plafond −0,3 dBFS, relâche 150 ms) | limiteur **jamais déclenché** sur 3 min de prod masterisée à −0,3 dBFS |

Leçon de méthode : le premier réglage du détecteur obtenait 97,5 % sur la grille qui avait servi à le régler, mais seulement 88 % sur deux autres grilles. Les tests tournent donc sur trois grilles (Am‑F‑C‑G, Em‑C‑G‑D, Dm‑A#‑F‑C), à plusieurs fréquences d'échantillonnage.

Limites connues : le mode AUTO ne connaît que les triades majeures et mineures (une 7ᵉ ou un accord sus4 sont ramenés à la triade la plus proche). Les 350 ms de latence sont compensés par le DAW à la lecture et à l'export, mais se sentent si on joue en direct à travers le plugin (dans ce cas, utiliser MIDI ou DRONE, sans latence). Tout a été testé sur des prods de synthèse : l'essai sur de vrais morceaux reste à faire.

## 6. Validation

- `VokoTests` : 45 vérifications automatiques. Elles couvrent la stabilité de tous les presets, le silence en entrée (silence en sortie), le suivi spectral (une sinus à 1 kHz ressort à +28 dB par rapport à 250 Hz et +40 dB par rapport à 4 kHz), l'extinction après le relâchement d'une note (−61 dB), l'arrêt du sidechain, des blocs de 1 à 4096 échantillons, la sauvegarde/restauration d'état et le CPU. Elles couvrent surtout des **prods instrumentales complètes** à 44,1 / 48 / 96 / 192 kHz : accords justes et à temps, niveau, absence de clip et de limitation, latence annoncée.
- **pluginval niveau de rigueur 10** (le maximum, tests d'interface compris) : réussi.
- Spectrogramme : `docs/spectrogram_prod.png` (prod d'origine puis VOKO en AUTO : les changements d'accords tombent sur les barres de mesure).
- `voko-render` sur un WAV de 3 min en 16 bits / 44,1 kHz : ~3,5 s de calcul, fichier de sortie aligné sur l'entrée.
