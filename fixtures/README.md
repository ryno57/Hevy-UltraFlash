# Fixtures synthétiques

Ces 6 paires `table_XXXXX.png` + `.json` sont générées par `training/generate_tables.py`
et servent aux tests unitaires (`layout.test.ts`), aux tests d'orchestration
(`pipeline.test.ts`) et à l'évaluation par défaut (`npm run eval`).

Elles couvrent des échelles de 0,75 à 1,4 (768 → 1434 px de large), 7 à 12 lignes,
des sessions course et qualifications, des lignes joueur surlignées en rouge, des
statuts `NC`/`DNF` et des placeholders `--:--.---`.

Pour en régénérer d'autres (non suivies par git, dans `data/synthetic/`) :

```bash
python training/generate_tables.py --count 20 --seed 2000 --out data/synthetic/tables
```

Pour régénérer exactement ces fixtures (nécessite les mêmes polices système) :

```bash
python training/generate_tables.py --count 1 --seed 42 --session race  --scale 1.0  --out fixtures/synthetic
python training/generate_tables.py --count 1 --seed 43 --session quali --scale 1.0  --out fixtures/synthetic
python training/generate_tables.py --count 1 --seed 44 --session race  --scale 0.75 --out fixtures/synthetic
python training/generate_tables.py --count 1 --seed 45 --session quali --scale 1.25 --out fixtures/synthetic
python training/generate_tables.py --count 1 --seed 46 --session race  --scale 1.4  --out fixtures/synthetic
python training/generate_tables.py --count 1 --seed 47 --session quali --scale 0.9  --out fixtures/synthetic
```

> Les labels synthétiques sont exacts par construction. Ils ne remplacent pas un
> golden set de vraies captures MotoGP pour mesurer la précision réelle.
