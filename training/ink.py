"""Ink map extraction + normalisation (mirror of packages/core/src/ink.ts).

Constants and geometry MUST stay in sync with the TypeScript implementation
(see AGENTS.md, section "Contrats de synchronisation").
"""
from __future__ import annotations

import numpy as np
from PIL import Image

# Ink transform constants. MUST match packages/core/src/ink.ts.
INK_FLOOR = 0.08
INK_RANGE = 0.92
INK_THRESHOLD = 0.2

# Normalisation constants. MUST match packages/core/src/ink.ts.
INPUT_HEIGHT = 32
INPUT_WIDTHS = {"numeric": 192, "names": 320}
PAD_X = 4
PAD_Y = 2

def ink_from_rgb(arr: np.ndarray, bg: np.ndarray | None = None) -> np.ndarray:
    """arr: uint8 HxWx3. Returns float32 ink map in [0, 1]."""
    rgb = arr.astype(np.float32)
    if bg is None:
        flat = rgb.reshape(-1, 3)
        bg = np.median(flat, axis=0).astype(np.float32)
    diff = rgb - bg.reshape(1, 1, 3)
    dist = np.sqrt(np.sum(diff * diff, axis=2)) / 255.0
    ink = (dist - INK_FLOOR) / INK_RANGE
    return np.clip(ink, 0.0, 1.0).astype(np.float32)


def normalize_ink(
    ink: np.ndarray,
    width: int,
    height: int = INPUT_HEIGHT,
    pad_x: int = PAD_X,
    pad_y: int = PAD_Y,
) -> tuple[np.ndarray, bool]:
    """Tight-crop an ink map and fit it into a left-aligned [H, W] canvas."""
    # Ignore the outer 2px border + ~10% top/bottom for bbox detection
    # (mirrors TS BBOX_BORDER / BBOX_BORDER_Y_FRACTION).
    h, w = ink.shape
    bx = 2 if w > 2 * 2 + 2 else 0
    by = 2 if h > 2 * 2 + 2 else 0
    if by:
        by = max(2, int(round(h * 0.15)))
        if h <= by * 2 + 2:
            by = 2
        if h <= by * 2 + 2:
            by = 0
    inner = ink[by : h - by if by else h, bx : w - bx if bx else w]
    mask = inner > INK_THRESHOLD
    if not mask.any():
        return np.zeros((height, width), dtype=np.float32), True

    ys, xs = np.where(mask)
    box_w = int(xs.max() - xs.min() + 1)
    box_h = int(ys.max() - ys.min() + 1)
    if box_w < max(3, int(round(w * 0.03))) or box_h < max(4, int(round(h * 0.12))):
        return np.zeros((height, width), dtype=np.float32), True
    y0 = max(0, int(ys.min()) + by - 1)
    y1 = min(h, int(ys.max()) + by + 2)
    x0 = max(0, int(xs.min()) + bx - 1)
    x1 = min(w, int(xs.max()) + bx + 2)
    crop = ink[y0:y1, x0:x1]

    content_h = height - 2 * pad_y
    crop_h, crop_w = crop.shape
    scale = content_h / float(crop_h)
    new_w = max(1, int(round(crop_w * scale)))
    new_h = content_h
    max_w = width - 2 * pad_x
    if new_w > max_w:
        scale2 = max_w / float(new_w)
        new_w = max_w
        new_h = max(1, int(round(new_h * scale2)))

    crop_img = Image.fromarray(np.clip(crop * 255.0, 0, 255).astype(np.uint8), mode="L")
    resized = crop_img.resize((new_w, new_h), Image.Resampling.BILINEAR)
    canvas = np.zeros((height, width), dtype=np.float32)
    ox = pad_x
    oy = pad_y + (content_h - new_h) // 2
    canvas[oy : oy + new_h, ox : ox + new_w] = np.asarray(resized, dtype=np.float32) / 255.0
    return canvas, False


def normalize_rgb_crop(arr: np.ndarray, width: int) -> tuple[np.ndarray, bool]:
    ink = ink_from_rgb(arr)
    return normalize_ink(ink, width)
