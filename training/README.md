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
npm run export-real -- --task numeric --out training/.cache/real-numeric-all
#   (split honnête possible : --exclude a,b,c pour l'entraînement, --only a,b,c pour la validation)
#   Reprendre depuis best.pt, mélange synthétique + réel (35 % de réel)
python training/train.py --task numeric \
  --init training/runs/numeric-1-20261226-073245/best.pt \
  --real-meta training/.cache/real-numeric-all.json --real-ratio 0.35 \
  --real-val training/.cache/real-numeric-all.json --steps 1200 --batch-size 32 \
  --lr 3e-4 --workers 2 --val-every 100 --val-samples 320 --seed 11 \
  --run-dir training/runs/numeric-ft-real --trained-on "synthetic-v1+real-v1"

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
| numeric | `ultraflash-numeric.onnx` | 839 Ko | 1.2.0 | synthétique v1 + fine-tune réel v1 (`synthetic-v1+real-v1`, 1200 steps) | 100 % synthétique · 99,8 % crops réels (498/499, in-sample) | 213 785 |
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
- **Modèle de noms** : toujours synthétique v1.0.0 (pilote optionnel ; 85,7 % sur le réel, aucun impact sur les champs critiques).

## Fine-tune sur données réelles (outillage en place)

1. Remplir `data/captures.txt` + déposer les crops dans `data/crops/`.
2. Créer la vérité locale dans `data/annotations/real/` (image + JSON, en suivant l'écran).
3. `npm run export-real -- --task numeric --out training/.cache/real-numeric-all` extrait les crops normalisés (mêmes prétraitements que l'inférence TS, labels depuis la vérité).
4. Reprendre l'entraînement depuis le `best.pt` synthétique avec `--init`, en mélangeant synthétique et réel (`--real-meta`, `--real-ratio`) ; surveiller la validation réelle (`--real-val`) et la validation synthétique pour éviter l'oubli.
5. Vérifier `npm run eval` (fixtures + `data/annotations/real`) puis le test navigateur. Le manifeste et le `modelVersion` sont mis à jour par `train.py`.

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
