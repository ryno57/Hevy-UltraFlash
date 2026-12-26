"""Font discovery for synthetic data: training/fonts/* first, then curated system fonts."""
from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
FONT_DIR = REPO_ROOT / "training" / "fonts"

# Candidate system font files (first match in system font dirs wins).
_SYSTEM_FONT_CANDIDATES: list[tuple[str, str | None, dict[int, float] | None]] = [
    # filename, variation name, axes
    ("bahnschrift.ttf", "Bold", None),
    ("bahnschrift.ttf", "SemiBold", None),
    ("bahnschrift.ttf", "Regular", None),
    ("segoeuib.ttf", None, None),
    ("seguisb.ttf", None, None),
    ("arialbd.ttf", None, None),
    ("verdanab.ttf", None, None),
    ("trebucbd.ttf", None, None),
    ("tahomabd.ttf", None, None),
    ("tahomabd.ttf", None, None),
]

_UNIX_FONT_DIRS = [
    "/usr/share/fonts/truetype/dejavu",
    "/usr/share/fonts/truetype/liberation",
    "/usr/share/fonts/truetype/noto",
    "/usr/share/fonts/truetype/msttcorefonts",
    "/Library/Fonts",
    "/System/Library/Fonts/Supplemental",
]


@dataclass(frozen=True)
class FontFace:
    path: str
    label: str
    variation: str | None
    cmap: frozenset[int]

    def covers(self, text: str) -> bool:
        return all(ord(c) in self.cmap for c in text)

    @lru_cache(maxsize=64)
    def font(self, size: int, stroke_width: int = 0) -> ImageFont.FreeTypeFont:
        f = ImageFont.truetype(self.path, size=size)
        if self.variation:
            try:
                f.set_variation_by_name(self.variation)
            except Exception:
                pass
        return f


def _font_dirs() -> list[Path]:
    dirs = [FONT_DIR]
    if os.name == "nt":
        dirs.append(Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts")
    else:
        dirs.extend(Path(p) for p in _UNIX_FONT_DIRS)
        dirs.append(Path.home() / ".fonts")
    return [d for d in dirs if d.exists()]


def build_font_registry(verbose: bool = False) -> list[FontFace]:
    """Discover usable fonts: training/fonts/* first, then curated system fonts."""
    faces: list[FontFace] = []
    seen: set[tuple[str, str | None]] = set()

    # 1) Any TTF/OTF dropped into training/fonts (recommended: open fonts).
    if FONT_DIR.exists():
        for p in sorted(list(FONT_DIR.glob("*.ttf")) + list(FONT_DIR.glob("*.otf"))):
            try:
                cmap = frozenset(TTFont(str(p), fontNumber=0).getBestCmap().keys())
            except Exception:
                continue
            faces.append(FontFace(str(p), p.stem, None, cmap))
            seen.add((str(p), None))

    # 2) Curated system fonts, if present.
    for filename, variation, _ in _SYSTEM_FONT_CANDIDATES:
        for d in _font_dirs():
            p = d / filename
            if not p.exists() or (str(p) in {s[0] for s in seen}):
                continue
            key = (str(p), variation)
            if key in seen:
                continue
            try:
                tt = TTFont(str(p), fontNumber=0)
                cmap = frozenset(tt.getBestCmap().keys())
                if variation and "fvar" not in tt:
                    continue
            except Exception:
                continue
            label = (p.stem + (f" {variation}" if variation else "")).strip()
            faces.append(FontFace(str(p), label, variation, cmap))
            seen.add(key)
            break

    # Sanity: a font must at least cover ASCII letters and digits.
    needed = set(map(ord, "ABCxyz019"))
    faces = [f for f in faces if needed.issubset(f.cmap)]
    if verbose:
        print(f"Fonts ({len(faces)}):")
        for f in faces:
            print("  -", f.label)
    return faces
