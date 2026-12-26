# Annotations

Les exports JSON corrigés depuis l'application (bouton « Copier JSON » / « JSON »)
peuvent être déposés ici, un fichier par capture, par exemple `race_001.json`.

## Golden set réel (Build 1.2.0)

- `data/annotations/real/` contient la vérité terrain des **11 captures MotoGP 24**
  (Japon, Thaïlande, USA/Indianapolis, Portugal/Portimao, Tchéquie/Brno) :
  copies d'images + JSON au format des fixtures (126 lignes). Ce dossier est ignoré par git.
- Évaluation : `npm run eval -- --dataset data/annotations/real --verbose`.
- La vérité suit **l'image**, pas la page officielle : les pages Lote League divergent
  sur quelques numéros de badge (Japon : Venn/INUX/Zorreezy ; USA : Zorreezy=86 ;
  Portugal : badge 2 partagé, Péterminátor=2 vs 54 officiel ; Tchéquie : P7=27 vs 31),
  et l'écran USA course affiche `NC` à partir de P8 alors que la page liste « Finished ».
- Ces annotations servent aussi au fine-tune numérique via `npm run export-real`
  (voir `training/README.md`).
