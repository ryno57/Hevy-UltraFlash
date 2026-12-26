# Annotations

Les exports JSON corrigés depuis l'application (bouton « Copier JSON » / « JSON »)
peuvent être déposés ici, un fichier par capture, par exemple `race_001.json`.

## Premières captures réelles (Build 1.0.1)

- `data/annotations/real/` contient la vérité terrain des 5 captures MotoGP 24 testées
  (Japon + Thaïlande) : copies d'images + JSON au format des fixtures.
  Ce dossier est ignoré par git (images réelles).
- Évaluation : `npm run eval -- --dataset data/annotations/real --verbose`.
- La vérité suit **l'image** : les pages officielles Lote League divergent sur quelques
  numéros de badge (Venn/INUX/Zorreezy au Japon).
