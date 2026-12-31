# Intégration de Hevy / UltraFlash dans ton site — contrat pour l'agent IA

> **À lire en entier avant de coder côté site.** Ce document s'adresse à l'agent IA
> (ou au dev) qui travaille sur le projet du site qui consomme Hevy. Il décrit ce que
> l'IA fait, ce qu'elle garantit, le contrat JSON exact, le parcours de validation, les
> cas particuliers et les deux façons concrètes de l'intégrer.
>
> - **Valable pour** : Build applicatif **1.6.0**, modèles **UltraFlash 1.6.0** (`numeric`) + 1.0.0 (`names`)
>   (`apps/web/public/models/manifest.json` → `modelVersion: "1.3.0"`).
> - **Pour contribuer au moteur lui-même** : voir `AGENTS.md` (carte du dépôt, invariants,
>   processus de Build). Le présent document est le contrat **côté consommateur**.
> - **Docs liées** : [`README.md`](README.md) (produit + métriques),
>   [`training/README.md`](training/README.md) (entraînement), [`CHANGELOG.md`](CHANGELOG.md).

---

## 0. Résumé en 30 secondes (règles d'or)

1. Hevy lit une **capture** de classement MotoGP (MotoGP 24 ou MotoGP 20, recadrée ou
   écran complet) et renvoie un **JSON `schema: 1`** : positions, numéros, pilotes indicatifs,
   résultats/écarts/statuts, meilleurs tours, tour le plus rapide visible, et une liste
   de points à revoir.
2. **L'IA propose, l'humain retouche quelques secondes, le site enregistre.**
3. **Règle absolue : ne jamais utiliser une valeur dont `status !== "ok"`.**
   - Exception positive : `bestLap.status === "no_lap"` est une information valide
     (« pas de tour »), pas une erreur.
   - `ms`, `value`, `laps`, `code` sont `null` dès que le statut n'est pas `ok`.
   - `raw` est **toujours** conservé tel quel : c'est une **suggestion** pour l'humain,
     jamais une vérité.
4. Les champs **critiques** sont `pos`, `number`, `result`, `bestLap`.
   Le **pilote est optionnel/indicatif** : ne bloque jamais dessus ; le site résout le
   nom officiel **via le numéro** dans sa base.
5. **100 % local** : aucune image ne quitte le navigateur, aucun serveur, aucune clé
   d'API, aucun LLM/VLM au runtime. Pas d'appel réseau hors fichiers statiques
   (`models/`, `ort/`, `samples/`).
6. Les **écrans de résultats complets** (non recadrés) sont **acceptés automatiquement**
   pour **MotoGP 20 et MotoGP 24** si le tableau est détecté (`layout.ok === true`,
   `layout.game === "motogp20"` ou `"motogp24"`). Une capture dont le tableau n'est pas
   détecté (HUD de course, menu, décor seul) reste **refusée proprement**
   (`layout.ok === false`, 0 ligne, raison `not_cropped_scoreboard` ou
   `no_rows_detected`) : afficher le conseil de cadrage, ne rien enregistrer.

---

## 1. Ce qu'est l'IA actuelle (et ce qu'elle n'est pas)

**Architecture réelle** : pipeline hybride **neuro-symbolique**, pas un Transformer/LLM.

```
Capture recadrée (RGBA)
  ├─ layout déterministe     packages/core/src/layout.ts (MotoGP 24 recadré)
  │                          packages/core/src/layoutMotogp20.ts (MotoGP 20, dispatch auto)
  │                          packages/core/src/layoutMotogp24Fullscreen.ts (MotoGP 24 plein écran)
  ├─ extraction d'encre      packages/core/src/ink.ts (par cellule, fonds locaux)
  ├─ garde-fou qualité       packages/core/src/quality.ts (résolution / netteté)
  ├─ OCR : 2 CRNN + CTC      packages/ocr/src/onnx.ts + onnxruntime-web (WASM SIMD, 1 thread)
  │     • numeric : 4 conv + BiGRU(96) + CTC, 213 785 params, 839 Ko, entrée 1×32×192
  │     • names   : 4 conv + BiGRU(96) + CTC, 246 209 params, 966 Ko, entrée 1×32×320
  ├─ décodage contraint      packages/ocr/src/ctc.ts + packages/core/src/grammar.ts
  ├─ parsing                 packages/core/src/parse.ts
  ├─ TTA adaptative          packages/core/src/tta.ts (uniquement cellules borderline)
  ├─ consensus cellules      packages/core/src/consensus.ts (modes d'encre alternatifs + TTA
  │                          élargie sur cellules qui seraient signalées ; promotion sur accord)
  └─ validation / cohérence  packages/core/src/validate.ts → review.fields
```

- **Pas d'OpenCV, pas de WASM lourd** : image traitée en TypeScript pur.
- **Pas de sémantique** : l'IA ne comprend ni le décor, ni les règles, ni les noms
  officiels. Elle lit des glyphes dans des cellules et applique des règles déterministes.
- **Pas d'inférence de session** : `session` est une métadonnée d'entrée que le site doit
  fournir (`race` / `quali` / `sprint`) ; elle est recopiée dans le JSON.
- **Plein écran accepté pour les deux jeux** : MotoGP 20 (carte P1 + liste P2+ + décor)
  et MotoGP 24 (table à droite + pilote à gauche, ligne P1 intégrée) sont détectés
  automatiquement ; une image sans tableau de résultats reste refusée proprement.
- **Périmètre** : MotoGP 24 recadré ou plein écran, MotoGP 20 recadré ou plein écran,
  interface française, symboles `♥`/`▲` couverts, pas d'emojis/glyphes non latins, pas
  d'autres jeux.
- **Poids et perf** : ~1,8 Mo de modèles + runtime WASM (~3,9 Mo gzip) mis en cache après
  premier chargement ; ~150–300 ms par capture une fois les modèles chargés (Node / PC de
  test), pipeline entièrement dans un Web Worker.

> **Évolution IA** : un VLM/LLM n'est **pas** prévu au runtime. Si le CRNN plafonne un
> jour, la voie prévue est un petit Transformer OCR ou un mini-VLM **opt-in / hors-ligne**
> (professeur pour distillation), jamais un remplacement du chemin par défaut. Ne code
> donc pas le site en supposant une API LLM : le contrat est le JSON ci-dessous, stable.

---

## 2. Le contrat JSON (`schema: 1`)

Types de référence dans le dépôt : `packages/core/src/types.ts`. Le JSON exporté par
l'app est exactement `ScoreboardResult` (sans les champs de diagnostic `layout`,
`quality`, `cells`, `timingsMs`, qui ne sont utilisés que par l'app/le CLI).

### 2.1 Enveloppe

```jsonc
{
  "schema": 1,
  "session": "race",            // "race" | "quali" | "sprint" | null (recopié de l'option)
  "rows": [ /* ScoreboardRow[] — voir 2.2 */ ],
  "review": {
    "needed": true,             // true = au moins un champ critique à faire confirmer
    "fields": [
      { "row": 0, "field": "number", "reason": "low_confidence" }
      // row = row.index (0-based dans rows), field = "pos"|"number"|"driver"|"result"|"bestLap"
      // cas layout raté : { "row": -1, "field": "pos", "reason": "layout_not_found" }
    ]
  }
}
```

- `rows` est dans l'ordre des lignes détectées à l'écran (`row.index` = 0, 1, 2, …).
- `review.needed === false` ⇔ tous les champs **critiques** sont sûrs et cohérents
  (le pilote peut malgré tout être imparfait).
- `driver` est **optionnel** : il n'apparaît jamais dans `review.fields` et ne bloque
  jamais l'export ni l'enregistrement.

### 2.2 Une ligne `ScoreboardRow`

```jsonc
{
  "index": 0,
  "pos":    { "value": 1, "raw": "1", "confidence": 0.998, "status": "ok" },
  "number": { "value": "54", "raw": "54", "confidence": 0.5, "status": "low_confidence" },
  "driver": { "value": "Determinator", "raw": "terminátor", "confidence": 0.71,
              "status": "low_confidence", "match": null },
  "result": { "raw": "14:51.623", "kind": "time", "ms": 891623,
              "confidence": 0.994, "status": "ok" },
  "bestLap": { "raw": "01:26.438", "ms": 86438, "status": "ok",
               "confidence": 0.99, "fastestVisible": true }
}
```

#### `pos` — position (critique)

- `value`: entier `1..30` ou `null` ; `raw`: texte lu ; `confidence`: 0..1 ;
- `status`: `ok` | `low_confidence` | `invalid` | `empty` (le type prévoit aussi
  `unreadable`, non émis en pratique).

#### `number` — numéro de badge (critique)

- `value`: chaîne de 1 à 3 chiffres (ex. `"86"`, `"7"`, `"54"`) ou `null` — c'est une
  **chaîne**, pas un nombre (les zéros de tête sont rares mais le type l'impose) ;
- `raw`, `confidence`, `status` comme `pos` ;
- **MotoGP 20, ligne P1** : le numéro n'existe que sous forme de **sticker custom** ;
  sa confiance est plafonnée à `0,5`, donc `status` est toujours `low_confidence`,
  `value` vaut `null` et `raw` contient la suggestion (souvent correcte, à confirmer).
  Ce n'est **pas** une panne d'OCR : c'est une politique volontaire. Voir § 4.2.

#### `driver` — pilote (**optionnel / indicatif**)

- `value`: nom lu ou `null` ; `raw` ; `confidence` ; `status` ;
- `match`: `null` ou `{ driverId?, name, method: "roster", distance }` uniquement si
  l'option `roster` est fournie (matching flou conservateur, jamais réécrit sans le
  documenter). Sans `roster`, toujours `null`.
- Ne jamais utiliser `driver` pour bloquer, filtrer ou refuser une ligne. Le site résout
  le pilote officiel par le **numéro** ; `driver` sert de bonus/indice ou de départage
  quand un numéro est dupliqué (voir § 4.6).

#### `result` — résultat / écart / statut (critique)

| Champ | Type | Règle |
|---|---|---|
| `raw` | `string` | texte lu tel quel |
| `kind` | `time` \| `gap` \| `lap_gap` \| `status` \| `empty` \| `unknown` | type structuré |
| `ms` | `number \| null` | millisecondes pour `time` et `gap` **seulement si `status === "ok"`** |
| `laps` | `number \| null` (optionnel) | nombre de tours pour `+N LAP(S)` (`kind: "lap_gap"`), `null` si non fiable |
| `code` | `string \| null` (optionnel) | pour `kind: "status"` : `nc`, `dnf`, `dns`, `dsq`, `ret`, `out`, `wd`, `no_time` |
| `confidence` | `number` | 0..1 |
| `status` | `ok` \| `low_confidence` \| `invalid` \| `empty` | voir § 2.3 |

- `kind: "time"` : temps absolu (total de course, ou temps de pole en qualifs) —
  `mm:ss.mmm`, `h:mm:ss.mmm`, `m:ss.mmm` acceptés ;
- `kind: "gap"` : `+0.332`, `+12.559`, `+1:02.345` ;
- `kind: "lap_gap"` : `+1LAP`, `+2LAPS` (`ms` null, utiliser `laps`) ;
- `kind: "status"` : `NC`, `DNF`, `DNS`, `DSQ`, `DQ`→`dsq`, `RET`, `OUT`, `WD`, et le
  placeholder `--:--.---` → `code: "no_time"` ; `ms` null ;
- `kind: "empty"` : case vide (statut `empty` généralement, ou non signalée uniquement
  pour la pole en qualifs — voir § 4.1) ;
- `kind: "unknown"`, `status: "invalid"` : texte non reconnu par les formats ; ne pas
  l'utiliser (le `raw` reste affichable pour correction).

#### `bestLap` — meilleur tour (critique)

| Champ | Type | Règle |
|---|---|---|
| `raw` | `string` | texte lu tel quel |
| `ms` | `number \| null` | ms **seulement si `status === "ok"`** |
| `status` | `ok` \| `no_lap` \| `low_confidence` \| `invalid` \| `empty` | `no_lap` = placeholder `--:--.---` lu avec confiance |
| `confidence` | `number` | 0..1 |
| `fastestVisible` | `boolean` | `true` pour le plus petit `ms` valide **parmi les lignes visibles** du crop |

- `no_lap` est **valide** : afficher « pas de tour » / `--:--.---` ; `ms` null,
  `fastestVisible` false. Ne pas confondre avec `empty`/`invalid`/`low_confidence` qui
  sont, eux, à faire confirmer.
- `fastestVisible` ne prétend **jamais** au tour le plus rapide global : une capture
  partielle (top 5, etc.) ne compare que les lignes visibles.

#### Statuts : signification uniforme

| `status` | Signification | Ce que le site fait |
|---|---|---|
| `ok` | lu avec confiance ≥ seuil du champ et cohérent | utilisable tel quel |
| `low_confidence` | confiance sous le seuil, OU réparation grammaire (plafonnée ≤ 0,5), OU rétrogradé par une règle de cohérence | `value`/`ms` sont `null` ; afficher `raw` comme **suggestion** à confirmer |
| `invalid` | texte non conforme au format attendu | `raw` à corriger manuellement |
| `empty` | case vide | à compléter par l'humain (sauf pole vide en qualifs, § 4.1) |
| `unreadable` / `no_lap` | réservé (bestLap : `no_lap` valide) | voir ci-dessus |

**Prédicat « valeur utilisable »** (à recopier côté site, ne pas improviser) :

```ts
const isUsablePos    = (r) => r.pos.status === 'ok' && r.pos.value !== null;
const isUsableNumber = (r) => r.number.status === 'ok' && r.number.value !== null;
const isUsableResult = (r) => r.result.status === 'ok';       // utiliser ms/laps/code selon kind
const isUsableLapMs  = (r) => r.bestLap.status === 'ok' && r.bestLap.ms !== null;
const isNoLap        = (r) => r.bestLap.status === 'no_lap'; // valide, pas une erreur
```

### 2.3 `review.fields` — codes de raison

`{ row, field, reason }` — `row` = `row.index` (pas la position !), `row: -1` = layout
non détecté. `driver` n'y figure pas (optionnel).

| `reason` | Champ | Sens |
|---|---|---|
| `layout_not_found` | `pos`, `row: -1` | aucun layout reconnu (voir `layout.ok`, `layout.warnings`) |
| `low_confidence` | tous critiques | confiance sous le seuil / sticker P1 / réparation grammaire / rétrogradation |
| `<field>_empty` (`pos_empty`, `number_empty`, `result_empty`, `bestLap_empty`) | idem | case vide |
| `<field>_invalid` (`pos_invalid`, `number_invalid`, `result_invalid`, `bestLap_invalid`) | idem | format invalide / illisible |
| `result_unparsed` | `result` | statut `ok` mais type `unknown` (ne devrait pas arriver) |
| `time_implausible` | `result` | temps absolu < 20 s |
| `gap_implausible` | `result` | écart > 1 h |
| `gap_exceeds_time` | `result` | écart supérieur au temps total affiché dans le crop |
| `gap_not_monotonic` | `result` | écarts non croissants (attribution pic vs chute : un seul voisin visé) |
| `result_before_bestLap` + `bestLap_after_result` | `result` + `bestLap` | meilleur tour > temps de course (hors qualifs) |
| `bestLap_implausible` | `bestLap` | hors `[20 s, 10 min]` |
| `bestLap_outlier` | `bestLap` | écart > ±25 % de la médiane du crop (≥ 3 tours valides) |
| `position_not_increasing` | `pos` | position non strictement croissante |
| `position_gap` | `pos` | position sautée (signalement **sans** rétrogradation) |

> Une cellule rétrogradée par cohérence garde son `raw` et passe `status: "low_confidence"`,
> `value`/`ms` à `null`. L'IA **ne réécrit jamais** une valeur.

---

## 3. Intégration dans le site : parcours recommandé

```
[1] Capture recadrée + session choisie par l'utilisateur
        ▼
[2] Hevy → PipelineResult / ScoreboardResult
        ▼
[3] layout.ok === false ?  ── oui ──► afficher conseil de cadrage, bloquer l'enregistrement
        │ non
        ▼
[4] Résoudre le pilote officiel via row.number.value (si ok) dans la base du site
        ▼
[5] Écran de revue :
      • pré-remplir les valeurs utilisables (status ok, bestLap no_lap)
      • pour chaque champ non-ok : afficher raw comme suggestion + demander confirmation
      • mettre en avant review.fields ; afficher les conseils qualité (non bloquants)
        ▼
[6] L'humain valide / corrige quelques secondes → enregistrement
```

### 3.1 Appeler l'IA

- **Dans l'app fournie** (même origine) : dépôt/glisser-déposer/collage, revue éditable,
  export JSON/CSV. C'est le moyen le plus simple pour un usage humain.
- **Dans ton site (automatisé)** : voir § 5 (réutiliser le moteur TypeScript dans un
  Web Worker). Il n'existe **pas** aujourd'hui d'API iframe/postMessage ni d'API HTTP :
  le JSON s'obtient en appelant le moteur ou via l'export JSON/CSV de l'app.

### 3.2 Construire une charge utile d'enregistrement

Exemple de mapping côté site (adapte aux types de ta base) :

```ts
import type { ScoreboardResult, ScoreboardRow } from '@hevy/core'; // ou recopie des types

type SiteRow = {
  pos: number | null;
  number: string | null;
  driverName: string | null;   // résolu via ta base à partir du numéro
  resultMs: number | null;
  resultCode: string | null;
  resultLaps: number | null;
  bestLapMs: number | null;
  noLap: boolean;
  needsReview: boolean;
};

export function toSiteRows(sb: ScoreboardResult): SiteRow[] {
  return sb.rows.map((r) => ({
    pos: r.pos.status === 'ok' ? r.pos.value : null,
    number: r.number.status === 'ok' ? r.number.value : null,
    driverName: resolveOfficialDriver(r), // ta base ; jamais bloquant
    resultMs: r.result.status === 'ok' && (r.result.kind === 'time' || r.result.kind === 'gap')
      ? r.result.ms : null,
    resultCode: r.result.status === 'ok' && r.result.kind === 'status' ? r.result.code ?? null : null,
    resultLaps: r.result.status === 'ok' && r.result.kind === 'lap_gap' ? r.result.laps ?? null : null,
    bestLapMs: r.bestLap.status === 'ok' ? r.bestLap.ms : null,
    noLap: r.bestLap.status === 'no_lap',
    needsReview: sb.review.fields.some((i) => i.row === r.index),
  }));
}
```

- **Ne jamais** enregistrer une valeur non-ok sans passage humain : dans l'écran de revue,
  pré-remplis le champ avec `raw` (suggestion) mais marque-le « à confirmer » ; ne
  l'enregistre qu'après validation/correction. C'est exactement ce que fait l'app Hevy.
- `review.needed === false` : tu peux activer le bouton d'enregistrement direct, mais
  garde l'écran de revue disponible (le pilote peut être imparfait sans conséquence).
- Ne pas utiliser `confidence` pour réinventer un seuil : la règle est binaire
  (`status === "ok"`), les seuils sont déjà calibrés dans le moteur.
- Si l'humain corrige une valeur, c'est **sa** correction qui fait foi ; ne rappelle pas
  l'IA pour « confirmer » (elle ne fera que relire la même image).

### 3.3 Afficher les avertissements de cadrage / qualité

Le pipeline (non le JSON exporté) expose aussi :

- `layout.ok`, `layout.warnings: string[]`, `layout.game: "motogp24" | "motogp20"` ;
- `quality: { ok, issues, rowPitch, sharpness } | null` (`null` si layout raté).

Codes `layout.warnings` connus : `image_too_small`, `not_cropped_scoreboard`,
`no_rows_detected`, `irregular_row_pitch`, `badge_fallback`, `suspicious_scale`.
Codes `quality.issues` : `low_resolution`, `blurry` — **non bloquants**, simples conseils.

Libellés français prêts à l'emploi : `apps/web/src/lib/hints.ts`
(`LAYOUT_WARNING_LABELS`, `QUALITY_ISSUE_LABELS`, `REASON_LABELS`). Exemples :

- `not_cropped_scoreboard` → « Tableau non détecté — les écrans de résultats MotoGP 20
  complets sont acceptés automatiquement ; sinon dépose uniquement le bloc de résultats
  (positions → meilleur tour). »
- `layout_not_found` → « Tableau non détecté — vérifie le cadrage ».

Après l'appel, `review.fields` contient déjà `{row: -1, field: "pos", reason:
"layout_not_found"}` et `rows` est vide.

---

## 4. Cas particuliers à ne pas rater

### 4.1 Session et pole en qualifs

- **Toujours transmettre la session** (`race`, `quali`, `sprint`) dès que l'utilisateur
  la connaît. L'IA ne l'infère pas et la recopie dans `session`.
- En **qualifs**, la ligne pole (P1) n'a légitimement **pas** de résultat dans la colonne
  résultat : `result.kind === "empty"`, `status === "empty"`, mais **aucune revue n'est
  demandée** *si et seulement si* `session === "quali"` et `pos.value === 1` (statut ok).
  - Si le site appelle avec `session: null` ou `"race"`, cette même case sera signalée
    `result_empty` (à confirmer). D'où l'intérêt de passer la bonne session.
- Hors qualifs, une case résultat vide reste suspecte (`result_empty`).

### 4.2 MotoGP 20 : P1 sticker (toujours signalé)

- Écran MotoGP 20 : carte **P1 à gauche** (le numéro n'est qu'un **sticker custom**, pas
  un badge propre) + liste **P2+ à droite** (badges normaux).
- Le moteur plafonne la confiance du numéro P1 à `0,5` (`STICKER_MAX_CONFIDENCE`) : il
  est donc **toujours** `low_confidence`, `value: null`, `raw` = suggestion. Les 10
  stickers du jeu de test sont lus justes en brut, mais **jamais auto-acceptés**.
- Côté site : affiche `raw` comme suggestion à confirmer (l'humain valide en une
  seconde), ne considère pas cela comme une panne, ne « débloque » pas ce champ avec un
  seuil plus bas (voir § 6).
- Les badges P2+ sont, eux, acceptés normalement (`ok` si confiance suffisante).
- Le nom du pilote P1 MotoGP 20 est souvent bruité (pseudos, accents) : champ optionnel,
  ignorable — le site résout via le numéro une fois confirmé.

### 4.3 Capture non recadrée / plein écran → acceptée si le tableau est détecté, sinon refus propre

- **MotoGP 20 plein écran (écran de résultats complet)** : accepté automatiquement.
  Le détecteur (`layoutMotogp20.ts`) gère les captures non recadrées : carte P1 à
  gauche + liste P2+ à droite, décor/drapeaux/écuries autour, échelles et pitch
  variables (corpus de 34 captures plein écran, 295 lignes : 34/34 détectées). Le JSON
  est identique au cas recadré (`layout.game === "motogp20"`).
- **MotoGP 24 plein écran (écran de résultats complet)** : accepté automatiquement
  (Build 1.6.0). Table à droite avec P1 en 1re ligne, pilote/décor à gauche ; `bestLap`
  y est extrait en `localOpen(5)` pour les tuiles surlignées. Corpus de 14 captures
  plein écran, 130 lignes : 14/14 layouts, **130/130 lignes cœur** (0 fausse acceptation).
- **Écrans sans tableau de résultats** (HUD de course, menu, décor seul) : **rejetés
  proprement** — `layout.ok === false`, `layout.warnings` contient
  `not_cropped_scoreboard` ou `no_rows_detected`, `rows: []`, `quality: null`, revue
  `{row: -1, field: "pos", reason: "layout_not_found"}`.
- Côté site : dans tous les cas, se fier à `layout.ok` / `rows.length`. Si échec : message
  clair + conseil de cadrage, **désactiver** enregistrement/export, ne jamais afficher de
  lignes inventées. Garde-fous conservés : pas de lignes sur une image sans tableau,
  pas d'extension au-delà des lignes réelles (badges/texte exigés sur chaque ligne).
- Corpus plein écran MotoGP 20 (non suivi par git) : 34 captures / 295 lignes, 34/34
  layouts, 0 fausse acceptation critique sur les positions ; **32/34 captures sans aucun
  champ à revoir** hors sticker P1 MotoGP 20 (toujours `low_confidence` par politique) ;
  2 signalements restants légitimes (position illisible sur fond clair ; meilleur tour
  aberrant à l'écran rétrogradé par la validation). Le raffinement par consensus
  (Build 1.5.0) et le fine-tune numérique 1.6.0 ne changent pas le schéma JSON : le
  consensus peut seulement promouvoir une lecture fiable sur accord de plusieurs modes
  d'extraction, avec format complet exigé pour les temps ; en cas de doute, la cellule
  reste `low_confidence`/`empty` comme avant.

### 4.4 Lignes partielles / image trop serrée

- Une ligne coupée en haut/bas est ignorée (détection basée sur les badges) ; inclure
  toutes les lignes visibles dans le crop. Une capture ne montrant qu'une partie du
  classement est acceptée, mais `fastestVisible` ne vaut que parmi les lignes visibles.

### 4.5 Statuts, placeholders, écarts

- `NC`, `DNF`, `DNS`, `DSQ`/`DQ`, `RET`, `OUT`, `WD` → `result.kind: "status"`,
  `code` normalisé (`nc`, `dnf`, `dns`, `dsq`, `ret`, `out`, `wd`), `ms: null`.
- `--:--.---` au résultat → `kind: "status"`, `code: "no_time"` (`status: "ok"` si confiance).
- `--:--.---` au meilleur tour → `bestLap.status: "no_lap"` (valide).
- `+1LAP` / `+2LAPS` → `kind: "lap_gap"`, `laps: 1|2`, `ms: null`.
- Visa `status: "ok"` avant d'utiliser `ms`, `code`, `laps`, `value` : sinon ils sont `null`.
- `ms` est un entier en millisecondes ; pour l'affichage, formate côté site
  (`apps/web/src/lib/hints.ts` contient `formatMs`/`formatLapMs` si tu veux le même rendu).

### 4.6 Numéros dupliqués et divergences avec les résultats officiels

- **Un numéro n'est pas unique** : deux pilotes peuvent partager `#4`, `#2`, etc. ; et un
  numéro peut différer de la page officielle (Japon : badges 1/21/86 vs 30/78/89 ; USA :
  Zorreezy 86 vs 89 ; Portugal : badge 2 partagé vs 54 ; Tchéquie : P7 27 vs 31).
- **La vérité suit l'image**, pas la page officielle. Utilise `row.number.value` (si `ok`)
  pour retrouver le pilote dans ta base ; en cas de doublon, utilise `driver` (nom lu,
  indicatif) comme indice de départage, ou demande à l'humain. Ne suppose jamais une
  bijection numéro → pilote.
- Le nom officiel vient de **ta base** ; l'IA ne prétend pas le connaître.

### 4.7 Qualité d'image (résolution / flou)

- Le garde-fou qualité est **non bloquant** : il produit des conseils (`low_resolution`
  si pas de ligne < 36 px, `blurry` si netteté moyenne < 0,38), jamais un rejet ni un
  changement de statut. Les captures réelles et fixtures passent.
- Affiche ces conseils au-dessus de la revue si tu utilises `PipelineResult.quality`.

### 4.8 CSV (si ton site préfère ce format)

L'export CSV de l'app contient les colonnes :
`pos, number, driver, result_raw, result_kind, result_ms, result_code, best_lap_raw,
best_lap_ms, best_lap_status, fastest_visible, needs_review`.
Attention : `result_ms`/`best_lap_ms` sont vides hors `ok` (et pour `no_lap`), et
`needs_review` est au niveau ligne (pas champ). **Préfère le JSON** pour un traitement
programmatique fiable.

---

## 5. Intégrer le moteur dans ton site (runtime navigateur)

Deux niveaux, selon ton besoin.

### 5.1 Niveau 1 — l'app Hevy telle quelle

Déploie `apps/web` (statique, Vite) et utilise l'interface fournie (upload/collage, revue
éditable, export JSON/CSV, exemples). C'est prêt pour un usage humain ; aucun backend.
Si ton site est une autre origine et que tu veux juste récupérer le JSON, l'utilisateur
peut copier/télécharger le JSON exporté. **Il n'y a pas d'iframe/postMessage aujourd'hui.**

### 5.2 Niveau 2 — appeler le moteur directement (recommandé pour l'automatisation)

Les packages `@hevy/core` et `@hevy/ocr` ne sont **pas publiés sur npm** (workspaces
privés, sources TS). Pour les utiliser dans ton site :

1. **Copie/vendorise** ces dossiers dans ton dépôt (ou ajoute-les comme workspace) :
   - `packages/core/src/**` → logique pure, zéro DOM ;
   - `packages/ocr/src/**` → CTC + wrapper ONNX ;
   - `apps/web/src/worker.ts` et `apps/web/src/lib/workerClient.ts` → modèle d'intégration
     Worker (à adapter aux chemins de ton site) ;
   - dépendances : `onnxruntime-web` (navigateur) ou `onnxruntime-node` (Node/CLI).
2. **Sers les fichiers statiques** à la racine choisie (`baseUrl`) :
   - `models/manifest.json` (UTF-8, `cache: "no-cache"`), `models/ultraflash-numeric.onnx`,
     `models/ultraflash-names.onnx` — depuis `apps/web/public/models/` ;
   - `ort/ort-wasm-simd-threaded.wasm` et `ort/ort-wasm-simd-threaded.mjs` — générés par
     `npm run copy-ort` (ou `node tools/copy-ort.mjs`) dans `apps/web/public/ort/`
     (généré, ignoré par git) ; sur ton site, sers-les avec le bon type MIME
     (`application/wasm`) et un cache long ;
   - le worker et les assets doivent être servis en **HTTPS** (ou `localhost`) pour un
     usage normal du navigateur ; pas besoin d'en-têtes COOP/COEP : le runtime ORT est
     configuré en **WASM SIMD 1 thread**, pas en threads partagés.
3. **Configure ORT** exactement comme `apps/web/src/worker.ts` :

```ts
// worker.ts (dans ton Web Worker)
import { recognizeScoreboard, type PipelineOptions, type RGBAImage } from '@hevy/core';
import { createOnnxRecognizer, type ModelManifest, type OrtLike } from '@hevy/ocr';
import * as ort from 'onnxruntime-web/wasm';

const base = '<https://ton-site>/'; // racine où sont servis models/ et ort/
ort.env.wasm.wasmPaths = `${base}ort/`;
ort.env.wasm.numThreads = 1;   // pas de COOP/COEP requis, prévisible sur vieux PC
ort.env.wasm.simd = true;
ort.env.logLevel = 'error';

const manifest = await (await fetch(`${base}models/manifest.json`, { cache: 'no-cache' })).json() as ModelManifest;
const v = encodeURIComponent(manifest.updatedAt ?? `v${manifest.version}`); // cache-bust après réentraînement
const recognizer = await createOnnxRecognizer({
  ort: ort as unknown as OrtLike,
  manifest,
  resolveModel: (_task, entry) => `${base}models/${entry.file}?v=${v}`,
  sessionOptions: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
});

// Une fois par capture :
const result = await recognizeScoreboard(image, recognizer.recognize, { session: 'race' });
// result.scoreboard = le JSON schema:1 ; result.layout / result.quality / result.timingsMs en diagnostic
```

4. **Conversion image → `RGBAImage`** côté page (hors worker) :

```ts
import type { RGBAImage } from '@hevy/core';

async function fileToRgbaImage(file: Blob): Promise<RGBAImage> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return { width, height, data };
}
```

5. **Client Worker** : reprends `apps/web/src/lib/workerClient.ts` (messages
   `init`/`recognize`/`result`, transfert zéro-copie du buffer). `createWorkerClient()`
   expose `ready: Promise<number>` (ms de chargement des modèles) et
   `recognize(image, options): Promise<PipelineResult>`.

   ⚠️ `recognize` **transfère** `image.data.buffer` au worker : après l'appel, l'image
   côté page est détachée (ne la réutilise pas ; relis le fichier si besoin).

6. **Options** de `recognizeScoreboard` (`PipelineOptions`) :
   - `session?: 'race' | 'quali' | 'sprint' | null` — **fournis-la** (§ 4.1) ;
   - `game?: 'auto' | 'motogp24' | 'motogp20'` — défaut `auto` : essaie MotoGP 20 puis
     MotoGP 24 ; laisse `auto` en général ;
   - `thresholds?: Partial<DetectionThresholds>` — réservé au moteur/calibration ; ne les
     abaisse **jamais** sous 0,5 (voir § 6) ;
   - `roster?: string[]` — optionnel, active un matching flou `driver.match` (jamais
     bloquant, jamais réécrit sans trace) ; le site résout déjà par numéro, ce n'est
     généralement pas utile.

### 5.3 Niveau 3 — Node / CLI (batch, tests, back-office)

Le même pipeline tourne en Node avec `onnxruntime-node` (non embarqué dans le bundle web) :

```bash
npm run run-image -- data/crops/motogp24/thaiGP_race.png --session race --debug
npm run eval -- --dataset fixtures/synthetic
npm run eval -- --dataset data/annotations/real --verbose
npm run eval -- --dataset data/annotations/motogp20 --verbose
```

`tools/run-image.ts` imprime le JSON `ScoreboardResult` sur stdout (diagnostics sur stderr
avec `--debug`). En Node, `recognizer.recognize` est le même contrat (`RecognizeBatch`).
La promesse produit reste **100 % client** pour l'app web ; Node sert à l'évaluation, aux
tests et à d'éventuels scripts internes (pas de serveur d'inférence prévu).

### 5.4 Chargement, cache, taille

- Modèles : ~1,8 Mo au total (839 Ko + 966 Ko) ; runtime ORT : ~3,9 Mo gzip ; le
  navigateur les met en cache après le premier chargement.
- Les fichiers modèles sont versionnés par `manifest.updatedAt` (`?v=...`) ; le manifeste
  est fetché en `no-cache` pour éviter un cache périmé après réentraînement.
- Le premier `ready` peut prendre un peu de temps (téléchargement + init ONNX) : affiche
  un état « préparation du moteur… » et n'envoie pas de capture avant `await ready`.
- Après la première capture, l'inférence est ~150–300 ms (PC de test) ; plusieurs
  captures peuvent être traitées à la suite.

---

## 6. Garde-fous à ne jamais contourner

Ces règles sont des invariants du produit et du moteur (détail dans `AGENTS.md`) :

1. **Jamais de chiffre inventé** : une valeur dont `status !== "ok"` (ou un
   `bestLap.status` hors `ok`/`no_lap`) ne doit jamais être présentée comme fiable ni
   auto-enregistrée. `raw` est une suggestion pour l'humain.
2. **Ne pas modifier les seuils pour « débloquer »** : `DEFAULT_THRESHOLDS` (pos 0,65 ·
   numéro 0,60 · résultat 0,80 · meilleur tour 0,80 · pilote 0,75) et le plafond
   `STICKER_MAX_CONFIDENCE = 0.5` sont calibrés. Tous les seuils doivent rester **> 0,5**
   pour que les réparations grammaire (plafonnées ≤ 0,5) restent toujours signalées.
3. **Ne pas baisser le plafond P1 MotoGP 20** : le sticker reste toujours `low_confidence`.
4. **Ne jamais accepter une capture dont `layout.ok === false`** : pas de lignes
   inventées, pas de « au cas où ». Les écrans MotoGP 20 et MotoGP 24 plein écran sont
   acceptés uniquement via les détecteurs (`layout.game`, `layout.ok === true`), jamais
   par contournement du garde-fou `not_cropped_scoreboard`.
5. **Ne pas réécrire une valeur** : les corrections sont humaines (côté site ou revue
   Hevy). Le moteur rétrograde, il ne réécrit pas.
6. **Ne pas modifier `ink.ts` / `grammar.ts` / `parse.ts` sans respecter les contrats de
   synchronisation** (`training/ink.py`, grammaires miroir de `parse.ts`, tests, fixtures,
   ré-entraînement) — voir `AGENTS.md`. Une modification de la distribution d'entrée
   exige un ré-entraînement et une mise à jour de `manifest.modelVersion`.
7. **Données réelles hors git** : ne jamais committer `data/crops/**`, les images/JSON de
   `data/annotations/*` (hors README), `training/.cache/`, `training/runs/`, `dist/`,
   `ort/`. Ne jamais pousser (`push`) : les commits sont locaux, l'utilisateur pousse.
8. **Build** : nommage `Build X.Y.Z — résumé court` ; un lot = un commit. `X` (majeure)
   pour toute rupture de schéma JSON ; `Y` pour une fonctionnalité ; `Z` pour doc/fix.
   Le Build applicatif (`package.json`, `brand.ts`, `CHANGELOG.md`) et la version des
   poids (`manifest.modelVersion`) sont indépendants.
9. **100 % client** : pas de télémétrie, pas d'appel réseau hors fichiers statiques
   (`models/`, `ort/`, `samples/`). Pas de LLM/VLM/API au runtime.

---

## 7. Checklist d'acceptation (à tester côté site avant de livrer)

- [ ] **JSON nominal** : un JSON `review.needed === false` remplit les champs et active
      l'enregistrement ; aucun champ n'est altéré.
- [ ] **Champ non-ok** : un `number` en `low_confidence` (sticker P1 MotoGP 20, `value:
      null`, `raw: "54"`) affiche `raw` comme suggestion, marque le champ « à confirmer »
      et **refuse** d'enregistrer `54` sans validation humaine.
- [ ] **Layout raté** : `layout.ok === false` / `review.fields[0].reason ===
      "layout_not_found"` → aucun enregistrement, message + conseil de cadrage affichés.
- [ ] **Session qualifs** : pole P1 vide avec `session: "quali"` → `result_empty` **non**
      signalé ; avec `session: null` ou `"race"` → signalé (comportement attendu).
- [ ] **`no_lap`** : `bestLap.status === "no_lap"` affiché comme « pas de tour » valide,
      pas comme une erreur.
- [ ] **Statuts** : `NC`/`DNF`/`DNS`/`DSQ`/`RET`/`OUT`/`WD` et `--:--.---` correctement
      affichés (jamais un `ms` null présenté comme un chrono).
- [ ] **Qualité** : `quality.issues` (`low_resolution`, `blurry`) affiche un conseil sans
      bloquer ni changer les statuts.
- [ ] **Doublons** : deux lignes avec le même numéro ne plantent pas la résolution du
      pilote ; le départage par `driver` ou la demande humaine est géré.
- [ ] **Transfert** : après `recognize(image)`, l'appelant ne réutilise pas le buffer
      transféré ; rafraîchir/relancer une capture fonctionne.
- [ ] **Hors ligne après premier chargement** : aucune requête hors `models/`, `ort/`,
      `samples/` ; l'inférence fonctionne sans serveur.
- [ ] **Non-régression** : `npm run typecheck`, `npm test` (100 tests), `npm run build`
      passent côté dépôt Hevy ; si tu as touché au moteur, `npm run eval` sur
      `fixtures/synthetic`, `data/annotations/real`, `data/annotations/motogp20` + test
      navigateur.

---

## 8. Carte éclair du dépôt Hevy

| Je veux… | Fichier / commande |
|---|---|
| Contrat JSON, types | `packages/core/src/types.ts` |
| Pipeline complet (layout → encre → OCR → parse → validate) | `packages/core/src/pipeline.ts` (`recognizeScoreboard`) |
| Layouts | `packages/core/src/layout.ts` (MotoGP 24 recadré), `layoutMotogp20.ts` (MotoGP 20), `layoutMotogp24Fullscreen.ts` (MotoGP 24 plein écran) |
| Encre / normalisation | `packages/core/src/ink.ts` |
| Parsing / grammaires | `packages/core/src/parse.ts`, `grammar.ts` |
| Cohérence / revue | `packages/core/src/validate.ts` |
| Qualité d'entrée | `packages/core/src/quality.ts` |
| TTA adaptative | `packages/core/src/tta.ts` |
| Consensus cellules incertaines | `packages/core/src/consensus.ts` |
| OCR + CTC contraint | `packages/ocr/src/onnx.ts`, `ctc.ts` |
| Worker navigateur + client | `apps/web/src/worker.ts`, `apps/web/src/lib/workerClient.ts` |
| UI, revue, exports | `apps/web/src/` (composants, hooks, `lib/export.ts`, `lib/hints.ts`) |
| Modèles livrés + manifeste | `apps/web/public/models/` |
| Runtime ORT copié au build | `tools/copy-ort.mjs` → `apps/web/public/ort/` |
| CLI / éval / data | `tools/run-image.ts`, `tools/eval.ts`, `data/` |
| Entraînement / fine-tune | `training/README.md`, `training/train.py`, `tools/export-real-crops.ts` |
| Invariants et processus | `AGENTS.md` |

Commandes utiles : `npm run dev`, `npm run typecheck`, `npm test`, `npm run build`,
`npm run eval`, `npm run run-image -- <image> --session race --debug`, `npm run check-data`.

---

## 9. FAQ rapide de l'agent d'intégration

**Q : Puis-je appeler Hevy depuis mon backend ?**
R : Le produit est conçu **100 % client** (le navigateur de l'utilisateur). Le pipeline
est du TypeScript importable et peut tourner en Node avec `onnxruntime-node` pour des
scripts/tests, mais ne prévois pas d'API HTTP ni de stockage d'images : la promesse est
qu'aucune image ne quitte la machine.

**Q : Pourquoi le `value` est `null` alors que `raw` est bon ?**
R : C'est volontaire : confiance sous le seuil, réparation grammaire plafonnée, sticker
P1 MotoGP 20, ou cohérence douteuse. Affiche `raw` comme suggestion et fais confirmer.

**Q : Mon site a un LLM/une API Vision, je peux l'utiliser à la place ?**
R : Ne le fais pas pour les champs critiques : le contrat ci-dessus est la source de
vérité et le moteur est conçu pour ne jamais inventer. Un LLM/VLM au runtime casserait
100 % local, la latence et la prédictibilité. Si un jour un VLM arrive, ce sera en mode
opt-in/hors-ligne, jamais comme remplacement silencieux.

**Q : Comment gérer les nouveaux circuits ou de nouveaux jeux ?**
R : MotoGP 24 et MotoGP 20 sont reconnus automatiquement (`layout.game`). Pour un autre
jeu/format, il faut ajouter un détecteur + une politique d'encre + de la vérité terrain
(dépôt dans `data/`, voir `data/README.md`), puis évaluer/fine-tuner — ne pas tenter de
parser à l'aveugle côté site.

**Q : Et les captures plein écran ?**
R : Les écrans de résultats **MotoGP 20** et **MotoGP 24** complets (non recadrés) sont
acceptés automatiquement (`layout.ok === true`, `layout.game` renseigné). Un écran sans
tableau (HUD, menu) reste refusé proprement (`not_cropped_scoreboard`/`no_rows_detected`),
jamais de lignes inventées.

**Q : `driver` est faux, est-ce grave ?**
R : Non. Le pilote est **optionnel/indicatif** ; la seule source fiable est le numéro
accepté (`status: "ok"`) recoupé avec ta base. Ne bloque jamais dessus et ne l'utilise
jamais pour écraser une position/un résultat.

**Q : Comment mesurer la qualité de l'IA / la version ?**
R : `apps/web/public/models/manifest.json` (`modelVersion`, `trainedOn`, `valExact`,
`realValExact`) ; métriques détaillées dans `README.md` et `AGENTS.md` ; évaluation
reproductible avec `npm run eval`.
