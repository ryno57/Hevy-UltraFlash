# Données — où déposer quoi

Tout ce qui est dans `data/` sert à entraîner, évaluer et améliorer les modèles.
Les images restent **locales** (ignorées par git) ; seuls les manifestes peuvent être versionnés.

```
data/
├─ captures.txt              ← LE fichier à remplir (1 ligne = 1 capture)
├─ crops/
│  ├─ motogp24/              ← captures MotoGP 24 déjà recadrées (PNG/JPG/WebP)
│  ├─ motogp20/              ← captures MotoGP 20 déjà recadrées (test de généralisation)
│  ├─ fullscreen_motogp24/   ← captures MotoGP 24 NON recadrées (table à droite + pilote, acceptées)
│  ├─ fullscreen_motogp20/   ← captures MotoGP 20 NON recadrées (écrans de résultats complets, acceptées)
│  └─ fullscreen/            ← captures NON recadrées non prises en charge (test de refus)
├─ results/                  ← snapshots des pages de résultats officiels (optionnel mais recommandé)
├─ annotations/              ← vérité terrain locale (ignorée par git), par jeu : real/, motogp20/…
├─ inbox/                    ← dépôt rapide, non suivi par git
└─ synthetic/                ← généré par training/generate_tables.py (non suivi)
```

## Dossiers de dépôt (résumé)

| Dossier | Quoi déposer | Ce que j'en fais |
|---|---|---|
| `crops/motogp24/` | captures MotoGP 24 recadrées (déjà 11 captures) | golden set réel + fine-tune |
| `crops/motogp20/` | captures MotoGP 20 **recadrées** (même cadrage) | vérité terrain lue à l'écran dans `data/annotations/motogp20/`, éval dédiée + fine-tune |
| `crops/fullscreen_motogp24/` | captures **plein écran MotoGP 24** non recadrées (pilote à gauche + table à droite, P1 en 1re ligne) | acceptées automatiquement (14 captures / 130 lignes testées : 14/14 layouts, 130/130 lignes cœur, 0 fausse acceptation) ; hors golden set recadré |
| `crops/fullscreen_motogp20/` | captures **plein écran MotoGP 20** non recadrées (carte P1 + liste P2+ + décor/drapeaux/écuries) | acceptées automatiquement (34 captures / 295 lignes testées : 34/34 layouts, 32/34 captures sans champ à revoir hors sticker P1, 0 fausse acceptation) ; hors golden set recadré |
| `crops/fullscreen/` | captures **plein écran** non prises en charge (sans tableau de résultats) | refus propre vérifié (`not_cropped_scoreboard` / `no_rows_detected`) ; pas dans le golden set |
| `inbox/` | dépôt en vrac, non suivi | je trie vers le bon dossier |

**Pas besoin de saisir les résultats à la main** : je lis l'écran pour créer les annotations
(vérité terrain) dans `data/annotations/<jeu>/`, en recoupant les pages officielles quand elles
existent — en cas de divergence, **l'écran fait foi** (badges, pseudos, statuts affichés).

## 1. Le format des captures (`captures.txt`)

Une ligne par capture, séparateur `|` :

```
# fichier | jeu | session | url_resultats | notes
crops/motogp24/race_001.png  | motogp24 | race  | https://exemple.fr/resultats/123 | ligne 1 incluse
crops/motogp24/quali_001.jpg | motogp24 | quali | https://exemple.fr/resultats/124 |
crops/motogp20/quali_001.png | motogp20 | quali | https://exemple.fr/resultats/118 | ligne 1 incluse
```

- `fichier` : chemin relatif à `data/` (ou au dossier du manifeste).
- `jeu` : `motogp24` ou `motogp20` (info de tri, le pipeline est le même).
- `session` : `quali`, `race` ou `sprint` (sert aux contrôles de cohérence et aux stats).
- `url_resultats` : la page officielle des résultats, accessible sans login de préférence.
  Si deux captures viennent de la même page, répète simplement l'URL.
  Si la page est dynamique ou risque de disparaître, enregistre un snapshot
  (PDF / HTML / CSV / capture) dans `data/results/` et ajoute son nom en `notes`.
- `notes` : optionnel (ligne 1 absente, pénalité, capture partielle, etc.).
- Les lignes vides et celles commençant par `#` sont ignorées.
- Vérifie ton manifeste avec `npm run check-data` (fichiers présents, dimensions, URLs, sessions).

## 2. Le cadrage attendu (important, pour `motogp20` et `motogp24`)

Les modèles sont entraînés **uniquement sur le bloc de résultats recadré** :

| Inclure | Exclure |
|---|---|
| Colonne **position** (chiffres à gauche) | Panneau pilote à gauche (MotoGP 20) |
| **Badge numéro** + nom du pilote | Drapeaux, écuries, barres latérales |
| Colonne **temps / écart / statut** (`NC`, `DNF`…) | En-têtes, bandeaux, pub, fond inutile |
| Colonne **meilleur tour** (boîte noire) | Captures non recadrées ou inclinées |
| Toutes les lignes visibles, petite marge (~5–10 px) | Recadrage qui coupe une ligne en deux |

Exemple visuel : l’image d’exemple sur le site (`/samples/guide.png`) ou la 1re capture de référence.

## 3. Ce qui se passe ensuite

1. Je lis `captures.txt`, je lis chaque capture à l'écran et je recoupe avec les résultats officiels.
2. Les divergences (pénalité, DSQ, mise à jour tardive, badges différents) sont vérifiées ;
   la vérité suit **l'image**.
3. Les captures réelles servent de **golden set** (évaluation) et de **set de fine-tuning**
   (crops normalisés exportés via `npm run export-real`).
4. Les captures modifiées par IA (« stock bonus ») vont dans un bac `synth-ia`,
   sont vérifiées visuellement avant usage et ne sont **jamais** comptées dans les métriques réelles.

## 4. Annotations

La vérité terrain locale est dans `data/annotations/` (ignorée par git, voir
`data/annotations/README.md`) : `real/` pour MotoGP 24 et `motogp20/` pour MotoGP 20.
Les scans MotoGP 24 plein écran de `data/crops/fullscreen_motogp24/` et MotoGP 20 plein
écran de `data/crops/fullscreen_motogp20/` sont acceptés automatiquement (Build 1.6.0 :
130/130 lignes cœur MotoGP 24, 32/34 captures MotoGP 20 sans champ à revoir hors sticker
P1) ; ceux de `data/crops/fullscreen/` servent à vérifier que le pipeline refuse
proprement les captures sans tableau (aucune ligne inventée).
