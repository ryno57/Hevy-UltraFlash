"""Generate synthetic cropped scoreboards + labels JSON.

Usage:
    python training/generate_tables.py --count 12 --out data/synthetic/tables --seed 100
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from fonts import build_font_registry
from synthetic_tables import generate_table


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--count", type=int, default=12)
    ap.add_argument("--out", type=str, default="data/synthetic/tables")
    ap.add_argument("--seed", type=int, default=1000)
    ap.add_argument("--session", choices=["race", "quali"], default=None)
    ap.add_argument("--scale", type=float, default=None)
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    registry = build_font_registry(verbose=args.verbose)
    if not registry:
        raise SystemExit("No fonts found. Drop TTF/OTF files in training/fonts/.")

    for i in range(args.count):
        seed = args.seed + i
        img, labels = generate_table(seed, session=args.session, scale=args.scale, registry=registry)
        stem = f"table_{seed:05d}"
        img.save(out / f"{stem}.png")
        labels["file"] = f"{stem}.png"
        (out / f"{stem}.json").write_text(json.dumps(labels, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"{stem}.png  {labels['width']}x{labels['height']}  {labels['session']:5s}  rows={len(labels['rows'])}")


if __name__ == "__main__":
    main()
