"""Render realistic synthetic text crops and augment them in ink space."""
from __future__ import annotations

import io
import random

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

from charsets import NAME_CHARS, NUMERIC_CHARS
from fonts import FontFace
from ink import INPUT_WIDTHS, ink_from_rgb, normalize_ink
from textdata import charset_coverage_text, random_driver_name, random_numeric_text


DARK_BACKGROUNDS = [
    (18, 20, 25),
    (24, 26, 32),
    (31, 34, 40),
    (38, 41, 48),
    (46, 46, 52),
    (27, 23, 30),
    (20, 28, 40),
    (12, 14, 18),
]

HIGHLIGHT_BACKGROUNDS = [
    (168, 18, 28),
    (184, 24, 30),
    (142, 12, 22),
    (190, 40, 36),
    (60, 16, 24),
]

BADGE_BACKGROUNDS = [
    (240, 122, 26),   # orange
    (200, 30, 40),    # red
    (86, 166, 48),    # green
    (31, 95, 191),    # blue
    (21, 51, 110),    # navy
    (31, 138, 138),   # teal
    (242, 194, 48),   # yellow
    (90, 45, 145),    # purple
    (18, 150, 160),   # cyan-teal
    (203, 52, 140),   # pink
]

LIGHT_TEXT = [(255, 255, 255), (242, 242, 244), (232, 234, 240), (255, 250, 238)]
ORANGE_RED_TEXT = [(255, 159, 28), (255, 142, 20), (255, 176, 32), (255, 68, 48), (255, 40, 40), (250, 120, 24)]
MUTED_TEXT = [(200, 200, 205), (170, 172, 178), (215, 170, 90), (225, 130, 60)]


def _jitter(rng: random.Random, color: tuple[int, int, int], amount: int = 8) -> tuple[int, int, int]:
    return tuple(max(0, min(255, c + rng.randint(-amount, amount))) for c in color)  # type: ignore[return-value]


def _pick_colors(rng: random.Random, text: str) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    is_badge_candidate = text.isdigit() and len(text) <= 2
    r = rng.random()
    if is_badge_candidate and r < 0.65:
        bg = _jitter(rng, rng.choice(BADGE_BACKGROUNDS), 12)
        lum = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]
        fg = (16, 16, 18) if lum > 165 and rng.random() < 0.7 else rng.choice([(255, 255, 255), (248, 248, 245)])
        return bg, _jitter(rng, fg, 6)
    if r < 0.58:
        bg = _jitter(rng, rng.choice(DARK_BACKGROUNDS + HIGHLIGHT_BACKGROUNDS), 6)
        fg = _jitter(rng, rng.choice(LIGHT_TEXT), 5)
        return bg, fg
    if r < 0.78:
        bg = _jitter(rng, rng.choice(DARK_BACKGROUNDS), 6)
        fg = _jitter(rng, rng.choice(ORANGE_RED_TEXT), 8)
        return bg, fg
    if r < 0.9:
        bg = _jitter(rng, rng.choice(HIGHLIGHT_BACKGROUNDS), 8)
        fg = _jitter(rng, rng.choice(LIGHT_TEXT), 5)
        return bg, fg
    bg = _jitter(rng, rng.choice(DARK_BACKGROUNDS), 6)
    fg = _jitter(rng, rng.choice(MUTED_TEXT), 8)
    return bg, fg


def _render_text_rgb(
    text: str,
    face: FontFace,
    size: int,
    fg: tuple[int, int, int],
    bg: tuple[int, int, int],
    rng: random.Random,
    *,
    pad: int = 14,
    stroke_width: int = 0,
) -> Image.Image:
    font = face.font(size, stroke_width)
    probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    l, t, r, b = probe.textbbox((0, 0), text, font=font, stroke_width=stroke_width)
    w = max(1, r - l)
    h = max(1, b - t)
    img = Image.new("RGB", (w + 2 * pad, h + 2 * pad), bg)
    draw = ImageDraw.Draw(img)
    draw.text(
        (pad - l, pad - t),
        text,
        font=font,
        fill=fg,
        stroke_width=stroke_width,
        stroke_fill=fg,
    )
    # Subtle background gradient / vignette to avoid a perfectly flat bg.
    if rng.random() < 0.35:
        arr = np.asarray(img).astype(np.float32)
        grad = np.linspace(rng.uniform(-7, 7), rng.uniform(-7, 7), arr.shape[1], dtype=np.float32)
        arr = arr + grad[None, :, None]
        img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")
    return img


def _degrade_rgb(img: Image.Image, rng: random.Random) -> Image.Image:
    # Motion-free small blur (screenshot scaling / JPEG softness).
    if rng.random() < 0.45:
        img = img.filter(ImageFilter.GaussianBlur(radius=rng.uniform(0.2, 0.85)))
    if rng.random() < 0.25:
        img = ImageEnhance.Contrast(img).enhance(rng.uniform(0.85, 1.12))
    if rng.random() < 0.25:
        img = ImageEnhance.Brightness(img).enhance(rng.uniform(0.88, 1.08))
    # Random down/up scaling to simulate different screenshot resolutions.
    if rng.random() < 0.35:
        factor = rng.uniform(0.62, 0.92)
        small = img.resize((max(8, int(img.width * factor)), max(8, int(img.height * factor))), Image.Resampling.BILINEAR)
        img = small.resize((img.width, img.height), Image.Resampling.BILINEAR)
    # JPEG artefacts.
    if rng.random() < 0.4:
        q = rng.randint(45, 92)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=q, subsampling=rng.choice([0, 1, 2]))
        buf.seek(0)
        img = Image.open(buf).convert("RGB")
    return img


def render_text_ink(
    text: str,
    face: FontFace,
    rng: random.Random,
    *,
    max_width: int,
    augment: bool = True,
) -> tuple[np.ndarray, bool]:
    """Render one string and return its normalised ink canvas [32, W]."""
    size = rng.randint(27, 39) if augment else 34
    bg, fg = _pick_colors(rng, text)
    stroke = 1 if rng.random() < 0.18 else 0
    try:
        img = _render_text_rgb(text, face, size, fg, bg, rng, stroke_width=stroke)
    except Exception:
        # Fall back to a safer font size if the font refuses this size.
        img = _render_text_rgb(text, face, 30, fg, bg, rng, stroke_width=stroke)
    if rng.random() < 0.3:
        angle = rng.uniform(-1.4, 1.4)
        img = img.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=bg)
    if augment:
        img = _degrade_rgb(img, rng)
    arr = np.asarray(img, dtype=np.uint8)
    ink = ink_from_rgb(arr)
    canvas, empty = normalize_ink(ink, max_width)
    if augment:
        canvas = augment_ink(canvas, rng)
    return canvas, empty


def augment_ink(canvas: np.ndarray, rng: random.Random) -> np.ndarray:
    out = canvas.copy()
    if rng.random() < 0.5:
        # Small blur on the normalised map (0.4px separable kernel), vectorised.
        k = np.array([0.2, 0.6, 0.2], dtype=np.float32)
        p = np.pad(out, ((1, 1), (1, 1)), mode="constant")
        tmp = p[:-2, :] * k[0] + p[1:-1, :] * k[1] + p[2:, :] * k[2]
        out = tmp[:, :-2] * k[0] + tmp[:, 1:-1] * k[1] + tmp[:, 2:] * k[2]
    if rng.random() < 0.55:
        out *= rng.uniform(0.72, 1.0)
    if rng.random() < 0.6:
        noise_std = rng.uniform(0.01, 0.045)
        out = out + np.random.default_rng(rng.randint(0, 2**31 - 1)).normal(0.0, noise_std, out.shape).astype(np.float32)
    if rng.random() < 0.3:
        # Slight horizontal/vertical shift (1-2 px) to make CTC robust to pad variation.
        dx = rng.choice([-2, -1, 1, 2])
        out = np.roll(out, dx, axis=1)
        if dx > 0:
            out[:, :dx] = 0
        elif dx < 0:
            out[:, dx:] = 0
    return np.clip(out, 0.0, 1.0).astype(np.float32)


def sample_synthetic(task: str, rng: random.Random, fonts: list[FontFace]) -> tuple[np.ndarray, str]:
    """Pick a label and render it with a font that covers it."""
    if task == "names":
        chars = NAME_CHARS
    elif task == "numeric":
        chars = NUMERIC_CHARS
    else:
        raise ValueError(f"unknown task {task}")

    # Guarantee rare characters appear regularly.
    if rng.random() < 0.04:
        coverage = charset_coverage_text(chars)
        if task == "names":
            start = rng.randint(0, max(0, len(coverage) - 10))
            text = coverage[start : start + rng.randint(6, 14)]
        else:
            text = rng.choice(["DNF", "DSQ", "+1LAP", "--:--.---", "DNS"])
    else:
        text = random_driver_name(rng) if task == "names" else random_numeric_text(rng)

    fitting = [f for f in fonts if f.covers(text)]
    if not fitting:
        # Drop characters no font can render (rare symbols), then retry.
        text = "".join(c for c in text if any(ord(c) in f.cmap for f in fonts))
        text = text or ("Rider" if task == "names" else "01:23.456")
        fitting = [f for f in fonts if f.covers(text)]
        if not fitting:
            fitting = [fonts[0]]
            text = "Rider" if task == "names" else "12:34.567"
    face = rng.choice(fitting)
    canvas, empty = render_text_ink(text, face, rng, max_width=INPUT_WIDTHS[task], augment=True)
    if empty:
        # Extremely unlikely; retry with default colors.
        bg, fg = (25, 27, 33), (245, 245, 245)
        img = _render_text_rgb(text, face, 34, fg, bg, rng)
        canvas, empty = normalize_ink(ink_from_rgb(np.asarray(img, dtype=np.uint8)), INPUT_WIDTHS[task])
    return canvas, text
