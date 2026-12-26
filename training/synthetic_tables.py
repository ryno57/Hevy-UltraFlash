"""Render synthetic cropped scoreboards that mimic the MotoGP results block.

The geometry below is the reference layout used by the TypeScript layout
detector (packages/core/src/profile.ts). When real captures arrive, these
constants can be re-calibrated from actual pixels; both sides share the same
"reference pixel" convention at scale = 1.0 (1024px-wide table, 64px rows).
"""

from __future__ import annotations

import random
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from fonts import FontFace, build_font_registry
from textdata import CURATED_NAMES, random_driver_name

# Reference geometry (scale = 1.0). Mirrored in packages/core/src/profile.ts.
REF_WIDTH = 1024
ROW_H = 64
PAD_TOP = 12
PAD_BOTTOM = 12
BADGE_CX = 116.0
BADGE_W = 66.0
BADGE_H = 44.0
POS_CX = 40.0
DRIVER_X = 178.0
DRIVER_MAX_X = 548.0
RESULT_RIGHT_X = 738.0
RESULT_CENTER_X = 665.0
BEST_BOX_X0 = 776.0
BEST_BOX_X1 = 960.0
BEST_RIGHT_X = 945.0

BADGE_COLORS = [
    (240, 122, 26),
    (200, 30, 40),
    (86, 166, 48),
    (31, 95, 191),
    (21, 51, 110),
    (31, 138, 138),
    (242, 194, 48),
    (90, 45, 145),
    (18, 150, 160),
    (203, 52, 140),
]
TEXT_WHITE = (246, 246, 248)
TEXT_TIME = (245, 245, 247)
TEXT_POS = (228, 230, 236)
ORANGE = (255, 159, 26)
RED = (255, 36, 36)
SEP = (255, 255, 255, 20)
BEST_BG = (8, 9, 12)
HIGHLIGHT_BASE = (176, 16, 24)


def _color_dist(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    return ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) ** 0.5

PREFERRED_TIMES = ["bahnschrift", "segoeuib", "arialbd"]
PREFERRED_NAMES = ["segoeuib", "seguisb", "bahnschrift", "arialbd"]
PREFERRED_POS = ["segoeuib", "seguisb", "arialbd", "bahnschrift"]


@dataclass
class TableRow:
    pos: int
    number: str
    driver: str
    result_raw: str
    result_kind: str  # time | gap | status
    best_raw: str
    best_status: str  # ok | no_lap
    best_fastest: bool = False


def _fmt_gap(gap_ms: float) -> str:
    ms = int(round(gap_ms))
    if ms < 60_000:
        return f"+{ms // 1000}.{ms % 1000:03d}"
    return f"+{ms // 60_000}:{(ms % 60_000) // 1000:02d}.{ms % 1000:03d}"


def _fmt_time(ms: int) -> str:
    return f"{ms // 60_000:02d}:{(ms % 60_000) // 1000:02d}.{ms % 1000:03d}"


def _build_rows(rng: random.Random, session: str, n_rows: int) -> list[TableRow]:
    # Unique rider names, mixing curated names (some from the sample screens)
    # with procedurally generated ones.
    n_curated = min(len(CURATED_NAMES), max(4, n_rows - 3))
    names: list[str] = list(rng.sample(CURATED_NAMES, k=n_curated))
    guard = 0
    while len(names) < n_rows and guard < 200:
        guard += 1
        candidate = random_driver_name(rng)
        if candidate not in names:
            names.append(candidate)
    while len(names) < n_rows:
        names.append(f"Rider{len(names) + 1}")
    rng.shuffle(names)

    numbers: list[str] = []
    while len(numbers) < n_rows:
        num = str(rng.randint(1, 99))
        if num not in numbers:
            numbers.append(num)

    rows: list[TableRow] = []
    if session == "quali":
        base_ms = rng.randint(60_000 + 30_000, 60_000 + 58_000)
        gap_ms = 0.0
        n_status = 1 if n_rows >= 10 and rng.random() < 0.25 else 0
        for i in range(n_rows):
            if i == 0:
                result_raw, result_kind = _fmt_time(base_ms), "time"
            elif i >= n_rows - n_status:
                result_raw, result_kind = rng.choice(["NC", "DNF", "DNS"]), "status"
            else:
                gap_ms += rng.uniform(0.04, 0.6) * 1000
                if rng.random() < 0.12:
                    gap_ms += rng.uniform(0.3, 1.2) * 1000
                result_raw, result_kind = _fmt_gap(gap_ms), "gap"
            rows.append(TableRow(i + 1, numbers[i], names[i], result_raw, result_kind, "", "ok"))
    else:
        total_ms = rng.randint(8 * 60_000, 22 * 60_000) + rng.randint(0, 999)
        gap_ms = 0.0
        n_status = 0
        if n_rows >= 8 and rng.random() < 0.45:
            n_status = 1
        if n_rows >= 10 and rng.random() < 0.35:
            n_status = 2
        for i in range(n_rows):
            if i == 0:
                result_raw, result_kind = _fmt_time(total_ms), "time"
            elif i >= n_rows - n_status:
                result_raw = rng.choice(["NC", "NC", "NC", "DNF", "DSQ", "DNS"])
                result_kind = "status"
            else:
                gap_ms += rng.uniform(0.03, 0.5) * 1000 if i == 1 else rng.uniform(0.5, 4.5) * 1000
                if rng.random() < 0.12:
                    gap_ms += rng.uniform(2.0, 9.0) * 1000
                result_raw, result_kind = _fmt_gap(gap_ms), "gap"
            rows.append(TableRow(i + 1, numbers[i], names[i], result_raw, result_kind, "", "ok"))

    # Best laps: realistic spread, overall fastest gets red.
    if session == "quali":
        fastest_ms = rng.randint(60_000 + 28_000, 60_000 + 55_000)
        step_ms = rng.uniform(90, 330)
    else:
        fastest_ms = rng.randint(60_000 + 30_000, 60_000 + 48_000)
        step_ms = rng.uniform(160, 650)

    lap_times: list[int | None] = [None] * n_rows
    valid_candidates = [
        i
        for i, row in enumerate(rows)
        if rng.random() >= (0.07 if row.result_kind != "status" else 0.45)
    ]
    if not valid_candidates:
        valid_candidates = [0]
    if 0 in valid_candidates and rng.random() < 0.7:
        fastest_idx = 0
    else:
        fastest_idx = rng.choice(valid_candidates)

    lap_times[fastest_idx] = fastest_ms
    for i in valid_candidates:
        if i == fastest_idx:
            continue
        lap_times[i] = fastest_ms + int(120 + i * step_ms + rng.randint(0, 800))
    # Keep the "fastest" strictly minimum even if row indices are shuffled.
    for i in valid_candidates:
        if i != fastest_idx and lap_times[i] is not None and lap_times[i] <= fastest_ms:  # type: ignore[operator]
            lap_times[i] = fastest_ms + rng.randint(60, 700)

    for i, t in enumerate(lap_times):
        if t is None:
            rows[i].best_raw, rows[i].best_status, rows[i].best_fastest = "--:--.---", "no_lap", False
        else:
            rows[i].best_raw = _fmt_time(t)
            rows[i].best_status = "ok"
            rows[i].best_fastest = i == fastest_idx
    return rows


def _pick_face(registry: list[FontFace], preferred: list[str], fallback_index: int = 0) -> FontFace:
    for label in preferred:
        for face in registry:
            if label.lower() in face.label.lower():
                return face
    return registry[fallback_index % len(registry)]


def _vertical_gradient(width: int, height: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    arr = np.zeros((height, width, 3), dtype=np.float32)
    ramp = np.linspace(0.0, 1.0, height, dtype=np.float32)[:, None]
    for c in range(3):
        arr[:, :, c] = top[c] * (1 - ramp) + bottom[c] * ramp
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")


def _horizontal_gradient(width: int, height: int, left: tuple[int, int, int], right: tuple[int, int, int]) -> Image.Image:
    arr = np.zeros((height, width, 3), dtype=np.float32)
    ramp = np.linspace(0.0, 1.0, width, dtype=np.float32)[None, :]
    for c in range(3):
        arr[:, :, c] = left[c] * (1 - ramp) + right[c] * ramp
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")


def generate_table(
    seed: int,
    session: str | None = None,
    scale: float | None = None,
    registry: list[FontFace] | None = None,
) -> tuple[Image.Image, dict]:
    """Generate one cropped scoreboard image plus its exact ground truth."""
    rng = random.Random(seed)
    registry = registry or build_font_registry()
    if not registry:
        raise RuntimeError("No usable fonts found. Add TTF/OTF files to training/fonts/.")
    if session is None:
        session = rng.choice(["race", "race", "quali"])
    if scale is None:
        scale = rng.choice([0.75, 0.9, 1.0, 1.0, 1.0, 1.15, 1.25, 1.4, 1.5])
    s = float(scale)
    n_rows = rng.randint(7, 12)
    if rng.random() < 0.35:
        n_rows = 9 if rng.random() < 0.5 else 12

    W = int(round(REF_WIDTH * s))
    H = int(round((PAD_TOP + PAD_BOTTOM + n_rows * ROW_H) * s))

    top = (rng.randint(14, 22), rng.randint(16, 24), rng.randint(22, 32))
    bottom = (rng.randint(22, 32), rng.randint(24, 35), rng.randint(30, 44))
    img = _vertical_gradient(W, H, top, bottom)
    arr = np.asarray(img).astype(np.int16)
    noise = np.random.default_rng(seed).normal(0, 2.2, arr.shape).astype(np.int16)
    img = Image.fromarray(np.clip(arr + noise, 0, 255).astype(np.uint8), mode="RGB")
    draw = ImageDraw.Draw(img, "RGBA")

    rows = _build_rows(rng, session, n_rows)
    player_row: int | None = None
    if n_rows >= 7 and rng.random() < 0.55:
        player_row = max(0, min(n_rows - 1, n_rows // 2 + rng.randint(-1, 1)))

    time_face = _pick_face(registry, PREFERRED_TIMES)
    name_face = _pick_face(registry, PREFERRED_NAMES, 1)
    badge_face = _pick_face(registry, PREFERRED_TIMES)
    pos_face = _pick_face(registry, PREFERRED_POS, 1)
    status_face = _pick_face(registry, PREFERRED_TIMES)
    best_face = _pick_face(registry, ["bahnschrift", "consolab", "segoeuib"])

    f_time = time_face.font(max(8, int(round(29 * s))))
    f_name = name_face.font(max(8, int(round(29 * s))))
    f_badge = badge_face.font(max(8, int(round(24 * s))))
    f_pos = pos_face.font(max(8, int(round(27 * s))))
    f_status = status_face.font(max(8, int(round(27 * s))))
    f_best = best_face.font(max(8, int(round(30 * s))))

    badge_colors = list(BADGE_COLORS)
    rng.shuffle(badge_colors)

    for i, row in enumerate(rows):
        row_top = PAD_TOP * s + i * ROW_H * s
        row_bottom = row_top + ROW_H * s
        cy = (row_top + row_bottom) / 2.0

        if i % 2 == 1:
            draw.rectangle([0, int(round(row_top)), W, int(round(row_bottom))], fill=(255, 255, 255, 6))
        if player_row is not None and i == player_row:
            grad = _horizontal_gradient(W, max(1, int(round(ROW_H * s))), (150, 10, 22), (202, 16, 26))
            img.paste(grad, (0, int(round(row_top))))
            draw = ImageDraw.Draw(img, "RGBA")
            draw.rectangle([0, int(round(row_top)), W, int(round(row_top + 1 * s))], fill=(255, 90, 90, 45))
        if i > 0:
            y_sep = int(round(row_top))
            draw.rectangle([int(20 * s), y_sep, int(998 * s), y_sep + max(1, int(round(1 * s)))], fill=SEP)

        # 1) Position
        draw.text((POS_CX * s, cy), str(row.pos), font=f_pos, fill=TEXT_POS, anchor="mm")

        # 2) Badge — on the highlighted row, keep the badge readable (the game
        # never paints a red badge on the red player row).
        bcx, bw, bh = BADGE_CX * s, BADGE_W * s, BADGE_H * s
        badge_color = badge_colors[i % len(badge_colors)]
        if player_row is not None and i == player_row:
            for cand in badge_colors:
                if _color_dist(cand, HIGHLIGHT_BASE) > 90:
                    badge_color = cand
                    break
        draw.rounded_rectangle(
            [bcx - bw / 2, cy - bh / 2, bcx + bw / 2, cy + bh / 2],
            radius=int(round(8 * s)),
            fill=(*badge_color, 255),
        )
        lum = 0.299 * badge_color[0] + 0.587 * badge_color[1] + 0.114 * badge_color[2]
        badge_text = (18, 18, 20) if lum > 165 else (255, 255, 255)
        draw.text((bcx, cy), row.number, font=f_badge, fill=badge_text, anchor="mm")

        # 3) Driver name, shrunk then ellipsized if needed
        dx = DRIVER_X * s
        max_w = (DRIVER_MAX_X - DRIVER_X) * s
        name = row.driver
        name_font = f_name
        tw = draw.textlength(name, font=name_font)
        if tw > max_w:
            new_size = max(10, 29 * s * max_w / tw)
            name_font = name_face.font(max(8, int(round(new_size))))
            if draw.textlength(name, font=name_font) > max_w:
                while len(name) > 2 and draw.textlength(name + "…", font=name_font) > max_w:
                    name = name[:-1]
                name = name.rstrip() + "…"
        draw.text((dx, cy), name, font=name_font, fill=TEXT_WHITE, anchor="lm")

        # 4) Result / gap / status
        if row.result_kind == "status":
            draw.text((RESULT_CENTER_X * s, cy), row.result_raw, font=f_status, fill=(236, 236, 240), anchor="mm")
        else:
            draw.text((RESULT_RIGHT_X * s, cy), row.result_raw, font=f_time, fill=TEXT_TIME, anchor="rm")

        # 5) Best lap tile
        draw.rectangle(
            [int(BEST_BOX_X0 * s), int(round(row_top + 2 * s)), int(BEST_BOX_X1 * s), int(round(row_bottom - 2 * s))],
            fill=(*BEST_BG, 255),
        )
        if row.best_status == "no_lap":
            best_color = (226, 150, 42)
        elif row.best_fastest:
            best_color = RED
        else:
            best_color = ORANGE
        draw.text((BEST_RIGHT_X * s, cy), row.best_raw, font=f_best, fill=best_color, anchor="rm")

    draw.rectangle([0, 0, W, max(1, int(round(2 * s)))], fill=(0, 0, 0, 140))
    if rng.random() < 0.25:
        img = img.filter(ImageFilter.GaussianBlur(radius=rng.uniform(0.2, 0.55)))

    labels = {
        "version": 1,
        "generator": "training/synthetic_tables.py",
        "seed": seed,
        "session": session,
        "game": rng.choice(["motogp24", "motogp24", "motogp20"]),
        "width": W,
        "height": H,
        "scale": s,
        "rows": [
            {
                "pos": r.pos,
                "number": r.number,
                "driver": r.driver,
                "result": {"raw": r.result_raw, "kind": r.result_kind},
                "bestLap": {
                    "raw": r.best_raw,
                    "status": r.best_status,
                    "fastest": bool(r.best_fastest),
                },
            }
            for r in rows
        ],
    }
    return img, labels


__all__ = ["generate_table", "TableRow"]
