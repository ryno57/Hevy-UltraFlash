# Hevy — UltraFlash

**Hevy** est une IA de lecture de classements MotoGP (MotoGP 24 / MotoGP 20) qui tourne **entièrement dans ton navigateur**. Son premier modèle, **UltraFlash**, est taillé pour la vitesse et la légèreté : deux mini-réseaux CRNN (~1,8 Mo au total), zéro serveur, zéro LLM.

Dépose une capture **déjà recadrée** (colonne position → meilleur tour) : Hevy en sort un JSON propre avec positions, numéros, pilotes, temps/écarts/statuts (`NC`, `DNF`…), meilleurs tours et tour le plus rapide, plus une interface de revue et des exports JSON/CSV.

- **100 % local** : décodage, géométrie, extraction d'encre, OCR et validation dans un Web Worker. Aucune image n'est envoyée.
- **Ultra-léger** : les modèles pèsent moins de 2 Mo ; le runtime WASM (~3,9 Mo gzip) et les modèles sont mis en cache après le premier chargement.
- **Prudent par design** : un chiffre douteux n'est jamais inventé — il passe en `low_confidence` et apparaît dans la liste des points à vérifier.
- **Hébergement statique** : prévu pour Vercel Hobby (aucune fonction serverless, aucun coût de calcul).

> **Build 1.1.4** : toute la chaîne est fonctionnelle et testée, y compris sur **5 vraies captures MotoGP 24** (Japon + Thaïlande). Les modèles livrés sont **UltraFlash v1.0.0**, entraînés pour l'instant sur des **tableaux synthétiques** ; le test réel a servi à corriger l'extraction d'encre, la géométrie, le décodage (grammaire de format), la cohérence inter-champs, la calibration des seuils, la TTA adaptative et le garde-fou qualité, pas encore à réentraîner les réseaux. **Le pilote est optionnel/indicatif** : ton site résout le nom officiel via le numéro ; les champs critiques sont position, numéro, résultat/écart et meilleur tour.

---

## Démarrage rapide

Pré-requis : Node.js ≥ 20, npm. Python ≥ 3.10 uniquement pour l'entraînement.

```bash
npm install
npm run dev        # http://localhost:5173
```

- Sur Windows/PowerShell, si `npm` est bloqué par la politique d'exécution, utilise `npm.cmd`.
- `npm run dev` / `npm run build` copient automatiquement le runtime WASM dans `apps/web/public/ort/` (voir `tools/copy-ort.mjs`).
- Clique sur **Exemple course** ou **Exemple qualifs**, ou colle une capture avec **Ctrl+V**.

| Commande | Rôle |
|---|---|
| `npm run dev` / `build` / `preview` | Développement, build statique (`apps/web/dist`), prévisualisation |
| `npm test` | Tests unitaires (parseurs, CTC, layout/encre sur fixtures, orchestration) |
| `npm run typecheck` | TypeScript strict |
| `npm run eval` | Évalue les modèles sur `fixtures/synthetic` (ou `--dataset <dossier>`) |
| `npm run check-data` | Vérifie `data/captures.txt` (fichiers, dimensions, URLs, sessions) |
| `npm run run-image -- <image.png> --session race --debug` | Passe une image seule et affiche le JSON |
| `npm run copy-ort` | Copie manuelle du runtime ONNX Runtime Web |

Pour le développement IA (Python) : `pip install -r training/requirements.txt`, puis voir [`training/README.md`](training/README.md).

---

## Ce qui fonctionne déjà

| Brique | Détail |
|---|---|
| **Import** | Glisser-déposer, sélecteur, collage Ctrl+V, 2 exemples intégrés, guide de cadrage visuel |
| **Layout** | Lignes détectées par activité de l'encre, ancrage sur la colonne des badges, colonnes à l'échelle du pas de ligne — testé de 768 à 1536 px et 7 à 12 lignes |
| **Encre** | Fond local par cellule : ligne joueur rouge, textes orange/rouge, badges clairs ou foncés, tuile noire du meilleur tour |
| **OCR** | `ultraflash-numeric.onnx` (positions, n° de badge, temps, écarts, statuts) + `ultraflash-names.onnx` (pilotes, accents, `♥`, `▲`), un batch par tâche, CTC glouton avec confiance ; décodage contraint par grammaire de format pour les colonnes numériques (une sortie gloutonne invalide est réparée en candidat valide toujours signalé `low_confidence`) |
| **Parsing** | `mm:ss.mmm`, `h:mm:ss.mmm`, virgule/point, `+S.mmm`, `+M:SS.mmm`, `+1LAP`, `NC/DNF/DNS/DSQ/DQ/RET/OUT/WD`, placeholder `--:--.---` |
| **Validation** | Seuils de confiance, positions strictement croissantes, écarts non décroissants, `fastestVisible` = plus petit tour valide visible, plages plausibles, liste de points à revoir |
| **Revue** | Tableau éditable, statuts visuels par cellule, overlay des zones lues, cohérence recalculée à chaque frappe |
| **Export** | JSON (copier/télécharger), CSV, la même donnée peut servir de base d'annotation |

### Format JSON

```json
{
  "schema": 1,
  "session": "race",
  "rows": [{
    "index": 0,
    "pos":    { "value": 1, "raw": "1", "confidence": 0.999, "status": "ok" },
    "number": { "value": "86", "raw": "86", "confidence": 0.998, "status": "ok" },
    "driver": { "value": "Fadlur", "raw": "Fadlur", "confidence": 0.97, "status": "ok", "match": null },
    "result": { "raw": "14:51.623", "kind": "time", "ms": 891623, "confidence": 0.995, "status": "ok" },
    "bestLap": { "raw": "01:36.759", "ms": 96759, "status": "ok", "confidence": 0.99, "fastestVisible": true }
  }],
  "review": { "needed": false, "fields": [] }
}
```

- `result.kind` : `time` (temps absolu : total de course ou pole selon la session), `gap`, `lap_gap`, `status` (`code: "nc" | "dnf" | "no_time" | …`), `empty`, `unknown`.
- `status` : `ok` | `low_confidence` | `invalid` | `empty` — `ms` / `value` restent `null` dès que le statut n'est pas `ok`.
- `bestLap.status` : `ok` | `no_lap` (placeholder `--:--.---`) | `low_confidence` | `invalid` | `empty`.
- `fastestVisible` = plus petit temps valide parmi les lignes visibles ; une capture partielle ne prétend pas au tour le plus rapide global.
- `review.fields` : `{row, field, reason}` ; `row: -1` = layout non détecté.

---

## Architecture

```
Capture croppée
   ▼  apps/web/src/worker.ts (Web Worker)
[1] Layout déterministe        packages/core/src/layout.ts
[2] Encre par cellule          packages/core/src/ink.ts
[3] OCR batch ONNX             packages/ocr/src/onnx.ts + apps/web/public/models
[4] Parsing + validation       packages/core/src/parse.ts, validate.ts
[5] JSON + revue éditable      apps/web (React)
```

```
apps/web/                 UI Vite + React + TS (components, hooks, lib, styles, worker)
packages/core/            schéma, profils, layout, encre, parsing, validation, éval (zéro DOM)
packages/ocr/             CTC, wrapper ONNX agnostique web/node
training/                 générateur synthétique, entraînement, export ONNX (Python/PyTorch)
tools/                    CLI : run-image, eval, check-data, copie du runtime ORT
fixtures/synthetic/       6 captures + labels synthétiques commités pour les tests
data/                     manifeste captures.txt + dossiers pour tes données réelles
AGENTS.md                 carte du projet pour les futures sessions (à lire en premier)
CHANGELOG.md              historique des Builds
```

### Modèles UltraFlash v1

| Tâche | Architecture | Params | Entrée | Fichier | Taille |
|---|---|---|---|---|---|
| `numeric` | 4 conv + pool → BiGRU(96) → FC(41) | 213 785 | `1×32×192` | `ultraflash-numeric.onnx` | 839 Ko |
| `names` | 4 conv + pool → BiGRU(96) → FC(209) | 246 209 | `1×32×320` | `ultraflash-names.onnx` | 966 Ko |

Entraînement **100 % synthétique** (crops rendus couleur → même transformation d'encre que le TS → flou/JPEG/échelle/bruit/couleurs/polices). Le manifeste (`apps/web/public/models/manifest.json`) embarque engine/modèle/version, les charsets et les dimensions d'entrée.

#### Résultats synthétiques (6 fixtures commitées, 62 lignes)

Pipeline complet, `npm run eval` (fixtures reproductibles, seuils par champ du Build 1.1.2) :

| Champ | Exact | Abstention / revue | Erreur acceptée | Couverture |
|---|---|---|---|---|
| Position | 100 % | 0 % | 0 | 100 % |
| Numéro | 100 % | 0 % | 0 | 100 % |
| Pilote | 98,4 % | 0 % | 1 (`__sa` → `__Sa`, optionnel) | 100 % |
| Résultat / écart / statut | 100 % | 0 % | 0 | 100 % |
| Meilleur tour | 100 % | 0 % | 0 | 100 % |

- **Lignes cœur exactes : 62 / 62 (100 %)** ; tous champs inclus pilote : 61 / 62 (98,4 %). Latence pipeline ~150–300 ms en Node sur ce PC (hors chargement des modèles).
- Aucune erreur acceptée sur les champs critiques ; seule erreur : un pseudo optionnel, non bloquant.
- Robustesse testée en synthétique (JPEG q55, redimensionnement 85 %) : aucune erreur acceptée, un peu plus d'abstentions.

#### Test sur vraies captures (5 captures MotoGP 24, 60 lignes)

Captures : Japon (quali + course) et Thaïlande (quali en 2 crops complémentaires + course), vérité locale dans `data/annotations/real/` (ignorée par git). Après les correctifs d'encre/géométrie (Build 1.0.1), le décodage contraint (1.1.0), la cohérence (1.1.1) et la calibration des seuils par champ (1.1.2), **sans réentraînement** :

| Champ | Rôle | Exact | Abstention / revue | Fausse acceptation |
|---|---|---|---|---|
| Position | critique | 100 % | 0 % | 0 |
| Numéro de badge | critique | 100 % | 0 % | 0 |
| Résultat / écart / statut | critique | 100 % | 0 % | 0 |
| Meilleur tour | critique | 98,3 % | 1,7 % (1 chrono douteux signalé) | 0 |
| Pilote | **optionnel / indicatif** | 85,0 % | — (jamais bloquant) | 9 |

- **59 / 60 (98,3 %) lignes « cœur » exactes** : les 5 badges auparavant signalés à confiance faible (0,628–0,777) sont acceptés et justes depuis le seuil numéro à 0,60. **1 ligne reste à revoir** (le chrono douteux). Latence pipeline ~150–200 ms en Node sur ce PC.
- **Zéro erreur silencieuse** sur positions, chronos, écarts et numéros. Depuis le Build 1.1.0 (décodage contraint par grammaire), le seul chrono illisible (`0:356`) est « réparé » en `0:35.66`, format valide mais confiance 0,006 → toujours marqué `low_confidence` et à corriger par l'humain ; jamais auto-accepté.
- **Calibration in-sample** : les seuils sont calés sur ces 5 captures + les 6 fixtures ; à reconfirmer sur d'autres captures/circuits.
- **TTA adaptative (Build 1.1.3)** : sur `JapaneGP_race.png` ligne 6, le badge `86` lu à 0,628 voit ses deux passes décalées ±2 px confirmer `86` à ~1,00 → confiance 0,876, accepté (et juste). Aucune autre cellule borderline sur les 5 captures ; latence quasiment inchangée (seul un batch supplémentaire est lancé si une cellule est limite, avec désaccord → signalé).
- Les 9 écarts de pilotes sont `Duży DYM` lu `DVM`/`DVYM` (4×), `ZORREEZY` lu `ZORREEZV` (1×) et le symbole `▲` lu `4` (4×). Ils **ne bloquent plus la revue** : ton site résout le nom par le numéro, le texte du pilote sert de bonus/départage.
- Les pages officielles Lote League divergent parfois de l'écran (Venn/INUX/Zorreezy au Japon) : la vérité d'entraînement suit la capture, pas la page. De même, un numéro n'est pas unique (deux pilotes en `#4` en Thaïlande).
- **Prochaine étape** : réalisme synthétique avec la police réelle et `écart = bestLap − pole` en qualifs (série Build 1.1.x), puis fine-tune du **modèle numérique** dès que le golden set réel est élargi (plus de captures, autres circuits).

---

## Intégration côté site (flux conseillé)

L'IA **propose**, l'humain **retouche quelques secondes**, le site **enregistre** :

1. Appelle l'IA sur la capture recroppée ; récupère le JSON (`schema: 1`).
2. Pour chaque ligne, n'utilise **jamais** une valeur dont `status !== "ok"` (ou `bestLap.status` hors `ok` / `no_lap`). Ces cellules sont déjà listées dans `review.fields` → à faire confirmer/corriger par l'humain.
3. Résous le pilote officiel via `row.number.value` dans ta base (le champ `driver` est optionnel : bonus, ou départage en cas de numéro dupliqué comme `#4`).
4. Laisse l'humain valider/corriger en quelques secondes (les champs critiques en doute + éventuellement le pilote), puis sauvegarde.
5. `review.needed === false` = tous les champs critiques sont sûrs et cohérents (le pilote peut rester imparfait sans conséquence).

---

## Déposer tes données réelles

Tout est décrit dans [`data/README.md`](data/README.md) :

1. Recadre chaque capture selon la spec (position → meilleur tour, toutes les lignes, sans panneau pilote/drapeaux/écuries).
2. Dépose les images dans `data/crops/motogp24/` et `data/crops/motogp20/`.
3. Remplis `data/captures.txt` : `fichier | jeu | session | url_resultats | notes`.
4. Lance `npm run check-data`.
5. Idéalement, garde un snapshot des pages de résultats dans `data/results/`.

Les images restent **hors git** (ignorées). Ensuite : alignement avec les résultats officiels, golden set réel, calibration du profil de layout et des seuils, fine-tune des modèles. Les captures modifiées par IA sont bienvenues comme **stock de robustesse séparé** (`synth-ia`), jamais dans le golden set réel.

---

## Déploiement Vercel (statique)

`vercel.json` est prêt : framework Vite, build `npm run build`, sortie `apps/web/dist`. Aucune variable d'environnement, aucune fonction serverless. Les modèles/runtime/exemples sont servis statiquement avec cache.

Limites Vercel Hobby : usage **personnel non commercial**, 100 Go de transfert/mois. Le premier chargement télécharge le runtime WASM (~3,9 Mo gzip), les modèles (~1 Mo gzip) et les exemples ; ensuite le navigateur les met en cache.

---

## Limites connues / feuille de route

- **Modèles synthétiques** : la vraie police MotoGP, les vrais badges et la compression des captures n'ont pas encore été vus. Les seuils par champ sont calibrés sur un petit golden set (5 captures + 6 fixtures) : à reconfirmer sur d'autres captures/circuits.
- **Cadrage volontairement manuel** : un guide et un exemple sont fournis ; une capture non recadrée ou trop serrée déclenche « Tableau non détecté » plutôt qu'un résultat faux.
- **Lignes partielles** : une ligne coupée en haut/bas est ignorée (détection basée sur les badges) ; inclure toutes les lignes dans le crop.
- **Hors périmètre** : drapeaux, écuries, panneau pilote (éliminés par le cadrage), inférence de session (métadonnée optionnelle), emojis/glyphes non latins (seuls `♥` et `▲` sont couverts).
- **Prochaines étapes** : plus de captures réelles, réalisme synthétique (glyphes réels, `écart ≈ bestLap − pole` en qualifs), fine-tune du modèle numérique, TTA/garde-fou qualité d'entrée, éventuellement détection auto du crop et API/CLI Node.

---

## Notes techniques

- **Sans OpenCV** : image traitée en TypeScript pur (histogrammes médians, projections, distance couleur) pour rester léger.
- **Synchronisation TS ↔ Python** : constantes d'encre, normalisation et géométrie de référence sont dupliquées volontairement (inférence vs entraînement) et documentées dans `AGENTS.md` ; toute modif doit être faite des deux côtés + tests/retrain.
- **Polices** : aucune police distribuée. L'entraînement utilise `training/fonts/` (polices libres) puis quelques polices système proches.
- **Confidentialité** : aucune télémétrie, aucun appel réseau hors chargement des fichiers statiques du site.
- **Seuils par champ (Build 1.1.2)** : `DEFAULT_THRESHOLDS` — badges 0,60 · positions 0,65 · résultat 0,80 · meilleur tour 0,80 · noms 0,75. Calés sur les 5 captures réelles + 6 fixtures (in-sample). Tous > 0,5 (plafond de confiance d'une réparation grammaire).
- **Garde-fou qualité (Build 1.1.4)** : avant l'OCR, `rowPitch < 36 px` → `low_resolution` et gradient moyen par pixel d'encre `< 0,38` → `blurry` (`PipelineResult.quality`). Non bloquant : simple conseil affiché dans l'aperçu avec les avertissements de cadrage traduits en français. Les 5 captures réelles + 6 fixtures passent (`rowPitch` 48–89,5 px, netteté 0,472–0,665) ; demi-résolution et flou 2–3 px sont détectés.
- **TTA adaptative (Build 1.1.3)** : seules les cellules numériques borderline (`0,5 × seuil ≤ confiance < seuil + 0,10`) reçoivent un batch de 2 passes décalées ±2 px ; accord unanime → moyenne des confiances, désaccord → moyenne × (voix/total)² (< 0,60) donc signalé ; variante vide ignorée. Aucun appel OCR supplémentaire si aucune cellule n'est limite.
- **Cohérence (Build 1.1.1)** : une cellule incohérente (valeur invraisemblable, best lap > temps de course, best lap aberrant vs la médiane du crop, écart > temps total, écarts non monotones avec attribution spike/drop, position non croissante) est **rétrogradée** `low_confidence` — valeur/`ms` retirés, `raw` conservé, raison dans `review.fields` — jamais réécrite. Un pic d'écart isolé ne fait pas tomber ses voisins corrects. La relation `écart ≈ bestLap − pole` en qualifs (vraie sur les captures MotoGP 24) n'est pas encore exploitée : le générateur synthétique ne la modélise pas.
- **Tests** : `parse.test.ts`, `grammar.test.ts` (grammaires de format par colonne), `layout.test.ts` (géométrie + encre sur 6 fixtures), `pipeline.test.ts` (orchestration, abstention, layout inconnu, seuils par champ, plancher > 0,5, TTA de bout en bout), `validate.test.ts` (pole vide en qualifs, non-cascade des positions, `fastestVisible`, pilote non bloquant, score cœur, éval, règles de cohérence), `tta.test.ts` (déclenchement, décalage, vote, désaccord), `quality.test.ts` (netteté, image nette, demi-résolution, flou), `ctc.test.ts` (glouton + décodage contraint par grammaire) — **77 tests**.
