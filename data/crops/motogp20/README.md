# Captures MotoGP 20 (recadrées)

Dépose ici tes captures **MotoGP 20** (PNG / JPG / WebP), de préférence **déjà recadrées**
sur le bloc de résultats comme pour MotoGP 24 :

- inclure : colonne position (à gauche), badge + nom du pilote, temps / écart / statut,
  colonne meilleur tour (boîte noire), toutes les lignes visibles avec une petite marge ;
- exclure : panneau pilote / drapeaux / écuries / en-têtes / barres latérales / fond inutile.

Nommage conseillé (un fichier par session, la piste en préfixe) :
`usaGP_quali.png`, `usaGP_race.png`, `portugalGP_quali.png`, …

- **Pas besoin d'écrire les résultats à la main** : je lirai chaque capture à l'écran
  pour créer la vérité terrain dans `data/annotations/motogp20/` (avec recoupement des pages
  officielles quand elles existent — c'est **l'écran** qui fait foi pour les badges/pseudos).
- Ensuite : ajout des lignes dans `data/captures.txt` (jeu `motogp20`), `npm run check-data`,
  puis `npm run eval -- --dataset data/annotations/motogp20 --verbose`.
- Les images déposées ici sont **ignorées par git** (ne seront jamais committées).
- But : vrai test de généralisation hors MotoGP 24 (police, couleurs, espacement MotoGP 20).
