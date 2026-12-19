# VOKO — vocodeur VST3 néo‑brutaliste

Un vocodeur à bancs de filtres, **simple à utiliser** et de bonne qualité, en VST3 (+ AU sur macOS + version autonome), construit avec JUCE 8.

![VOKO](docs/screenshot.png)

## En 30 secondes

1. Insère **VOKO** sur ta piste **voix**.
2. Choisis le **CARRIER** (le son qui joue les notes) :
   - **MIDI** : joue des notes MIDI sur la piste, le synthé intégré chante avec ta voix.
   - **DRONE** : accord fixe dans la tonalité choisie (KEY). Aucun routage nécessaire.
   - **SIDECHAIN** : envoie n'importe quel synthé sur l'entrée sidechain « Carrier ».
3. Parle ou chante. Ajuste **BANDS** (robot ↔ intelligible) et **SIBILANCE** (les « s »).

L'écran noir montre ce que le vocodeur entend. S'il manque quelque chose (notes MIDI, signal sidechain, voix), une étiquette jaune le dit.

## Réglages

| Bouton | Rôle |
|---|---|
| **BANDS** | 8 → 32 bandes. Peu = robot, beaucoup = voix claire |
| **FORMANT** | ±12 demi‑tons : voix plus grosse ou plus petite, sans changer la note |
| **ATTACK / RELEASE** | Vitesse de réaction : rapide = percutant, lent = pad lisse |
| **SIBILANCE** | Rend les consonnes (s, t, f, ch) qu'un synthé ne peut pas produire |
| **WIDTH** | Stéréo : bandes alternées gauche / droite |
| **GATE** | Coupe le souffle et le bruit de fond entre les mots |
| **MIX** | Mélange voix vocodée / voix d'origine |
| **OUTPUT** | Niveau de sortie (plafond doux de sécurité) |

Double‑clic sur un bouton = valeur par défaut. Presets : CLASSIC, ROBOT, CHOIR, WHISPER, DEEP, CHIPMUNK, SLOW PAD.

## Compiler

Prérequis : CMake ≥ 3.22 et un compilateur C++17 (Visual Studio 2022, Xcode, GCC/Clang). JUCE est téléchargé automatiquement.

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
```

Le plugin se trouve dans `build/Voko_artefacts/Release/VST3/VOKO.vst3`. Copie‑le dans :
- Windows : `C:\Program Files\Common Files\VST3\`
- macOS : `~/Library/Audio/Plug-Ins/VST3/`
- Linux : `~/.vst3/`

Linux : `sudo apt install libasound2-dev libfreetype-dev libx11-dev libxrandr-dev libxinerama-dev libxcursor-dev libxext-dev libfontconfig1-dev libgl1-mesa-dev`.

La CI GitHub (`.github/workflows/build.yml`) compile Windows / macOS (universel) / Linux à chaque push et publie les plugins en artefacts téléchargeables.

## Tests

```bash
./build/VokoTests_artefacts/Release/VokoTests                       # tests DSP + CPU
./build/VokoTests_artefacts/Release/VokoTests --wav out/ --snapshot ui.png   # + rendus audio et capture de l'interface
```

Validé avec **pluginval, niveau de rigueur 10**. CPU mesuré : ~2,5 % d'un cœur (32 bandes, 48 kHz). Latence : 0.

## Architecture

```
Source/
  VocoderEngine.h      DSP : bancs de filtres, enveloppes, blanchiment du porteur, sibilantes, gate
  CarrierSynth.h       synthé porteur polyBLEP 8 voix (saw / square / super)
  PluginProcessor.*    bus (voix + sidechain + MIDI), paramètres, presets, état
  PluginEditor.*       interface
  BrutalLookAndFeel.h  style néo‑brutaliste
tests/VokoTests.cpp    tests hors ligne
docs/RESEARCH.md       recherche : projets open source étudiés, besoins, choix techniques
```

## Licence

AGPL‑3.0 (imposée par l'usage de JUCE 8 en open source). Pour un usage commercial fermé, il faut une licence JUCE commerciale.
