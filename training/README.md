# Entraînement des modèles UltraFlash

Deux petits réseaux CRNN (CNN + BiGRU + CTC), **~1,8 Mo au total**, entraînés sur des crops **synthétiques** qui imitent le HUD MotoGP, puis **fine-tunés sur les vraies captures** fournies via `data/captures.txt` (modèle `numeric` depuis le Build 1.2.0).

| Tâche | Rôle | Charset | Entrée | Sortie |
|---|---|---|---|---|
| `numeric` | positions, n° de badge, temps, écarts, statuts (`NC`, `DNF`, `--:--.---`…) | 40 caractères | `1×32×192` encre | logits CTC |
| `names` | pseudos pilotes (Latin étendu, chiffres, `_`, `-`, `♥`, `▲`…) | 208 caractères | `1×32×320` encre | logits CTC |

## Pré-requis

```bash
pip install -r training/requirements.txt
```

Place éventuellement des polices libres dans `training/fonts/` (voir son README). Le code utilise aussi les polices système disponibles (Bahnschrift, Segoe UI, Arial…).

## Commandes

```bash
# 1) Aperçu / génération de tableaux synthétiques (images + labels JSON)
python training/generate_tables.py --count 20 --seed 2000 --out data/synthetic/tables --verbose

# 2) Entraînement des deux modèles
#    → écrit apps/web/public/models/ultraflash-<task>.onnx + met à jour manifest.json
python training/train.py --task numeric --steps 2600 --batch-size 64 --workers 2 --seed 1
python training/train.py --task names   --steps 3200 --batch-size 64 --workers 2 --seed 1

# 2bis) Fine-tune réel du modèle numérique
#   Exporter les crops normalisés (mêmes crops que l'inférence TS) depuis la vérité locale
npm run export-real -- --task numeric --dataset data/annotations/real --out training/.cache/real-numeric-all
npm run export-real -- --task numeric --dataset data/annotations/motogp20 --out training/.cache/motogp20-numeric
#   (split honnête possible : --exclude a,b,c pour l'entraînement, --only a,b,c pour la validation)
#   Reprendre depuis best.pt, mélange synthétique + réel (35 % de réel)
python training/train.py --task numeric --init training/runs/numeric-ft-real/best.pt \
  --real-meta "training/.cache/real-numeric-all.json,training/.cache/motogp20-numeric.json" \
  --real-ratio 0.4 \
  --real-val "training/.cache/real-numeric-all.json,training/.cache/motogp20-numeric.json" \
  --steps 1400 --batch-size 32 --lr 3e-4 --workers 2 --val-every 100 --val-samples 320 --seed 23 \
  --run-dir training/runs/numeric-ft-v130 --trained-on "synthetic-v1+real-v1+motogp20-v1"

# 3) Évaluation synthétique (6 fixtures commitées par défaut, ou un dossier généré)
npm run eval -- --verbose
npm run eval -- --dataset data/synthetic/tables --verbose
npm run eval -- --dataset data/annotations/real --verbose

# 4) Test d'une image seule
npm run run-image -- fixtures/synthetic/table_00042.png --session race --debug
```

Sur Windows, si `npm` est bloqué par la politique PowerShell, utilise `npm.cmd`.

## Ce que fait le pipeline d'entraînement

- `render.py` rend du texte coloré sur des fonds réalistes (lignes sombres, ligne joueur rouge, badges colorés, texte orange/rouge, police et taille variables), applique flou, JPEG, redimensionnement, bruit, décalages… puis `ink.py` applique **exactement** la même transformation d'encre que l'inférence TypeScript (`packages/core/src/ink.ts`) : distance couleur au fond local → carte d'encre `[0,1]` → recadrage serré → hauteur 32 px, aligné à gauche.
- `synth_dataset.py` génère les crops à la volée (dataset PyTorch + collate CTC).
- `real_dataset.py` charge les crops réels exportés par `tools/export-real-crops.ts` (`<out>.json` + `<out>.bin`) et peut les mélanger au synthétique (`MixedCropDataset`, `--real-meta`, `--real-ratio`, `--real-val`), avec une légère augmentation d'encre.
- `train.py` entraîne en CTC (AdamW + cosine + warmup, clipping), évalue la précision exacte sur un set de validation synthétique et — en fine-tune — sur les crops réels de validation (`--real-val`), puis exporte le meilleur checkpoint en ONNX (parité numérique vérifiée avec onnxruntime).
- `train.py` met à jour `apps/web/public/models/manifest.json` : `engine: "hevy"`, `model: "ultraflash"`, `modelVersion` (lu depuis `package.json`), charset embarqué, dimensions, métriques (`valExact`, `realValExact` en fine-tune, `trainedOn`). Le site et les outils lisent ce manifeste → pas de décalage de charset.

## Résultats actuels

| Modèle | Fichier | Taille | Version poids | Entraînement | Val exact | Params |
|---|---|---|---|---|---|---|
| numeric | `ultraflash-numeric.onnx` | 839 Ko | 1.6.0 | synthétique v1 + fine-tune réel MotoGP 24 / MotoGP 20 + fine-tune écrans plein écran MotoGP 20 + MotoGP 24 (1 641 crops) | 100 % synthétique · 99,51 % crops réels plein écran (in-sample) | 213 785 |
| names | `ultraflash-names.onnx` | 966 Ko | 1.0.0 (inchangé) | synthétique v1 | 97,25 % (step 3200, CER 0,37 %) | 246 209 |

Évaluation bout-en-bout sur les 6 fixtures synthétiques commitées (62 lignes, `npm run eval`) :

| Champ | Exact | Abstention | Erreur acceptée |
|---|---|---|---|
| Position | 100 % | 0 % | 0 |
| Numéro | 100 % | 0 % | 0 |
| Pilote | 98,4 % | 0 % | 1 (optionnel) |
| Résultat | 100 % | 0 % | 0 |
| Meilleur tour | 100 % | 0 % | 0 |

Lignes cœur exactes : 62/62 (100 %) ; tous champs inclus pilote : 61/62. Latence pipeline ~150–300 ms (Node/CPU).

### Fine-tune réel v1.2.0

- **Données** : 11 captures MotoGP 24 (5 premières + USA, Portugal, Tchéquie), 126 lignes, **499 crops numériques** exportés par `npm run export-real` (mêmes crops normalisés que l'inférence TS).
- **Protocole final** : reprise du `best.pt` synthétique (`numeric-1-20261226-073245`, step 2400), mélange **65 % synthétique / 35 % réel** (`--real-ratio 0.35`), 1200 steps, batch 32, lr `3e-4`, augmentation d'encre légère sur les crops réels, sélection sur `(exact réel, exact synthétique)`.
- **Résultat** : validation synthétique 100 %, crops réels 498/499 (99,8 %, seul le crop du meilleur tour `usaGP_quali` P1 reste sous le seuil de confiance — le texte est désormais juste, et la TTA adaptative le rattrape en bout-en-bout).
- **Honnêteté** : le fine-tune final voit ces 11 captures, donc la métrique réelle est **in-sample**. Un essai avec 8 captures d'entraînement / 3 de validation (USA quali, Thaïlande quali 1, Tchéquie race) donne 98,59 % → 98,59 % exact (CER 2,18 % → 2,02 %) : les 2 crops difficiles ne sont corrigés que lorsqu'ils sont vus à l'entraînement. À confirmer sur de nouvelles captures/circuits.
- **Modèle de noms** : toujours synthétique v1.0.0 (pilote optionnel ; 85,7 % sur MotoGP 24, 84,5 % sur MotoGP 20, aucun impact sur les champs critiques).

### Fine-tune mixte v1.3.0 (MotoGP 24 + MotoGP 20)

- **Données** : 830 crops numériques réels = 499 MotoGP 24 (`real-numeric-all`) + 331 MotoGP 20 (`motogp20-numeric`, inclut les 10 stickers P1 et les placeholders `--:--.---`), exportés avec la politique d'encre `motogp20InkOptions` pour MotoGP 20 (`npm run export-real -- --dataset data/annotations/motogp20 --task numeric --out training/.cache/motogp20-numeric`).
- **Protocole** : reprise du `best.pt` v1.2.0 (`numeric-ft-real`, step 1200), mélange **60 % synthétique / 40 % réel** (`--real-meta "real-numeric-all.json,motogp20-numeric.json" --real-ratio 0.4`), 1400 steps, batch 32, lr `3e-4`, seed 23, `trainedOn: synthetic-v1+real-v1+motogp20-v1`.
- **Résultat** : meilleur checkpoint step 1000 — synthétique 99,69 %, réel 828/830 (99,76 %). Export `ultraflash-numeric.onnx` 839 Ko (parité ONNX 5,7e-6), `manifest.modelVersion 1.3.0`.
- **Effet bout-en-bout** : MotoGP 20 passe de 67/84 (79,8 %) à **73/84 (86,9 %)** lignes cœur (positions 100 %, résultat 100 %, meilleur tour 98,8 %, badges P2+ 74/74, stickers P1 lus 10/10 mais toujours signalés par politique) ; MotoGP 24 reste à **126/126 (100 %)** et le synthétique à 62/62. ⚠️ in-sample : à confirmer sur de nouvelles captures.

### Fine-tune écrans plein écran v1.6.0 (MotoGP 20 + MotoGP 24)

- **Environnement** : Python 3.12 + PyTorch CPU (`torch 2.16.0+cpu`) + `requirements.txt`.
- **Reprise des poids 1.3.0 sans ancien checkpoint** : `python training/import_onnx.py --task numeric --onnx apps/web/public/models/ultraflash-numeric.onnx --out training/runs/imported-numeric-1.3.0.pt` (lit les poids ONNX, déplie les BatchNorm repliées en identité, réordonne les portes GRU ONNX z/r/h → PyTorch r/z/n, vérifie la parité : 8,2e-5). Idem `names` (parité 1,7e-4).
- **Données locales** (ignorées par git) : annotations `data/annotations/fullscreen_motogp20/` (34 captures, 295 lignes) et `data/annotations/fullscreen_motogp24/` (14 captures, 130 lignes), relues à l'écran / recoupées ; labels P1 MotoGP 20 stickers laissés vides (non fiables), 2 corrections manuelles (badge Aragon `77`, placeholder Valence `--:--.---`). Export `npm run export-real -- --task numeric --dataset data/annotations/fullscreen_motogp20 --out training/.cache/fullscreen-motogp20-numeric` (1 128 crops) et idem `fullscreen_motogp24` (513 crops, politique `localOpen(5)` pour `bestLap`).
- **Protocole final** : init `imported-numeric-1.3.0.pt`, `--real-meta "training/.cache/fullscreen-motogp20-numeric.json,training/.cache/fullscreen-motogp24-numeric.json" --real-ratio 0.5 --real-val <mêmes fichiers> --steps 500 --batch-size 32 --lr 1.5e-4 --freeze-bn --seed 42`. `--freeze-bn` est indispensable pour un checkpoint importé d'ONNX (sinon les BatchNorm identité recalculent des statistiques de batch et dégradent le modèle). `--freeze-cnn` existe aussi (essais non retenus).
- **Résultat** : meilleur checkpoint step 400 — exact réel **99,51 % (1 633/1 641)**, synthétique 100 %, ONNX 839 Ko (parité 8,6e-6), `modelVersion 1.6.0`. Crop brut : MotoGP 20 1 114 → **1 120/1 128**, MotoGP 24 511 → **513/513**. ⚠️ In-sample sur les nouveaux écrans (les captures ont servi au fine-tune) : les essais avec holdout (exp5–exp8) montrent que le fine-tune seul n'améliore pas la généralisation hors circuits vus — les gains robustes viennent du détecteur MotoGP 24 plein écran + `localOpen(5)` et du consensus ; le fine-tune consolide les styles/échelles des nouveaux écrans.
- **Pièges vus** : réentraîner sans `--freeze-bn` ou avec un `--real-ratio` trop élevé fait régresser les badges MotoGP 20 (artefacts `!` lus comme chiffres : `77`→`771`, `27`→`27L`) ; toujours valider sur les crops numériques des deux jeux et les fixtures.

> **UltraFlash 1.6.0** : fine-tune **in-sample** sur ces écrans plein écran (captures utilisées pour l'entraînement) ; les essais avec circuits tenus à l'écart montrent que les gains robustes viennent surtout du détecteur MotoGP 24 plein écran + `localOpen(5)` et du consensus, le fine-tune consolidant les styles/échelles — à reconfirmer sur de nouvelles captures.

## Fine-tune sur données réelles (outillage en place)

1. Remplir `data/captures.txt` + déposer les crops dans `data/crops/` (MotoGP 24 : `crops/motogp24/`, MotoGP 20 : `crops/motogp20/`). Les écrans MotoGP 20 complets non recadrés vont dans `crops/fullscreen_motogp20/` (acceptés automatiquement) ; `crops/fullscreen/` ne sert qu'au test de refus (ex. plein écran MotoGP 24).
2. Créer la vérité locale dans `data/annotations/<jeu>/` (`real/` pour MotoGP 24, `motogp20/` pour MotoGP 20 : image + JSON, en suivant l'écran).
3. `npm run export-real -- --dataset data/annotations/<jeu> --task numeric --out training/.cache/<jeu>-numeric` extrait les crops normalisés (mêmes prétraitements que l'inférence TS, labels depuis la vérité ; la politique d'encre MotoGP 20 est appliquée automatiquement).
4. Reprendre l'entraînement depuis le `best.pt` précédent avec `--init`, en mélangeant synthétique et réel (`--real-meta` accepte plusieurs JSON séparés par des virgules, `--real-ratio`) ; surveiller la validation réelle (`--real-val`) et la validation synthétique pour éviter l'oubli.
5. Vérifier `npm run eval` (fixtures, `data/annotations/real`, `data/annotations/motogp20`) puis le test navigateur. Le manifeste et le `modelVersion` sont mis à jour par `train.py`.

## Structure

```
training/
├─ charsets.py          alphabets + CHARSETS (source de vérité, embarquée dans le manifeste)
├─ textdata.py          grammaire des temps, écarts, statuts, pseudos
├─ fonts.py             découverte des polices (training/fonts puis système)
├─ ink.py               extraction d'encre + normalisation (miroir de packages/core/src/ink.ts)
├─ render.py            rendu des crops texte, dégradations, augmentation, sample_synthetic
├─ synth_dataset.py     dataset PyTorch à la volée + collate CTC
├─ real_dataset.py      crops réels exportés + mélange synthétique/réel
├─ synthetic_tables.py  rendu de tableaux complets + labels (miroir de la géométrie TS)
├─ generate_tables.py   CLI de génération de tableaux
├─ model.py             CRNN (conv → BiGRU → CTC)
├─ train.py             entraînement + validation + export ONNX + manifeste
├─ export_onnx.py       export ONNX + vérification de parité
├─ runs/                checkpoints et historiques (ignoré par git)
└─ fonts/               polices libres optionnelles (voir README)
```
