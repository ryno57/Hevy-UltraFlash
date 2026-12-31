# AGENTS.md — carte du projet Hevy / UltraFlash

À lire **en premier** par toute session IA (ou humain) qui reprend le projet. Ce fichier dit où trouver quoi, ce qu'il ne faut pas casser, et comment livrer.

## Identité

- **Hevy** = l'IA / le produit / l'application web.
- **UltraFlash** = la famille de modèles actuelle (rapide, légère : 2 CRNN, ~1,8 Mo).
- Version courante : **Build 1.6.0** (`package.json`, `apps/web/src/lib/brand.ts`, `CHANGELOG.md`). Modèle livré : **UltraFlash 1.6.0** (`manifest.json.modelVersion`) — `numeric` fine-tuné sur MotoGP 24 + MotoGP 20 réels puis sur les nouveaux écrans plein écran MotoGP 20 + MotoGP 24 (Build 1.6.0), `names` toujours synthétique v1.0.0 (poids du Build 1.0.0). Le moteur 1.5.0+ ajoute le raffinement par consensus.
- **Contrat pour l'agent IA du site consommateur** : `INTEGRATION.md` (JSON `schema: 1`, statuts/prédicats, codes de revue, cas particuliers, runtime, checklist, garde-fous). Le tenir à jour à chaque changement de schéma/comportement.
- Interface en **français**, code/identifiants/commentaires en **anglais** (les docs sont en français).

## État actuel (à tenir à jour)

- Pipeline complet fonctionnel : upload/collage → layout → encre → OCR (ONNX Web Worker) → parsing/validation → revue → JSON/CSV.
- Modèle `numeric` UltraFlash v1.3.0 : synthétique → fine-tune MotoGP 24 (499 crops) → fine-tune mixte MotoGP 24 + MotoGP 20 (830 crops, 40 % de réel, 1400 steps, `trainedOn: "synthetic-v1+real-v1+motogp20-v1"`, `realValExact 0.9976`, `valExact 0.9969`) ; modèle `names` toujours synthétique v1.0.0 (optionnel). Voir `training/README.md`.
- **Golden sets réels** : MotoGP 24 = 11 captures / **126 lignes** (`data/annotations/real/`) ; MotoGP 20 = 10 captures / **84 lignes** (`data/annotations/motogp20/`). Vérités locales ignorées par git ; `data/captures.txt` couvre MotoGP 24 (`check-data` OK).
- **Test réel Build 1.3.0** :
  - **MotoGP 24** : positions 100 %, numéros 100 %, résultat 100 %, meilleur tour 100 % → **126/126 (100 %)** lignes cœur, 0 erreur silencieuse ; pilote optionnel 85,7 % (18 écarts non bloquants).
  - **MotoGP 20** (10 captures, 84 lignes) : positions 100 %, résultat 100 %, meilleur tour 98,8 % (1 signalé, raw juste), numéros 88,1 % (74/74 badges de droite acceptés justes + 10/10 stickers P1 lus justes mais **toujours signalés** par politique) → **73/84 (86,9 %)** lignes cœur, **0 fausse acceptation critique** ; pilote optionnel 84,5 % (8 écarts). Avant fine-tune : 67/84 (79,8 %), meilleur tour 92,9 %, stickers P1 5/10.
  - **Plein écran** : les écrans de résultats MotoGP 24 complets sont acceptés depuis le Build 1.6.0 ; les images sans tableau (HUD, menu, décor) restent refusées proprement (`not_cropped_scoreboard` / `no_rows_detected`, 0 ligne).
  - ⚠️ Ancien fine-tune in-sample sur les captures recadrées : à confirmer sur de nouvelles captures MotoGP 20/24.
- **MotoGP 24 plein écran + fine-tune 1.6.0** : corpus local `data/crops/fullscreen_motogp24/` (14 captures, 130 lignes, 7 circuits × quali/course, échelles 0,50 et 1,03) → 14/14 layouts, **130/130 lignes cœur**, 0 fausse acceptation ; `bestLap` en `localOpen` rayon 5 = 130/130 crops exacts. `numeric` 1.6.0 : 1 641 crops réels (1 128 MotoGP 20 plein écran + 513 MotoGP 24 plein écran), 50 % synthétique, 500 steps, lr 1,5e-4, seed 42, checkpoint step 400 : exact réel 99,51 % (1 633/1 641), synthétique 100 %, ONNX 839 Ko (parité 8,6e-6) ; crop brut MotoGP 20 1 114 → 1 120/1 128, MotoGP 24 511 → 513/513 ; fixtures 62/62 inchangé, `names` inchangé v1.0.0. Outillage : `training/import_onnx.py` (ONNX → checkpoint PyTorch, parité vérifiée), `train.py --freeze-bn` (obligatoire pour checkpoint importé) / `--freeze-cnn`.
- **Moteur consensus (Build 1.5.0)** : `packages/core/src/consensus.ts` — les cellules déjà sûres gardent un passage unique ; celles qui seraient signalées (vide, confiance sous le seuil, format invalide) sont relues par modes d'encre alternatifs (5–6 par type) puis TTA élargie (`dx ±2`, `dy ±2`) sur les 2 meilleurs modes ; promotion seulement sur accord (≥ 2 modes forts/familles), format 3 décimales obligatoire pour les temps, abstention si deux groupes plausibles concurrents ; pilote non raffiné. Résultat corpus plein écran : champs à revoir hors sticker P1 **13 → 2**, **32/34 captures sans aucun champ à revoir**, 11 champs récupérés tous justes, 0 fausse acceptation ; latence Node moyenne 122 → 139 ms (max 376 ms). Poids `modelVersion` inchangés (1.3.0).
- **MotoGP 20 plein écran (Build 1.4.0)** : corpus local `data/crops/fullscreen_motogp20/` (34 captures : 17 circuits × quali/course, 295 lignes, formats PNG/JPG/WebP, hauteurs 468–1050 px, échelles 0,60–1,07) → **34/34 layouts**, lignes exactes, **0 fausse acceptation critique sur les positions** (261 lignes), **24/34 captures sans champ à revoir** hors sticker P1 avant consensus (32/34 après Build 1.5.0) ; Non suivi par git.
- **MotoGP 20 (Builds 1.3.0 / 1.4.0)** : layout deux zones détecté automatiquement (`layoutMotogp20.ts` + grille `motogp20Grid.ts`) — carte P1 à gauche (posée « 1 », sticker numéro custom, nom, temps/pole + meilleur tour) + liste P2+ à droite ; extraction d'encre dédiée par type de cellule (`motogp20InkOptions` : `localOpen`, `localMedian`, `polyFit`, `edgeInterp`, `autoContrast`, `badgeInsetFraction`). Le numéro P1 (sticker custom) est plafonné à 0,5 de confiance → jamais `ok`, `raw` conservé comme suggestion. Build 1.4.0 : échelle verticale des lignes corrigée (plus de double `× scale`), grille robuste (pitch/échelle adaptés à l'image, logos/HUD ignorés, 1re ligne colorée récupérée), arrêt des lignes sur contenu réel résultat/meilleur tour, `pos` en `edgeInterp + autoContrast`. Accepte les écrans MotoGP 20 complets non recadrés. Le garde-fou plein écran MotoGP 24 (`rowPitch > 0.2 × hauteur` → `not_cropped_scoreboard`) reste en place.
- **Calibration (Build 1.1.2)** : seuils par champ — `posConfidence 0.65`, `numberConfidence 0.60`, `resultConfidence 0.80`, `bestLapConfidence 0.80`, `nameConfidence 0.75`. Calés sur les 5 captures réelles + 6 fixtures synthétiques (in-sample : à reconfirmer sur d'autres captures). Tous > 0,5 pour que les réparations grammaire (confiance ≤ 0,5) restent toujours signalées.
- **Décodage contraint (Build 1.1.0)** : les colonnes numériques ont une grammaire de format (`grammar.ts`) ; seule une sortie gloutonne invalide est réparée par Viterbi contraint, et sa confiance conservatrice la maintient toujours `low_confidence` (ex. réel : `0:356` → `0:35.66`, toujours signalé).
- **Cohérence (Build 1.1.1)** : valeurs invraisemblables, best lap contradictoire/aberrant, écart > temps total, écarts non monotones (attribution spike/drop) et positions non croissantes rétrogradés en `low_confidence` (valeur retirée, `raw` conservé) — aucun nouveau signalement sur les captures réelles.
- **TTA adaptative (Build 1.1.3/1.2.0)** : seules les cellules numériques borderline (confiance entre `0,4 × seuil` et `seuil + 0,10`) reçoivent un batch de 2 passes décalées ±2 px ; accord unanime → **médiane** des confiances, désaccord → moyenne × (voix/total)² (< 0,60) donc signalé ; variante vide ignorée ; aucun appel supplémentaire sinon. Ex. réel : `usaGP_quali` P1 meilleur tour 0,389 → 0,977 (passes à 0,977/0,980).
- **Garde-fou qualité (Build 1.1.4)** : avant l'OCR, `rowPitch < 36 px` → `low_resolution` et gradient moyen par pixel d'encre `< 0,38` → `blurry` (non bloquant, conseil UI). Les 5 captures réelles + 6 fixtures passent (`rowPitch` 48–89,5, `sharpness` 0,472–0,665) ; demi-résolution / flou 2–3 px détectés.
- **Flux produit** : l'IA **propose** (champs critiques + pilote indicatif), l'humain **retouche quelques secondes** avant sauvegarde dans le site. Le principal gain attendu est la saisie des chronos/écarts (sinon ~20 min à la main).
- Les exemples et le guide de cadrage du site sont des images **synthétiques** temporaires (`apps/web/public/samples/`) ; les captures réelles sont dans `data/crops/motogp24/` (ignorées par git).
- Les données réelles sont ignorées par git (voir `.gitignore`) : ne jamais committer d'images de captures ni de résultats personnels.
- Prochaines pistes : nouvelles captures pour confirmer la généralisation (hors in-sample, MotoGP 20 et 24), fine-tune optionnel de `names` (pilote reste optionnel, quelques pseudos MotoGP 20 accented/mal lus), auto-crop plein écran **MotoGP 24** (les écrans MotoGP 20 complets sont déjà acceptés ; les autres plein écran restent refusés proprement).

## Carte des fichiers (où chercher quoi)

| Je veux… | Va voir… |
|---|---|
| Lancer / builder / tester | `package.json` (scripts), cette page section Commandes |
| Intégrer Hevy dans le site (contrat JSON, statuts, revue, runtime, checklist) | `INTEGRATION.md` |
| Modifier l'UI, un panneau, un bouton | `apps/web/src/components/` (un fichier = un composant) et `apps/web/src/styles/` |
| Modifier l'état de l'app / le cycle de vie | `apps/web/src/hooks/` (`useEngine.ts`, `useScoreboardSession.ts`), `apps/web/src/App.tsx` |
| Modifier l'upload, le presse-papiers, les exports | `apps/web/src/components/UploadPanel.tsx`, `apps/web/src/lib/export.ts` |
| Modifier la reconnaissance en navigateur | `apps/web/src/worker.ts`, `apps/web/src/lib/workerClient.ts`, `packages/ocr/src/onnx.ts` |
| Modifier la géométrie (lignes, colonnes, profil) | `packages/core/src/profile.ts`, `packages/core/src/layout.ts` (MotoGP 24 recadré), `packages/core/src/layoutMotogp24Fullscreen.ts` (MotoGP 24 plein écran + politique d'encre), `packages/core/src/layoutMotogp20.ts` (géométrie MotoGP 20, dispatch auto), `packages/core/src/motogp20Grid.ts` (grille/ancres MotoGP 20) (+ tests `layoutMotogp20.test.ts`, `layoutMotogp24Fullscreen.test.ts`) |
| Modifier l'extraction d'encre / normalisation | `packages/core/src/ink.ts` (+ miroir `training/ink.py` pour le mode par défaut ; modes MotoGP 20 TS-only) ; politique MotoGP 20 : `motogp20InkOptions` dans `layoutMotogp20.ts` |
| Modifier le parsing des temps/statuts | `packages/core/src/parse.ts` (+ tests `parse.test.ts`) |
| Modifier les grammaires de format (décodage contraint) | `packages/core/src/grammar.ts` (+ tests `grammar.test.ts`) — miroir de `parse.ts` |
| Modifier les règles de cohérence / revue | `packages/core/src/validate.ts`, `packages/core/src/pipeline.ts` |
| Modifier la TTA adaptative / le vote de confiance | `packages/core/src/tta.ts` (+ tests `tta.test.ts`) ; seuils dans `pipeline.ts` |
| Modifier le raffinement consensus / les modes de secours | `packages/core/src/consensus.ts` (+ tests `consensus.test.ts`) ; branché dans `pipeline.ts` |
| Modifier le garde-fou qualité d'entrée / les conseils UI | `packages/core/src/quality.ts` (+ tests `quality.test.ts`), `apps/web/src/lib/hints.ts`, `components/PreviewPanel.tsx` |
| Modifier le schéma JSON | `packages/core/src/types.ts` (+ README « Format JSON », `eval.ts`, tests) |
| Modifier les labels/hints de l'UI | `apps/web/src/lib/hints.ts`, `apps/web/src/lib/edits.ts`, `components/ScoreCell.tsx` |
| Modifier le décodage CTC / manifeste | `packages/ocr/src/ctc.ts`, `packages/ocr/src/onnx.ts` (+ tests `ctc.test.ts`) |
| Générer des données / entraîner | `training/` (voir tableau ci-dessous et `training/README.md`) |
| Exporter les crops réels pour le fine-tune | `tools/export-real-crops.ts` (`npm run export-real`) → `training/.cache/real-<task>.{json,bin}` |
| Fine-tune sur réel (dataset, mélange, validation) | `training/train.py` (`--init`, `--real-meta`, `--real-ratio`, `--real-val`, `--trained-on`, `--freeze-bn`, `--freeze-cnn`), `training/real_dataset.py`, `training/import_onnx.py` (ONNX → checkpoint PyTorch) |
| Évaluer / débugger une image en CLI | `tools/eval.ts`, `tools/run-image.ts`, `tools/node-io.ts` |
| Vérifier le manifeste de captures | `tools/check-captures.ts` ; spec dans `data/README.md` |
| Modèles livrés | `apps/web/public/models/` (`manifest.json`, `ultraflash-numeric.onnx`, `ultraflash-names.onnx`) |
| Fixtures de test / éval par défaut | `fixtures/synthetic/` (6 paires PNG+JSON, voir `fixtures/README.md`) |

### Packages / dossiers

```
apps/web/                 @hevy/web   Vite + React 19 + TS, worker, styles, public
packages/core/            @hevy/core  logique pure, zéro DOM (importable Node/navigateur)
packages/ocr/             @hevy/ocr   CTC + wrapper ONNX (interface OrtLike, web ou node)
training/                 Python/PyTorch : données synthétiques, modèles, entraînement, export
tools/                    CLI Node/tsx : eval, run-image, check-captures, copie runtime ORT
fixtures/synthetic/       Fixtures committées pour tests + eval par défaut
data/                     Zone de dépôt des vraies captures (images ignorées par git)
.github/workflows/ci.yml  typecheck + tests + build
```

### Packages core (ordre d'exécution)

`types.ts` → `image.ts` (utilitaires RGBA/histogrammes) → `layout.ts` → `ink.ts` → `pipeline.ts` (appelle `parse.ts` puis `validate.ts`) → `eval.ts` (métriques). `profile.ts` = constantes de géométrie. `index.ts` exporte tout.

### Training (ordre logique)

`charsets.py` (alphabets) + `textdata.py` (grammaire des chaînes) → `fonts.py` → `ink.py` → `render.py` → `synth_dataset.py` ; `synthetic_tables.py` + `generate_tables.py` pour les tableaux complets ; `model.py` → `train.py` → `export_onnx.py`. `runs/` et `.cache/` sont ignorés.

## Contrats de synchronisation (à ne jamais désynchroniser)

1. **Encre / normalisation** — `packages/core/src/ink.ts` ↔ `training/ink.py` :
   - `INK_FLOOR = 0.08`, `INK_RANGE = 0.92`, `INK_THRESHOLD = 0.2`, `BBOX_BORDER = 2`, `BBOX_BORDER_Y_FRACTION = 0.15`, `MIN_BBOX_WIDTH_FRACTION = 0.03`, `MIN_BBOX_HEIGHT_FRACTION = 0.12`
   - `INPUT_HEIGHT = 32`, largeurs `numeric = 192`, `names = 320`, `PAD_X = 4`, `PAD_Y = 2`
   - Toute modif d'un côté exige la même côté Python, la régénération des fixtures (`fixtures/README.md`), et le **ré-entraînement** des modèles (sinon la distribution d'entrée change).
   - Les modes de fond TS-only (`localOpen`, `localMedian`, `polyFit`, `edgeInterp`, `autoContrast`, `badgeInsetFraction`) ne servent qu'aux captures MotoGP 20 ; les crops réels exportés via `npm run export-real` embarquent déjà la transformation TS, donc pas de miroir Python requis. Le mode par défaut (MotoGP 24 / synthétique) reste identique à `training/ink.py`.
2. **Géométrie de référence** — `packages/core/src/profile.ts` ↔ `training/synthetic_tables.py` : unités « pixels de référence » à l'échelle 1 (table 1024 px, pas de ligne 64, largeur de badge 66, centre badge 116, offsets de colonnes). L'échelle horizontale d'inférence = `rowPitch / referenceRowPitch`.
3. **Charsets** — source unique : `training/charsets.py`. `train.py` les écrit dans `manifest.json` ; l'inférence les lit **depuis le manifeste** (index 0 = blank CTC, i+1 = `chars[i]`). Ne jamais coder un charset en dur côté TS.
4. **Fichiers modèles** — `ultraflash-numeric.onnx`, `ultraflash-names.onnx` ; chemins référencés par `manifest.json` et `training/train.py` (`MODEL_FILES`). Un modèle ré-entraîné doit garder la même largeur/hauteur ou le manifeste doit être mis à jour (le core vérifie la taille des crops).
5. **Schéma JSON** — `schema: 1` dans `packages/core/src/types.ts`. Un changement incompatible = Build majeure (`2.0.0`) + README + tests + `tools/eval.ts`.
6. **Identité / version** — `package.json`, `apps/web/src/lib/brand.ts` (`APP_VERSION`), `CHANGELOG.md` portent le **Build** applicatif ; `manifest.json.modelVersion` porte la version des **poids** du modèle (mise à jour par `train.py`, qui lit la version du `package.json` au moment de l'export). Un Build qui ne réentraîne pas les modèles ne change pas `modelVersion`.
7. **Grammaires de format** — `packages/core/src/grammar.ts` ↔ `packages/core/src/parse.ts` : toute évolution d'un format accepté par le parseur doit être répercutée dans la grammaire (et ses tests), sinon une sortie pourtant valide serait considérée invalide et « réparée » à tort. La grammaire ne doit jamais être plus stricte que le parseur.

## Règles métier / invariants

- **Jamais de chiffre inventé** : si la confiance est sous le seuil ou le format invalide, `status` n'est pas `ok` et `ms`/`value` restent `null` ; l'UI le signale dans `review.fields`. Le site ne doit **jamais** utiliser une valeur dont `status !== 'ok'`. Ne pas contourner.
- **Réparation grammaire** : le décodage contraint ne s'active que si la sortie gloutonne est invalide ; sa `confidence` (probabilité minimale des classes choisies sur toutes les frames) est ≤ 0,5 dès qu'il s'écarte de l'argmax, donc toujours sous les seuils par défaut (minimum 0,60) → `low_confidence`, jamais `ok`. Le `raw` réparé aide la retouche, il n'est pas une valeur fiable. Ne jamais descendre un seuil ≤ 0,5.
- **TTA adaptative** : déclenchée uniquement sur une cellule numérique borderline (`0,4 × seuil ≤ confiance < seuil + 0,10`), jamais sur le pilote, un texte vide ou une confiance trop basse ; 2 passes décalées ±2 px dans un même batch ; accord unanime → médiane des confiances (tolère une passe basse isolée) ; désaccord → moyenne × (voix/total)², toujours < 0,60 donc signalé ; variantes vides ignorées. Aucun appel OCR supplémentaire si aucune cellule n'est borderline.
- **Consensus (Build 1.5.0)** : ne s'applique qu'aux cellules hors pilote qui seraient signalées (confiance < seuil, texte vide, format invalide). Promotion uniquement si ≥ 2 modes forts d'accord (pos/number) ou ≥ 2 familles / ≥ 2 modes forts (temps/résultats), avec lecture complète 3 décimales obligatoire pour les temps ; deux groupes plausibles concurrents → abstention ; sinon la lecture d'origine est conservée. Jamais de remplacement du pilote, jamais de réécriture silencieuse. `report.raw` d'une cellule promue vient d'une lecture réelle ; la validation finale reste souveraine (outlier, monotonicité, etc.).
- **Plein écran / cadrage** : `layout.ts` rejette un pas de ligne `> 20 % × hauteur` (`not_cropped_scoreboard`) pour le layout MotoGP 24 recadré → `layout_not_found`, 0 ligne, export désactivé ; conseil de cadrage affiché. Le layout MotoGP 20 a son propre détecteur (auto) qui accepte les écrans MotoGP 20 complets (carte P1 + liste P2+, pitch/échelle variables, décor autour), avec contrôle de cohérence badge/pitch pour rejeter les tables MotoGP 24. Le layout MotoGP 24 plein écran (`layoutMotogp24Fullscreen.ts`) accepte les écrans complets (table à droite, pilote à gauche), avec grille par badges saturés + contenu résultat/meilleur tour ; `bestLap` y est extrait en `localOpen(5)`. Toute image sans tableau doit renvoyer `null`/refus propre (pas de lignes inventées).
- **MotoGP 20 P1 sticker** : le numéro P1 n'existe que sous forme de sticker custom → confiance plafonnée à `STICKER_MAX_CONFIDENCE = 0.5` dans `pipeline.ts`, donc toujours `low_confidence` (raw conservé pour la retouche), jamais `ok`. Les badges de droite (P2+) sont acceptés normalement (`badgeInsetFraction 0.14`).
- **Garde-fou qualité** : avant l'OCR, `rowPitch < 36 px` → `low_resolution`, gradient central moyen par pixel d'encre `< 0,38` → `blurry` (`MIN_ROW_PITCH_PX`, `MIN_SHARPNESS` dans `quality.ts`). Non bloquant : conseil UI uniquement, jamais un critère d'acceptation d'une valeur. Les captures réelles (MotoGP 24/20) et fixtures passent toutes.
- **Pilote = optionnel / indicatif** : `driver` reste dans le JSON (valeur, `raw`, confiance, `status`, `match`) mais ses doutes **ne sont pas** dans `review.fields` et ne bloquent jamais l'export. Le site retrouve le nom officiel via le **numéro** dans sa base ; le texte du pilote sert de bonus / départage (ex. deux pilotes avec le badge `4` : Tondisex et Latola).
- **Validité métier** : `review.fields` ne contient que les champs critiques (`pos`, `number`, `result`, `bestLap`). `review.needed === false` = tous les champs critiques sûrs et cohérents ; le pilote peut malgré tout être imparfait.
- **Doublons de numéros** : le numéro affiché n'est pas unique (cf. `4` pour deux pilotes) et peut différer de la page officielle (cf. Japon Venn/INUX/Zorreezy) ; ne jamais assumer que `numéro → pilote` est bijectif ni identique aux résultats officiels.
- `raw` est toujours conservé tel que lu (ou saisi).
- Confiances par défaut (`DEFAULT_THRESHOLDS` dans `pipeline.ts`) : positions `0.65`, numéros `0.60`, résultat `0.80`, meilleur tour `0.80`, noms `0.75` ; calées sur le golden set réel initial + fixtures, validées sur 11 captures MotoGP 24 + 10 MotoGP 20. Tous > 0,5 (plafond des réparations grammaire et du sticker P1 MotoGP 20).
- `bestLap.fastestVisible` = minimum des meilleurs tours valides **parmi les lignes visibles** (jamais prétendre au global sur un crop partiel).
- Colonnes : `pos` (1..30), `number` (1–3 chiffres, chaîne), `driver` (texte), `result` (`time` | `gap` | `lap_gap` | `status`), `bestLap` (`ok` | `no_lap`). `NC`, `DNF`, `DNS`, `DSQ`, `RET`, `OUT`, `WD`, placeholders `--:--.---`.
- Validation / cohérence : positions strictement croissantes (pas de cascade si une ligne intermédiaire est douteuse), écarts non décroissants (un pic isolé est rétrogradé sans entraîner ses voisins), time `< 20 s` invraisemblable, best lap hors `[20 s, 10 min]`, best lap > temps de course (hors qualifs), best lap à ±25 % de la médiane du crop (≥3 tours valides), écart > temps absolu du crop → **rétrogradation** `low_confidence` (valeur/`ms` à `null`, `raw` conservé, raison dans `review.fields`). Jamais de réécriture. `position_gap` reste un signalement sans rétrogradation. La relation `écart ≈ bestLap − pole` en qualifs (réelle en jeu) n'est pas encore exploitée : le générateur synthétique ne la modélise pas.
- Roster (optionnel, `options.roster`) : fuzzy matching seulement pour candidats uniques, noms assez longs, distance bornée ; jamais de réécriture silencieuse (`raw` conservé, `match` documenté).
- **100 % client** : aucun appel réseau hors fichiers statiques (`models/`, `ort/`, `samples/`). Pas de LLM/VLM au runtime, pas d'OpenCV.js.
- `Vercel Hobby` = usage non commercial ; le projet n'utilise aucune fonction serverless.

## Commandes utiles

```bash
npm run dev / build / preview
npm test                  # 100 tests (Vitest)
npm run typecheck
npm run eval              # fixtures/synthetic ; affiche aussi « Core rows exact » (pilote ignoré)
npm run eval -- --dataset data/annotations/real --verbose      # MotoGP 24 (11 captures / 126 lignes)
npm run eval -- --dataset data/annotations/motogp20 --verbose  # MotoGP 20 (10 captures / 84 lignes)
npm run export-real -- --task numeric --dataset data/annotations/motogp20 --out training/.cache/motogp20-numeric
npm run run-image -- <image> --session race --debug
npm run check-data        # valide data/captures.txt
npm run copy-ort
python training/generate_tables.py --count N --seed S --out <dir>
python training/train.py --task numeric|names --steps N ...
python -m py_compile training/*.py
```

Windows : si `npm` est bloqué par PowerShell, utiliser `npm.cmd`. Le runtime ORT Web est copié dans `apps/web/public/ort/` (généré, ignoré par git) par `predev`/`prebuild`.

## Processus de Build / commit

- Numéroter les commits : **`Build X.Y.Z — résumé court`**.
  - `Z` (patch) : correction, doc, refactor sans changement de comportement.
  - `Y` (mineure) : nouvelle fonctionnalité compatible (ex. fine-tune sur données réelles, nouveau champ optionnel).
  - `X` (majeure) : rupture (schéma JSON, architecture, profil de layout incompatible).
- Avant chaque commit : `npm run typecheck`, `npm test`, `npm run build` doivent passer ; si les modèles ont changé, `npm run eval` + test navigateur. Mettre à jour `CHANGELOG.md` (+ version dans les fichiers listés plus haut).
- **Committer en local, ne jamais `push`** : c'est l'utilisateur qui push (repo `ryno57/Hevy-UltraFlash`).
- Utiliser `git status` avant de committer ; ne jamais ajouter `data/crops/**` (images réelles), `dist/`, `ort/`, `runs/`, `.cache/`.
- Un lot = un commit. Éviter les commits fourre-tout.

## Conventions de code

- Un fichier = une responsabilité, viser ≤ ~200 lignes ; si un composant grossit, extraire dans `components/`, `hooks/` ou `lib/`.
- TS strict, pas de `any` non justifié ; imports par package (`@hevy/core`, `@hevy/ocr`), pas de chemins relatifs entre packages.
- Composants React : props typées, pas de logique métier lourde (hooks/lib), chaînes UI centralisées dans `lib/hints.ts` quand elles sont réutilisées.
- CSS : tokens dans `styles/tokens.css`, un fichier par zone (`base`, `layout`, `upload-preview`, `guide`, `results`, `table`, `states`, `responsive`) ; noms de classes parlants.
- Python : `from __future__ import annotations`, type hints, pas de chemins absolus ; constantes de contrat en tête de module.
- Tests : co-localisés (`*.test.ts`), fixtures dans `fixtures/synthetic/`. Toute correction de bug mérite un test.

## Pièges connus (vécus)

- **Vraies captures** : les lignes sont semi-transparentes sur un décor 3D et la ligne joueur est un dégradé rouge → **jamais** une couleur de fond unique par ligne. L'encre se calcule avec une **médiane par colonne** sur la hauteur de la ligne (`estimateColumnBackgrounds`). Les séparateurs/la ligne suivante débordent en haut/bas de cellule : le bbox ignore 15 % en haut/bas + les composantes trop petites. Frontière `result`/`bestLap` à 626 unités de référence (sinon le dernier chiffre du résultat déborde dans le crop du meilleur tour).
- **Badges réels** : la cellule badge est majoritairement remplie par le badge, donc un fond par colonne dans la cellule donnerait la couleur du badge. Le fond est estimé par deux bandes étroites **à gauche et à droite hors cellule**, interpolées ; le badge est la **plus grande composante connexe** (les filets/la ligne suivante sont des composantes séparées), puis inset 16 % avant de prendre la couleur du corps comme fond du texte. Ne pas revenir à un simple seuil sur le fond de ligne (échec sur ligne joueur rouge).
- **Qualifs** : la ligne pole n'a pas de valeur dans la colonne résultat (case vide). Autorisé seulement si `session === 'quali' && pos === 1` (validator + `evaluateScoreboard`) ; sinon une case vide reste suspecte.
- Le seuil de détection du badge (distance 45) échoue si un badge rouge est dessiné sur la ligne joueur rouge : **le générateur évite ce cas** ; ne pas le réintroduire.
- L'ancienne astuce « inset 6 % x / 8 % y du bestLap » et l'ancienne isolation de badge « projections ≥ 35 % » ne sont plus utilisées : la médiane par colonne + la plus grande composante connexe les remplacent (les garder en tête seulement comme historique).
- Les bordures de cellules contiennent parfois un filet de séparateur : `BBOX_BORDER = 2` (et la marge verticale de 15 %) les ignorent pour le bbox.
- Ne pas déduire les numéros de badge des pages de résultats officielles : sur les captures Japon, la page Lote League affiche 30/78/89 pour Venn/INUX/Zorreezy alors que l'écran montre 1/21/86. La vérité d'entraînement suit **l'image**.
- Les erreurs de layout ne doivent pas lever : renvoyer `review.fields` avec `row: -1, reason: 'layout_not_found'`.
- Le charset contient des accents et `♥`/`▲` : écrire le manifeste en UTF-8, ne pas le relire avec un encodage Windows ANSI (utiliser Node/Python `utf-8`).
- Les modèles sont lus avec `?v=<updatedAt>` pour éviter un cache périmé après réentraînement ; le manifeste est fetché en `no-cache`.

## Prochaines étapes (feuille de route)

1. Réception des captures réelles + `data/captures.txt` (et snapshots de résultats si dispo).
2. Alignement avec les résultats officiels, golden set réel, mesure des métriques réelles (`npm run eval -- --dataset ...`).
3. Calibration du profil de layout / des seuils de confiance sur captures réelles.
4. Fine-tune des deux CRNN (+ crops réels vérifiés), puis Build mineure et mise à jour du manifeste.
5. Optionnel : détection auto du crop, fallback API/CLI Node, profils multi-jeux.
