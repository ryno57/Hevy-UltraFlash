# Changelog

Toutes les évolutions notables sont listées ici. Format des commits : `Build X.Y.Z — résumé`.

## Build 1.0.0 — 2026-12-26

### Socle Hevy + UltraFlash

- **Identité** : le produit/IA s'appelle **Hevy**, le modèle **UltraFlash** (`engine: "hevy"`, `model: "ultraflash"`, `modelVersion: "1.0.0"` dans le manifeste).
- **Packages** renommés : `@scoreboard/core`, `@scoreboard/ocr`, `@scoreboard/web` → `@hevy/core`, `@hevy/ocr`, `@hevy/web`.
- **Modèles** renommés : `ultraflash-numeric.onnx` (839 Ko, 100 % val synthétique) et `ultraflash-names.onnx` (966 Ko, 97,25 % val synthétique) ; `train.py` écrit ces noms et les métadonnées moteur/modèle/version dans le manifeste.
- **Refonte de l'interface** pour réduire la taille des fichiers :
  - `App.tsx` (821 lignes) → assemblage léger + `hooks/` (`useEngine`, `useScoreboardSession`) + `lib/` (`brand`, `edits`, `hints`, `image`, `export`, `workerClient`) + `components/` (`TopBar`, `Hero`, `Banners`, `UploadPanel`, `PreviewPanel`, `CropGuide`, `ResultsPanel`, `ReviewBanner`, `ResultsTable`, `ScoreCell`, `JsonDetails`, `EmptyStates`, `icons`).
  - `styles.css` (1 346 lignes) → `styles/` (`tokens`, `base`, `layout`, `upload-preview`, `guide`, `results`, `table`, `states`, `responsive`, `index`).
- **Refonte de l'entraînement** : `synth.py` / `synth_table.py` → `fonts.py`, `ink.py`, `render.py`, `synth_dataset.py`, `synthetic_tables.py`, `generate_tables.py` (+ `charsets`, `textdata`, `model`, `train`, `export_onnx`).
- **Corrections** :
  - mauvais cadrage de cellules sur la ligne joueur (badge rouge surligné, tuile noire du meilleur tour) ;
  - détection de badge par projections + inset 16 % (robuste aux coins arrondis et aux pixels parasites) ;
  - pas de cascade « position sautée » quand une position intermédiaire est en confiance faible ;
  - cache-busting des modèles (`?v=<updatedAt>`) et exemples revalidés (`no-cache`).
- **Documentation** : `AGENTS.md` (carte du projet, contrats de synchronisation, conventions), `CHANGELOG.md`, README et docs d'entraînement réécrits sous la marque Hevy/UltraFlash.
- **Vérifications** : `npm run typecheck`, `npm test` (37 tests), `npm run build`, `npm run eval` (fixtures + 20 tableaux synthétiques), smoke test navigateur (exemples, édition d'une cellule, build de production).

### Limites connues

- Modèles entraînés uniquement sur données synthétiques ; prochaine étape : captures réelles MotoGP 24/20, golden set, calibration et fine-tune.
