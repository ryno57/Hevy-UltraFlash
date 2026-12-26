# Données — où déposer quoi

Tout ce qui est dans `data/` sert à entraîner, évaluer et améliorer les modèles.
Les images restent **locales** (ignorées par git) ; seuls les manifestes peuvent être versionnés.

```
data/
├─ captures.txt              ← LE fichier à remplir (1 ligne = 1 capture)
├─ crops/
│  ├─ motogp24/              ← captures déjà recadrées (PNG/JPG/WebP)
│  └─ motogp20/
├─ results/                  ← snapshots des pages de résultats officiels (optionnel mais recommandé)
├─ annotations/              ← vérité terrain exportée / corrigée (JSONL)
├─ inbox/                    ← dépôt rapide, non suivi par git
└─ synthetic/                ← généré par training/generate_tables.py (non suivi)
```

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

## 2. Le cadrage attendu (important)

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

1. Je lis `captures.txt`, je récupère les résultats des pages et je les aligne avec chaque capture.
2. Les divergences (pénalité, DSQ, mise à jour tardive) sont remontées et vérifiées.
3. Les captures réelles servent :
   - de **golden set** (évaluation honnête, jamais utilisé à l'entraînement) ;
   - de **set de fine-tuning** pour adapter les modèles synthétiques à la vraie police,
     aux vrais badges et aux vraies couleurs.
4. Les captures modifiées par IA (« stock bonus ») vont dans un bac `synth-ia`,
   sont vérifiées visuellement avant usage et ne sont **jamais** comptées dans les métriques réelles.

## 4. Annotations / corrections

Les exports JSON du site (après revue éventuelle) peuvent être déposés dans
`data/annotations/`. Une fois les données réelles arrivées, un script convertira
ces annotations en crops d'entraînement (mêmes prétraitements que l'inférence).
