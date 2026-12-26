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

## Golden set MotoGP 20 (Build 1.3.0)

- `data/annotations/motogp20/` contient la vérité terrain des **10 captures MotoGP 20**
  (Autriche, Tchéquie, Allemagne, Saint-Marin, Valence — quali + course, 84 lignes) :
  copies d'images + JSON. Dossier ignoré par git.
- Vérité lue **sur l'écran** (pas de page officielle publique pour ces courses en jeu) :
  P1 est sur la carte de gauche, avec un **sticker numéro custom** (pas de badge propre) ;
  en qualifs P1 affiche « POLE POSITION » (résultat vide, meilleur tour = temps de pole) ;
  en course P1 affiche temps total + meilleur tour.
- Évaluation : `npm run eval -- --dataset data/annotations/motogp20 --verbose`.
- Export fine-tune : `npm run export-real -- --task numeric --dataset data/annotations/motogp20 --out training/.cache/motogp20-numeric`.
