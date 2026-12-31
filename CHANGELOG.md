# Changelog

Toutes les évolutions notables sont listées ici. Format des commits : `Build X.Y.Z — résumé`.

## Build 1.6.0 — 2026-12-31

### Écrans MotoGP 24 complets + UltraFlash numérique 1.6.0 (fine-tune nouveaux écrans)

- **MotoGP 24 plein écran accepté** (`layoutMotogp24Fullscreen.ts`) : détection de la table à droite (carte pilote à gauche ignorée) par colonne de badges saturés + grille de lignes (peigne robuste aux badges manquants/gris, ligne P1 surlignée en rouge), contenu vérifié dans les zones résultat/meilleur tour ; la ligne pole à résultat vide et les positions avec trou d'affichage (ex. 1..5 puis 7,8) sont conservées telles quelles. `detectLayout` bascule sur ce détecteur quand le détecteur recadré échoue. Colonnes = profil MotoGP 24 par défaut (mêmes offsets relatifs au centre de badge et au pitch, échelle 0,50 ou 1,03 sur le corpus).
- **Politique d'encre MotoGP 24 plein écran** : `bestLap` en `localOpen` (rayon 5) au lieu du fond médian par colonne — les tuiles de meilleur tour sur ligne surlignée sont lues **130/130 exactes** (avant : 4 erreurs acceptées + des rejets sur les 14 captures). Les autres colonnes gardent la politique par défaut (déjà 100 % exactes).
- **Environnement d'entraînement créé** : Python 3.12 + PyTorch CPU + dépendances `training/requirements.txt` installés ; `training/import_onnx.py` réimporte les poids ONNX livrés (1.3.0) dans des checkpoints PyTorch (parité max 8,2e-5 numeric / 1,7e-4 names) pour repartir du modèle existant sans ancien `.pt`.
- **Fine-tune `numeric` 1.6.0 sur les nouveaux écrans des deux jeux** : annotations locales des 34 captures plein écran MotoGP 20 (295 lignes) + 14 captures MotoGP 24 plein écran (130 lignes) ; **1 641 crops numériques réels exportés** (1 128 MotoGP 20 + 513 MotoGP 24) avec la politique d'encre d'inférence ; mélange 50 % réel / 50 % synthétique, reprise du checkpoint importé 1.3.0, BatchNorm gelée (`--freeze-bn`), 500 steps, batch 32, lr 1,5e-4, seed 42 ; meilleur checkpoint step 400 : **exact réel 99,51 % (1 633/1 641)**, exact synthétique 100 % ; export `ultraflash-numeric.onnx` 839 Ko (parité ONNX 8,6e-6), `manifest.modelVersion` **1.6.0**, `trainedOn: synthetic-v1+real-v1+motogp20-v1+fullscreen-m20-v1+fullscreen-m24-v1`.
- **Effet du fine-tune (exact crop brut)** : MotoGP 20 1 114 → **1 120/1 128** (positions 294/294, numéros 261/261, résultats 278/278, meilleurs tours 287/295) ; MotoGP 24 511 → **513/513** (100 %). `names` reste synthétique v1.0.0 (pilote optionnel).
- **Bout en bout** : fixtures synthétiques **62/62 (100 %)** inchangé ; MotoGP 24 plein écran **130/130 lignes cœur** (100 %, 0 fausse acceptation) ; MotoGP 20 plein écran 259/295 lignes cœur comptées (numéros P1 volontairement sans vérité — stickers ; positions 99,7 %, résultats 100 %, meilleurs tours 99,7 %, 0 fausse acceptation, seuls 2 signalements légitimes : position illisible et outlier écran). Latence moyenne ~90 ms (MotoGP 24 plein écran) / ~133 ms (MotoGP 20 plein écran) sur Node.
- **Outillage** : `training/train.py` gagne `--freeze-bn` (BatchNorm identité des poids importés ONNX) et `--freeze-cnn` (option) ; `tools/export-real-crops.ts` applique la politique plein écran MotoGP 24.
- **Tests** : **100 tests** (+3 `layoutMotogp24Fullscreen.test.ts` : détection table/badges, ligne au badge manquant, politique d'encre). Docs mises à jour (`README`, `AGENTS`, `INTEGRATION`, `training/README`, `data/README`).

## Build 1.5.0 — 2026-12-31

### Raffinement par consensus des cellules incertaines (moteur)

- **Nouveau module `packages/core/src/consensus.ts`** appelé par `recognizeScoreboard` après la TTA adaptative. Les cellules déjà sûres gardent leur passage unique ; celles qui seraient signalées (vide, confiance sous le seuil, format invalide) sont relues avec des extractions de fond alternatives (5–6 modes selon le type : `localOpen`, `edgeInterp`, `columnMedian`, `localMedian`, `badgeInset…`), puis — si toujours non résolues — avec une TTA élargie (`dx ±2`, `dy ±2`) sur les 2 meilleurs modes. Appels OCR groupés par tâche (`numeric`), jamais sur les cellules sûres.
- **Promotion uniquement sur consensus** : positions/numéros = ≥ 2 modes d'extraction forts d'accord ; résultats/meilleurs tours = ≥ 2 familles d'extraction ou ≥ 2 modes forts d'accord ; groupement sémantique des temps (`01:52.92` ≡ `01:52.920`, l'affichage préfère la forme complète à 3 décimales). Un temps promu doit avoir une lecture complète à **3 décimales** (un crop tronqué `01:24.59` n'est jamais promu) ; abstention si aucun groupe ne convient ou si deux groupes plausibles concurrents existent. Le pilote (optionnel) reste hors consensus.
- **Résultats sur le corpus plein écran MotoGP 20** (34 captures, 295 lignes) : champs à revoir hors sticker P1 **13 → 2** (captures concernées 10 → 2) ; **32/34 captures sans aucun champ à revoir** hors sticker P1 (toujours `low_confidence` par politique) ; **11 champs récupérés, tous justes** (positions, numéros, meilleurs tours), **0 fausse acceptation**. Restent 2 signalements légitimes : `AusGP Quali` P9 position illisible (chiffre absent sur fond clair) et `CatalanGP Race` P7 meilleur tour `01:01.375` aberrant à l'écran (outlier volontairement signalé par la validation).
- **Latence (Node CPU, corpus plein écran)** : moyenne **122 → 139 ms**, max **194 → 376 ms** ; aucune cellule incertaine = aucun appel supplémentaire. Compatible avec l'enveloppe 1–2 s navigateur.
- **Tests** : **97 tests** (+10 : `consensus.test.ts` parsing/promotion/format/conflit ; `pipeline.test.ts` promotion sur accord et abstention sur désaccord). `npm run eval` fixtures inchangé (62/62 lignes cœur). Aucun réentraînement : `manifest.modelVersion` reste **1.3.0** (`UltraFlash 1.3.0`).
- Docs (`README.md`, `INTEGRATION.md`, `AGENTS.md`, `data/README.md`) mises à jour (étage consensus, chiffres du corpus, 97 tests).

## Build 1.4.0 — 2026-12-31

### Écrans de résultats MotoGP 20 complets (non recadrés) + correctifs de layout

- **Plein écran / non recadré MotoGP 20 accepté** : les écrans de résultats complets (carte P1 à gauche + liste P2+ à droite + décor/drapeaux/écuries) passent désormais par le détecteur MotoGP 20 sans recadrage manuel. Corpus local `data/crops/fullscreen_motogp20/` (hors git) : 34 captures (17 circuits × quali/course, PNG/JPG/WebP, hauteurs 468–1050 px, échelles 0,60–1,07), **295 lignes** → **34/34 layouts détectés**, lignes exactes, **0 fausse acceptation critique sur les positions** (261 lignes), **24/34 captures sans aucun champ à revoir** hors sticker P1 (toujours `low_confidence` par politique) ; 13 champs signalés sur les 10 autres captures (jamais auto-acceptés).
- **Bug d'échelle verticale corrigé** (`layoutMotogp20.ts`) : les boîtes des lignes de la liste étaient multipliées par `scale` une seconde fois (cellules décalées dès que le pitch ≠ 61,3 px : British GP, Qatar quali, Valence course…).
- **Grille MotoGP 20 robuste** (extraite dans `motogp20Grid.ts`) : pitch recherché dans une plage adaptée à la hauteur d'image (36–66 px sur le corpus, au lieu de 45–78 px fixes), ajustement de peigne avec tolérance aux centres aberrants (logos/HUD, en-têtes) puis raffinement moindres carrés, gestion de l'alias de demi-pitch, arrêt des lignes sur contenu réel résultat + meilleur tour (fini les lignes fantômes après la liste), récupération de la 1re ligne quand son nom est coloré (pas de bande blanche, ex. Malaisie course), extension vers le haut protégée par une ancre badge.
- **Positions MotoGP 20** : extraction en `edgeInterp + autoContrast` (au lieu de `polyFit`) — sur les 261 lignes du corpus plein écran : 258 exactes, **0 fausse acceptation** (contre 250 exactes / 3 fausses acceptations).
- **UI / contrat** : libellé `not_cropped_scoreboard` mis à jour ; `INTEGRATION.md` §4.3, README, AGENTS et `data/README.md` précisent que les écrans MotoGP 20 complets sont acceptés, tandis que les captures sans tableau (dont plein écran **MotoGP 24**) restent refusées proprement (`layout.ok === false`, 0 ligne).
- **Tests** : 87 tests (+6 `layoutMotogp20.test.ts` : échelles 0,6/0,78/1,15 et pitch < 45 px, en-tête/logo ignorés, 1re ligne colorée, scène sans tableau) ; `inkModes.test.ts` mis à jour.
- Aucun réentraînement : `manifest.json.modelVersion` reste **1.3.0** (`UltraFlash 1.3.0`).

## Build 1.3.1 — 2026-12-26

### Documentation d'intégration pour le site consommateur

- **`INTEGRATION.md`** : nouveau contrat de référence pour l'agent IA / dev du site qui consomme Hevy — ce que l'IA est (CRNN BiGRU+CTC + pipeline déterministe, pas de LLM/VLM) et n'est pas, JSON `schema: 1` champ par champ, signification des statuts, prédicats « valeur utilisable », codes `review.fields`, parcours recommandé (propose → revue → enregistre), cas particuliers (session/pole vide en qualifs, sticker P1 MotoGP 20 toujours signalé, refus plein écran, qualité, `no_lap`, `fastestVisible`, numéros dupliqués, CSV), intégration runtime navigateur/Node, checklist d'acceptation et garde-fous à ne jamais contourner.
- **`README.md`** : lien vers `INTEGRATION.md` en tête et dans la section « Intégration côté site » + arborescence.
- **`AGENTS.md`** : Build 1.3.1, rappel du contrat pour l'agent du site dans la carte des fichiers.
- Aucun changement de code, de comportement ni de modèle (`modelVersion` reste **1.3.0**, `UltraFlash 1.3.0`).

## Build 1.3.0 — 2026-12-26

### Support MotoGP 20 + fine-tune numérique mixte (UltraFlash 1.3.0)

- **Nouveau détecteur de layout MotoGP 20** (`packages/core/src/layoutMotogp20.ts`, dispatch auto dans `detectLayout`) :
  - deux zones : carte **P1 à gauche** (grand « 1 », sticker numéro custom, nom, temps de course ou « POLE POSITION » + meilleur tour) et **liste P2+ à droite** (position, badge coloré, nom, écart/NC, meilleur tour, drapeau, écurie) ;
  - grille des lignes calée sur les noms blancs + validation par contenu dans la zone résultat/meilleur tour ; colonne badge détectée par saturation ; colonnes et carte P1 positionnées relativement au centre de badge et au pas de ligne (échelle adaptative) ;
  - `LayoutResult.game` (`motogp20` / `motogp24`), option `PipelineOptions.game`.
- **Extraction d'encre adaptée MotoGP 20** (`ink.ts`, `motogp20InkOptions`) : fonds par ouverture locale (`localOpen`), médiane séparable (`localMedian`), surface quadratique ajustée sur les bandes haut/bas (`polyFit`), étirement de contraste des cellules très pâles (`autoContrast`), inset de badge ajustable (`badgeInsetFraction` 0,14). Le mode par défaut MotoGP 24 reste inchangé.
- **P1 MotoGP 20** : numéro uniquement sous forme de **sticker custom** → extraction sans isolation badge et **confiance plafonnée à 0,5** : jamais auto-accepté (`low_confidence`, `raw` conservé comme suggestion) ; le fine-tune lit désormais les 10 stickers justes en brut.
- **Garde-fou plein écran** : un layout dont le pas de ligne dépasse 20 % de la hauteur est rejeté (`not_cropped_scoreboard`) ; les 6 captures plein écran fournies sont refusées proprement (0 ligne, export désactivé, conseil de cadrage affiché). Un test unitaire verrouille la règle.
- **Golden set MotoGP 20** : 10 captures (Autriche, Tchéquie, Allemagne, Saint-Marin, Valence — quali + course), **84 lignes**, vérité lue sur l'écran dans `data/annotations/motogp20/` (ignorée par git). Avant fine-tune : 67/84 (79,8 %) lignes cœur, meilleur tour 92,9 %, stickers P1 5/10.
- **Fine-tune `numeric` v1.3.0** : jeu réel combiné **830 crops** (499 MotoGP 24 + 331 MotoGP 20), 40 % de réel / 60 % de synthétique, 1400 steps depuis le checkpoint v1.2.0, batch 32, lr `3e-4`, seed 23. `ultraflash-numeric.onnx` 839 Ko (parité 5,7e-6) ; manifeste : `modelVersion: "1.3.0"`, `trainedOn: "synthetic-v1+real-v1+motogp20-v1"`, `valExact 0.9969` (synthétique), `realValExact 0.9976` (830 crops). `names` inchangé (v1.0.0, optionnel).
- **Résultats MotoGP 20 (84 lignes)** : positions 100 %, résultat 100 %, meilleur tour **98,8 %** (1 abstention, raw correct), numéros **88,1 %** (74/74 badges de droite acceptés justes + 10/10 stickers P1 lus justes mais volontairement signalés) → **73/84 (86,9 %) lignes cœur exactes**, **0 fausse acceptation critique**. Pilote optionnel 84,5 % (8 écarts non bloquants).
- **Non-régression MotoGP 24 / synthétique** : MotoGP 24 **126/126 (100 %)** lignes cœur, synthétique **62/62 (100 %)** ; 0 fausse acceptation.
- **Tests** : 81 tests (`layout.test.ts` garde-fou plein écran, `inkModes.test.ts` modes de fond/autoContrast/politique MotoGP 20).
- ⚠️ Fine-tune in-sample sur ces captures (même réserve que le Build 1.2.0) : à confirmer sur de nouvelles captures MotoGP 20/24.

## Build 1.2.1 — 2026-12-26

### Dossiers de dépôt pour les prochaines captures

- `data/crops/motogp20/` : captures **MotoGP 20 recadrées** (test de généralisation hors MotoGP 24) — README de dépôt ajouté.
- `data/crops/fullscreen/` : captures **plein écran non recadrées** (test de refus propre / futur auto-crop) — README de dépôt ajouté ; hors golden set et hors entraînement.
- `data/README.md` : arborescence et consignes mises à jour ; rappel que la vérité terrain est relue **sur l'écran** (pas de saisie manuelle nécessaire).
- Aucun changement de code ni de modèle (`modelVersion` reste 1.2.0).

## Build 1.2.0 — 2026-12-26

### Golden set réel étendu + fine-tune du modèle numérique (UltraFlash 1.2.0)

- **Golden set réel** : 11 captures MotoGP 24 (Japon, Thaïlande, USA/Indianapolis, Portugal/Portimao, Tchéquie/Brno), **126 lignes** ; vérité locale dans `data/annotations/real/` (ignorée par git), `data/captures.txt` reformaté et validé par `npm run check-data`. Divergences écran/officiel notées : badges 86/2 partagés, NC à partir de P8 (USA course), P7 tchèque = 27.
- **Outillage fine-tune** :
  - `tools/export-real-crops.ts` + `npm run export-real` : extrait les crops normalisés (mêmes prétraitements que l'inférence TS) avec labels depuis la vérité, en `.json` + `.bin` (filtres `--exclude` / `--only` pour splits train/validation) ;
  - `training/real_dataset.py` : `RealCropDataset` (augmentation d'encre légère) + `MixedCropDataset` (mélange synthétique/réel) ;
  - `training/train.py` : `--init`, `--real-meta`, `--real-ratio`, `--real-val`, `--trained-on` ; sélection du meilleur checkpoint sur `(exact réel, exact synthétique)`, `realValExact` dans le manifeste.
- **Fine-tune `numeric` v1.2.0** : repris du `best.pt` synthétique (step 2400), 499 crops réels, 35 % de réel / 65 % de synthétique, 1200 steps, batch 32, lr `3e-4`, seed 11. `ultraflash-numeric.onnx` (839 Ko, parité ONNX 6,1e-6) ; manifeste : `modelVersion: "1.2.0"`, `trainedOn: "synthetic-v1+real-v1"`, `valExact 1.0` (synthétique), `realValExact 0.998`. `ultraflash-names.onnx` inchangé (v1.0.0, optionnel).
- **TTA adaptative ajustée** : plancher abaissé à `0,4 × seuil` (avant 0,5) et, en accord unanime, confiance = **médiane** des passes (avant moyenne) — une lecture sensible à l'alignement ne veto plus des passes concordantes. Le meilleur tour `usaGP_quali` P1, désormais lu `01:33.414` à 0,389, est confirmé par les passes ±2 px (0,977 / 0,980) → accepté à 0,977.
- **Résultats réels (126 lignes)** : positions 100 %, numéros 100 %, résultat/écart/statut 100 %, meilleur tour 100 % (avant fine-tune : 124/126, 2 chronos douteux) → **126/126 (100 %) lignes cœur exactes**, **0 fausse acceptation**, **0 point critique à revoir**. Pilote optionnel 85,7 % (18 écarts, non bloquants).
- **Synthétique** inchangé : 62/62 (100 %) lignes cœur.
- **Honnêteté** : fine-tune final = in-sample sur les 11 captures. Essai 8 captures d'entraînement / 3 de validation : exact 98,59 % → 98,59 % (CER 2,18 % → 2,02 %), les 2 crops difficiles n'étant corrigés qu'une fois vus → à confirmer sur de nouvelles captures.
- **Tests** : 77 tests (TTA mis à jour : plancher 40 %, médiane sur accord unanime).

## Build 1.1.4 — 2026-12-26

### Bloc 5 — Garde-fou qualité d'entrée

- **Nouveau module `packages/core/src/quality.ts`** (exécuté dans le pipeline après l'encre et **avant l'OCR**) :
  - **résolution** : `rowPitch < 36 px` → `low_resolution` (les lignes font quelques pixels de haut, le crop 32 px n'est que de l'agrandissement flou) ;
  - **netteté** : gradient central moyen par pixel d'encre sur les crops numériques normalisés `< 0,38` → `blurry`.
- `PipelineResult.quality` (`ok`, `issues`, `rowPitch`, `sharpness`, `null` si layout échoue) ; non bloquant — c'est un conseil, jamais un critère d'acceptation d'une valeur.
- **UI** (`hints.ts` / `PreviewPanel.tsx`) : les codes de layout (`badge_fallback`, `irregular_row_pitch`, `suspicious_scale`, `no_rows_detected`, `image_too_small`) et de qualité sont traduits en **conseils de cadrage en français** dans l'aperçu (« Qualité d'image à vérifier : … ») au lieu des codes bruts. `run-image --debug` inclut `quality`.
- **Calibration** : les 11 images de référence (5 captures réelles + 6 fixtures) passent toutes — `rowPitch` 48–89,5 px, `sharpness` 0,472–0,665. Dégradations testées : demi-résolution → `low_resolution` (`rowPitch` 32) ; flou 2 px → `blurry` (0,367) ; flou 3 px → `blurry` (0,207).
- **Mesures OCR** inchangées : réel 59/60 (98,3 %), synthétique 62/62 (100 %).
- **Tests** : 77 tests (`quality.test.ts` : gradient, image nette, demi-résolution, flou).

## Build 1.1.3 — 2026-12-26

### Bloc 4 — TTA adaptative sur les cellules douteuses

- **Nouveau module `packages/core/src/tta.ts`** : test-time augmentation adaptative pour les seules cellules numériques **borderline** (confiance entre `0,5 × seuil` et `seuil + 0,10` ; jamais le pilote, une cellule vide ou une lecture désespérée). Les cellules sûres restent en une passe → **aucun appel OCR supplémentaire** quand rien n'est borderline.
- **Deux passes décalées ±2 px** (le jitter horizontal vu à l'entraînement) en **un seul batch** supplémentaire, puis vote : accord unanime → confiance = moyenne des passes (peut lever un doute) ; désaccord → confiance = moyenne × (voix/total)², toujours < 0,60 donc cellule signalée ; variantes vides ignorées ; jamais de valeur inventée.
- **Exemple réel** : `JapaneGP_race.png` ligne 6, badge `86` à 0,628 → les deux passes décalées lisent `86` à ~1,00 → confiance **0,876**, acceptée (et juste).
- **Mesures** : réel inchangé — **59/60 (98,3 %)** lignes cœur, 0 fausse acceptation ; synthétique inchangé — 62/62 ; latence quasi inchangée (une seule cellule déclenchée sur les 5 captures).
- **Tests** : 73 tests (`tta.test.ts` : déclenchement, décalage, vote/accord/désaccord, lot unique ; + test pipeline de bout en bout).

## Build 1.1.2 — 2026-12-26

### Bloc 3 — Calibration des seuils de confiance par champ

- **Seuils par champ** (`DEFAULT_THRESHOLDS` dans `packages/core/src/pipeline.ts` ; `DetectionThresholds` porte désormais `posConfidence`, `numberConfidence`, `resultConfidence`, `bestLapConfidence`, `nameConfidence`) :
  - positions **0,65** (les chiffres isolés corrects descendaient à 0,670) ;
  - numéros de badge **0,60** (les 5 badges corrects signalés étaient à 0,628–0,777, souvent sur la ligne joueur rouge) ;
  - résultat/écart **0,80** et meilleur tour **0,80** (les lectures correctes restaient ≥ 0,90 → conservateur) ;
  - noms **0,75** (inchangé, optionnel).
- **Garde-fou grammaire** : tous les seuils restent > 0,5, plafond de confiance d'une réparation grammaire (Build 1.1.0) → une valeur réparée n'est jamais auto-acceptée. Test dédié.
- **Mesures** (calibration faite sur ces mêmes données — in-sample, à reconfirmer sur d'autres captures) :
  - **Réel** : **59/60 (98,3 %)** lignes cœur exactes (vs 54/60) ; numéros 100 % corrects (les 5 badges précédemment signalés sont acceptés justes), position 100 %, résultat 100 %, meilleur tour 98,3 % (le seul chrono douteux reste signalé) ; **0 fausse acceptation**.
  - **Synthétique (6 fixtures, 62 lignes)** : **62/62 (100 %)** lignes cœur exactes (vs 59/62) ; positions 100 % ; 61/62 tous champs (seul écart : pilote optionnel `__sa` → `__Sa`).
- **UI** : l'écran vide affiche les seuils par champ (badges, positions, chronos, noms).
- **Tests** : 64 tests (seuils par champ appliqués, plancher > 0,5).

## Build 1.1.1 — 2026-12-26

### Bloc 2 — Cohérence inter-champs / inter-lignes

- **Rétrogradation sans réécriture** : une cellule qui contredit les règles n'est plus seulement signalée — elle passe `low_confidence`, sa valeur (`value`/`ms`) est retirée et son `raw` est conservé ; `review.fields` reçoit la raison. Les règles existantes (`time < 20 s`, `gap > 1 h`, `bestLap` hors `[20 s, 10 min]`) rétrogradent désormais aussi (avant : signalement seul, valeur encore `ok`).
- **Nouvelles règles de cohérence** :
  - `bestLap ≤ temps de course` sur la même ligne (hors qualifs, où la pole peut afficher un temps absolu) → `result_before_bestLap` / `bestLap_after_result` ;
  - best lap aberrant vs la **médiane du crop** (≥ 3 tours valides, ± 25 %) → `bestLap_outlier` (garde-fou contre les lectures de chiffres folles) ;
  - écart supérieur au temps absolu présent dans le crop → `gap_exceeds_time` ;
  - monotonie des écarts avec **attribution spike vs drop** : un pic isolé est rétrogradé sans entraîner ses voisins corrects → `gap_not_monotonic` ;
  - position non strictement croissante → `pos` rétrogradée (`position_not_increasing`) ; un simple `position_gap` (ligne manquante) reste un signalement sans rétrogradation.
- **Mesures** : réel inchangé — **54/60 (90 %)** lignes cœur, **0 fausse acceptation**, **aucun nouveau signalement** sur les 5 captures ; synthétique inchangé — 59/62 (95,2 %).
- **Limite connue** : la relation `écart = bestLap − bestLap pole` en qualifications (vraie sur MotoGP 24) n'est pas modélisée par le générateur synthétique actuel ; elle sera ajoutée avec le réalisme synthétique pour ne pas pénaliser les fixtures.
- **Tests** : 62 tests (règles de cohérence, rétrogradations, attribution spike/drop, non-régression qualifs).

## Build 1.1.0 — 2026-12-26

### Bloc 1 — Décodage CTC contraint par grammaire de champ

- **Grammaires de format** (`packages/core/src/grammar.ts`, miroir des règles de `parse.ts`) par colonne numérique : position et numéro = chiffres bornés ; résultat = temps (`m:ss.mmm`, `h:mm:ss.mmm`), écarts (`+s.mmm`, `+m:ss.mmm`), `+N LAP(S)`, statuts (`NC`, `DNF`, `DNS`, `DSQ`, `DQ`, `RET`, `OUT`, `WD`), placeholders ; meilleur tour = temps ou placeholder. Le pilote reste en texte libre (pas de grammaire).
- **Décodage Viterbi CTC contraint** (`decodeCtcConstrained` dans `packages/ocr/src/ctc.ts`) : si — et seulement si — la sortie gloutonne est **invalide** pour la grammaire de sa colonne, on recherche le meilleur chemin dont la chaîne repliée est valide (`isPrefix` / `isAccepted`), faisceau 32. Aucun chemin valide ⇒ repli sur le glouton (jamais de chaîne inventée de toutes pièces).
- **Confiance conservatrice** : une réparation s'écarte forcément de l'argmax (probabilité ≤ 0,5) ; `confidence` est la probabilité minimale des classes sélectionnées sur toutes les frames, donc une chaîne réparée reste toujours sous le seuil `numeric = 0,80` → `low_confidence`, `ms`/`value` restent `null`. Le `raw` devient un candidat au format plausible pour la retouche humaine.
- **Gain mesuré** : les 60 lignes réelles restent à **54/60 (90 %)** lignes cœur exactes et **0 erreur silencieuse acceptée** ; seule la ligne au chrono illisible change de `raw` : `0:356` (invalide) → `0:35.66` (format valide, confiance 0,006, toujours signalée à vérifier). Synthétique inchangé (59/62, 95,2 %).
- **Tests** : 53 tests (`grammar.test.ts` + décodage contraint dans `ctc.test.ts`).
- **Docs** : invariant « jamais de chiffre inventé » précisé pour les réparations grammaire ; contrat de synchronisation `grammar.ts` ↔ `parse.ts`.

## Build 1.0.2 — 2026-12-26

### Le pilote devient optionnel, le cœur chiffré devient la priorité

- **Validation / revue** : les doutes sur le `driver` (confiance faible, vide, etc.) ne bloquent plus la revue ; seuls les champs critiques (position, numéro, résultat/écart, meilleur tour) déclenchent `review.needed`. Le champ `driver` reste dans le JSON avec son statut et sa confiance, à titre indicatif / départage.
- **UI** : colonne « Pilote · optionnel », indices « optionnel · indicatif / confiance faible… », texte d'accueil ajusté (pilote en bonus).
- **Évaluation** : nouveau score **ligne cœur** (`coreRowsExact` : position + n° + résultat + meilleur tour exacts, pilote ignoré) affiché par `npm run eval`.
  - Synthétique (6 fixtures) : **59/62 (95,2 %)** lignes cœur exactes (vs 58/62 tous champs).
  - Réel (5 captures, 60 lignes) : **54/60 (90,0 %)** lignes cœur exactes ; les 6 restantes sont signalées (5 badges à confiance faible, 1 chrono douteux) ; **0 valeur critique fausse acceptée**.
- **Tests** : 43 tests (pilote non bloquant, score cœur).
- **Docs** : contrat d'intégration site (« proposition → retouche humaine → save ») et invariants mis à jour.

## Build 1.0.1 — 2026-12-26

### Compatibilité vraies captures MotoGP 24

Premier test sur **5 captures réelles** (Japon + Thaïlande, qualifications et course, 60 lignes annotées dans `data/annotations/real/`, non versionnées). Les modèles UltraFlash v1.0.0 n'ont **pas** été réentraînés.

- **Encre adaptée aux captures réelles** (`packages/core/src/ink.ts` + miroir `training/ink.py`) :
  - fond estimé **par colonne** (médiane verticale) au lieu d'une couleur unique par ligne : gère les lignes semi-transparentes sur décor 3D, les dégradés et la ligne joueur rouge ;
  - bbox : marge verticale de 15 % + rejet des composantes trop petites (filets de séparateur, débordement de la ligne suivante) ; `BBOX_BORDER_Y_FRACTION = 0.15`, `MIN_BBOX_*` ajoutés aux contrats ;
  - badges : isolement par **plus grande composante connexe** avec fond estimé par bandes gauche/droite hors cellule (l'ancien seuil sur fond de ligne échouait sur les lignes surlignées) ;
- **Géométrie** (`profile.ts`) : la colonne résultat est centrée et le crop meilleur tour commence plus à gauche ; frontière résultat/meilleur tour déplacée à 626 unités de référence (fini le débordement du dernier chiffre du résultat dans le crop du meilleur tour).
- **Qualifs** : une case résultat vide sur la ligne pole (P1) n'est plus signalée comme manquante (`session = quali`) et compte comme correcte à l'évaluation.
- **Manifeste réel** : `data/captures.txt` formaté (5 captures, URLs Lote League) ; `npm run check-data` OK. Les pages officielles ont quelques numéros/badges divergents des captures (Venn/INUX/Zorreezy au Japon) : la vérité d'entraînement suit l'écran.
- **Tests** : 41 tests (`validate.test.ts` ajouté : pole vide, non-cascade des positions, `fastestVisible` et abstentions).
- **Résultat sur les 60 lignes réelles** : positions 100 %, résultat/écart 100 %, meilleur tour 98,3 % (+1 doute signalé), numéros 91,7 % (+5 badges à confiance faible signalés, tous justes), pilotes 85 % (9 écarts : `Y` lu `V` et triangle `▲` lu `4`). Aucune erreur silencieuse sur les chronos/positions/numéros.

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
