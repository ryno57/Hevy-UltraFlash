# Captures plein écran (sans recadrage)

Dépose ici des captures **non recadrées** (plein écran de jeu, ex. MotoGP 24) pour tester
que le pipeline **échoue proprement** (aucune ligne inventée) et évaluer un futur auto-crop.

- Nommage conseillé : `motogp24_usa_quali_full.png`, `motogp24_usa_race_full.png`, …
- 2 captures suffisent pour un premier test (une quali, une course).
- But : mesurer le comportement de `detectLayout` / du garde-fou qualité sur une image
  qui contient le HUD complet (panneau pilote, drapeaux, décor, en-tête…).
- Ces captures ne sont **ni dans le golden set**, **ni utilisées pour l'entraînement**.
- Les images déposées ici sont **ignorées par git**.
- Si tu n'as que des captures déjà recadrées : ne les mets pas ici (elles vont dans
  `data/crops/motogp24/` ou `data/crops/motogp20/`).
