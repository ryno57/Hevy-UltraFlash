# Entraînement des modèles UltraFlash

Deux petits réseaux CRNN (CNN + BiGRU + CTC), **~1,8 Mo au total**, entraînés pour l'instant sur des crops **synthétiques** qui imitent le HUD MotoGP. La prochaine étape sera le fine-tune sur les vraies captures fournies via `data/captures.txt`.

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

# 3) Évaluation synthétique (6 fixtures commitées par défaut, ou un dossier généré)
npm run eval -- --verbose
npm run eval -- --dataset data/synthetic/tables --verbose

# 4) Test d'une image seule
npm run run-image -- fixtures/synthetic/table_00042.png --session race --debug
```

Sur Windows, si `npm` est bloqué par la politique PowerShell, utilise `npm.cmd`.

## Ce que fait le pipeline d'entraînement

- `render.py` rend du texte coloré sur des fonds réalistes (lignes sombres, ligne joueur rouge, badges colorés, texte orange/rouge, police et taille variables), applique flou, JPEG, redimensionnement, bruit, décalages… puis `ink.py` applique **exactement** la même transformation d'encre que l'inférence TypeScript (`packages/core/src/ink.ts`) : distance couleur au fond local → carte d'encre `[0,1]` → recadrage serré → hauteur 32 px, aligné à gauche.
- `synth_dataset.py` génère les crops à la volée (dataset PyTorch + collate CTC).
- `train.py` entraîne en CTC (AdamW + cosine + warmup, clipping), évalue la précision exacte sur un set de validation synthétique et exporte le meilleur checkpoint en ONNX (parité numérique vérifiée avec onnxruntime).
- `train.py` met à jour `apps/web/public/models/manifest.json` : `engine: "hevy"`, `model: "ultraflash"`, `modelVersion` (lu depuis `package.json`), charset embarqué, dimensions, métriques. Le site et les outils lisent ce manifeste → pas de décalage de charset.

## Résultats actuels (UltraFlash v1 synthétique)

| Modèle | Fichier | Taille | Val exact (synthétique) | Params |
|---|---|---|---|---|
| numeric | `ultraflash-numeric.onnx` | 839 Ko | 100 % (meilleur step 2400) | 213 785 |
| names | `ultraflash-names.onnx` | 966 Ko | 97,25 % (step 3200, CER 0,37 %) | 246 209 |

Évaluation bout-en-bout sur 20 tableaux synthétiques (199 lignes) :

| Champ | Exact | Abstention | Erreur acceptée |
|---|---|---|---|
| Position | 97,5 % | 2,5 % | 0 |
| Numéro | 98,0 % | 2,0 % | 0 |
| Pilote | 99,5 % | 0 % | 1 |
| Résultat | 100 % | 0 % | 0 |
| Meilleur tour | 100 % | 0 % | 0 |

Lignes 100 % exactes : 189/199. Latence pipeline moyenne ~150 ms (Node/CPU, modèles inclus dans le batch).
Les chiffres ci-dessus sont **synthétiques** : ils valident la plomberie, pas la précision réelle sur MotoGP 20/24.

## Fine-tune sur données réelles (prochaine étape)

1. Remplir `data/captures.txt` + déposer les crops dans `data/crops/`.
2. Aligner les crops avec les résultats officiels, passer chaque capture dans le site et corriger via l'UI de revue (les exports JSON vont dans `data/annotations/`).
3. Extraire les crops normalisés (mêmes crops que l'inférence TS) → labels → mélanger avec le synthétique (par ex. 70 % synthétique / 30 % réel) et reprendre l'entraînement depuis `best.pt`. Le pipeline d'export/manifeste reste identique.

## Structure

```
training/
├─ charsets.py          alphabets + CHARSETS (source de vérité, embarquée dans le manifeste)
├─ textdata.py          grammaire des temps, écarts, statuts, pseudos
├─ fonts.py             découverte des polices (training/fonts puis système)
├─ ink.py               extraction d'encre + normalisation (miroir de packages/core/src/ink.ts)
├─ render.py            rendu des crops texte, dégradations, augmentation, sample_synthetic
├─ synth_dataset.py     dataset PyTorch à la volée + collate CTC
├─ synthetic_tables.py  rendu de tableaux complets + labels (miroir de la géométrie TS)
├─ generate_tables.py   CLI de génération de tableaux
├─ model.py             CRNN (conv → BiGRU → CTC)
├─ train.py             entraînement + validation + export ONNX + manifeste
├─ export_onnx.py       export ONNX + vérification de parité
├─ runs/                checkpoints et historiques (ignoré par git)
└─ fonts/               polices libres optionnelles (voir README)
```
