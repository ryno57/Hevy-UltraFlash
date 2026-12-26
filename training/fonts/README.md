# Polices pour la génération synthétique

Dépose ici des polices **libres de droits** (`.ttf` / `.otf`, idéalement licence OFL) :
Barlow / Barlow Semi Condensed, Roboto Condensed, Archivo, Inter, Oswald, Exo 2…

Le générateur (`training/fonts.py` / `training/render.py`) scanne ce dossier en priorité, puis complète avec
quelques polices système proches (Bahnschrift, Segoe UI, Arial, Verdana…) si elles sont
présentes. Aucune police n'est embarquée dans le dépôt ni dans le site : seuls les poids
des modèles entraînés le sont.

Pour de meilleurs résultats sur les captures réelles, privilégie des polices condensées
et grasses proches du HUD MotoGP (style DIN / Barlow Semi Condensed Bold).
