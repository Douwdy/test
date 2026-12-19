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
| 10 | **Zéro latence** | Pour chanter en direct dans le DAW | Filtres IIR uniquement, pas de FFT ; latence de 0 échantillon |
| 11 | **Faible CPU** | On empile souvent plusieurs instances | Pas d'allocation dans le thread audio, `ScopedNoDenormals` ; mesuré : **≈2–2,5 % d'un cœur** pour 32 bandes avec le synthé SUPER |
| 12 | **Niveau de sortie stable** | Changer de porteur ou de nombre de bandes ne doit pas faire sauter le niveau | Grâce au blanchiment, le niveau de sortie suit celui de la voix ; plafond doux au‑dessus de −0,9 dBFS par sécurité |

## 3. Simplicité d'utilisation (le vrai problème des vocodeurs)

La difficulté n° 1 des vocodeurs en plugin, c'est le **routage**. VOKO la contourne :

1. **La voix arrive sur l'entrée principale** : on insère simplement VOKO sur la piste voix.
2. **Le porteur a trois sources**, choisies en un clic :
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

## 5. Validation

- `VokoTests` : 18 tests automatiques — stabilité de tous les presets, silence en entrée = silence en sortie, suivi spectral (une sinus à 1 kHz ressort à +28 dB par rapport à 250 Hz et +40 dB par rapport à 4 kHz), extinction après le relâchement de la note (−61 dB mesurés), arrêt du sidechain, blocs de 1 à 4096 échantillons, sauvegarde/restauration d'état, CPU.
- **pluginval niveau de rigueur 10** (le maximum, tests d'interface compris) : réussi.
- Spectrogramme : `docs/spectrogram.png` (voix synthétique → CLASSIC → CHOIR).
