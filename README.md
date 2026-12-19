# VOKO — vocodeur VST3 néo‑brutaliste

Un vocodeur à bancs de filtres, **simple à utiliser**, conçu pour fonctionner aussi bien sur une voix que sur une **prod complète** (instru en WAV). VST3 (+ AU sur macOS + version autonome) et un outil en ligne de commande pour traiter des fichiers WAV directement. Construit avec JUCE 8.

![VOKO](docs/screenshot.png)

## En 30 secondes

1. Insère **VOKO** sur la piste à traiter : une **prod complète** (instru, beat, bus master) ou une voix.
2. Choisis le **CARRIER** (le son qui joue les notes) :
   - **AUTO** : VOKO **détecte les accords du morceau** et son synthé les joue. Rien à router, aucune note MIDI à écrire : idéal sur une prod.
   - **MIDI** : tu joues les notes toi‑même sur la piste.
   - **DRONE** : un accord fixe dans la tonalité choisie (KEY).
   - **SIDECHAIN** : n'importe quel synthé du projet, envoyé sur l'entrée sidechain « Carrier ».
3. Choisis un preset : **FULL MIX** pour une prod complète, **CLASSIC / ROBOT / CHOIR…** pour une voix.

L'écran noir montre ce que le vocodeur entend, bande par bande, et l'accord détecté. S'il manque quelque chose (notes MIDI, signal sidechain, voix), une étiquette jaune le dit.

## Sur une prod complète (WAV)

Le mode **AUTO** est fait pour ça :
- la batterie, la basse et les instruments de la prod « jouent » le vocodeur (rythme + couleur du spectre) ;
- le synthé porteur suit les accords du morceau, donc le résultat est **toujours dans la tonalité** ;
- la détection d'accords a besoin d'environ 0,35 s pour entendre un changement. VOKO **retarde donc l'audio de 350 ms et le signale au DAW**, qui compense automatiquement (PDC) : les changements d'accords tombent sur le temps ;
- un limiteur de sécurité (plafond −0,3 dBFS) protège la sortie, même sur une prod masterisée à 0 dBFS. Il est transparent : sur les tests de prods complètes, il ne s'est jamais déclenché ;
- le preset **FULL MIX** mélange 50 % de vocodé avec la prod d'origine et baisse les sibilantes (qui, sur une prod, captent les charleys).

Dans un DAW, insère VOKO sur la piste instru ou sur un bus, mode AUTO, preset FULL MIX, et ajuste MIX à l'oreille.

### Hors DAW : `voko-render`

```bash
voko-render prod.wav prod_voko.wav                              # AUTO + CLASSIC (100 % vocodé)
voko-render prod.wav prod_voko.wav --preset "full mix"          # mélangé à la prod
voko-render prod.wav robot.wav --preset robot --set bands=12 --set formant=-3
voko-render prod.wav out.wav --carrier drone --key A            # accord fixe en La
voko-render prod.wav out.wav --midi accords.mid                 # accords joués depuis un fichier MIDI
voko-render voix.wav out.wav --carrier-wav synth.wav            # porteur externe
voko-render voix.wav out.wav --carrier auto --carrier-wav instru.wav  # voix vocodée sur les accords de l'instru
```

- Lit WAV, AIFF, FLAC et OGG, en mono ou stéréo, à n'importe quelle fréquence d'échantillonnage (44,1 → 192 kHz).
- Écrit un WAV 24 bits (ou 32 bits float avec `--float`), **calé à l'échantillon près sur le fichier d'origine** (la latence AUTO est retirée), avec 0,5 s de queue.
- Va environ 50× plus vite que le temps réel : un morceau de 3 min se traite en ~3,5 s.

Paramètres utilisables avec `--set` : `bands formant attack release sibilance width gate mix output wave key carrier`.

## Réglages

| Bouton | Rôle |
|---|---|
| **BANDS** | 8 → 32 bandes. Peu = robot, beaucoup = son clair |
| **FORMANT** | ±12 demi‑tons : couleur plus grave ou plus aiguë, sans changer la note |
| **ATTACK / RELEASE** | Vitesse de réaction : rapide = percutant, lent = pad lisse |
| **SIBILANCE** | Rend les consonnes (s, t, f, ch) ; à baisser sur une prod (charleys) |
| **WIDTH** | Stéréo : bandes alternées gauche / droite |
| **GATE** | Coupe le souffle et le bruit de fond entre les sons |
| **MIX** | Mélange vocodé / signal d'origine |
| **OUTPUT** | Niveau de sortie (limiteur de sécurité à −0,3 dBFS) |

Double‑clic sur un bouton = valeur par défaut. Presets : CLASSIC, ROBOT, CHOIR, WHISPER, DEEP, CHIPMUNK, SLOW PAD, FULL MIX.

## Compiler

Prérequis : CMake ≥ 3.22 et un compilateur C++17 (Visual Studio 2022, Xcode, GCC/Clang). JUCE est téléchargé automatiquement.

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
```

- Plugin : `build/Voko_artefacts/Release/VST3/VOKO.vst3`, à copier dans :
  - Windows : `C:\Program Files\Common Files\VST3\`
  - macOS : `~/Library/Audio/Plug-Ins/VST3/`
  - Linux : `~/.vst3/`
- Outil en ligne de commande : `build/VokoRender_artefacts/Release/voko-render`.

Linux : `sudo apt install libasound2-dev libfreetype-dev libx11-dev libxrandr-dev libxinerama-dev libxcursor-dev libxext-dev libfontconfig1-dev libgl1-mesa-dev`.

La CI GitHub (`.github/workflows/build.yml`) compile Windows, macOS (universel) et Linux à chaque push, lance les tests et pluginval, et publie les plugins et `voko-render` en artefacts téléchargeables.

## Tests

```bash
./build/VokoTests_artefacts/Release/VokoTests                                  # tests DSP, prods complètes, CPU
./build/VokoTests_artefacts/Release/VokoTests --wav out/ --snapshot ui.png     # + rendus audio et capture de l'interface
./build/VokoTests_artefacts/Release/VokoTests --make-prod prod.wav 180 44100   # génère une prod de test (instru 3 min)
```

Les tests incluent des prods instrumentales complètes générées (kick, snare, charleys, basse en dent de scie, pad, masterisées à −0,3 dBFS), en 3 grilles d'accords et de 44,1 à 192 kHz. On y vérifie que les accords tombent juste (95 à 100 %), le niveau, qu'il n'y a ni clip ni limitation, et la vitesse. Validé avec **pluginval, niveau de rigueur 10**.

![Prod d'origine vs VOKO AUTO](docs/spectrogram_prod.png)

## Architecture

```
Source/
  VocoderEngine.h      DSP : bancs de filtres, enveloppes, blanchiment du porteur, sibilantes, gate
  ChordTracker.h       détection d'accords (chroma log, pics tonals, suppression d'harmoniques)
  CarrierSynth.h       synthé porteur polyBLEP 8 voix (saw / square / super)
  PluginProcessor.*    bus (entrée + sidechain + MIDI), modes du porteur, look‑ahead, limiteur, presets
  PluginEditor.*       interface
  BrutalLookAndFeel.h  style néo‑brutaliste
tools/VokoRender.cpp   voko-render (traitement de fichiers hors DAW)
tests/                 tests hors ligne + générateur de prods synthétiques
docs/RESEARCH.md       recherche : projets open source étudiés, besoins, choix techniques
```

## Licence

AGPL‑3.0 (imposée par l'usage de JUCE 8 en open source). Pour un usage commercial fermé, il faut une licence JUCE commerciale.
