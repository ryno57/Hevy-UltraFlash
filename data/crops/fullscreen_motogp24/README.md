# Captures MotoGP 24 plein écran (sans recadrage)

Écrans de résultats **MotoGP 24 complets** (pilote à gauche, table à droite avec P1 en
1re ligne) — acceptés automatiquement depuis le Build 1.6.0 via
`packages/core/src/layoutMotogp24Fullscreen.ts` (`layout.game = "motogp24"`,
`layout.fullscreen = true`).

- 14 captures / 130 lignes testées (7 circuits × quali/course, 1113–2560 px de large,
  échelles 0,50 et 1,03) : 14/14 layouts, **130/130 lignes cœur** (0 fausse acceptation).
- `bestLap` est extrait en `localOpen(5)` (tuiles surlignées) ; les autres colonnes
  gardent le fond médian par colonne.
- Les images sont **ignorées par git** (`data/crops/**/*.png|jpg|webp`) ; la vérité locale
  est dans `data/annotations/fullscreen_motogp24/` (ignorée par git) et a servi au
  fine-tune `numeric` 1.6.0.
- Nommage libre ; pour de nouvelles captures, préserver la résolution d'origine
  (PNG/JPG/WebP) et éviter les photos d'écran.
