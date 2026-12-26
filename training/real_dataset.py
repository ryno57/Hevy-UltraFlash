"""Real-crop datasets exported by tools/export-real-crops.ts.

The exporter runs the exact inference preprocessing (layout + ink) and writes
`<name>.json` (items + labels) and `<name>.bin` (float32 crops). This module
loads them for fine-tuning, optionally mixed with the synthetic generator.
"""

from __future__ import annotations

import json
import random
from pathlib import Path
from typing import Any

import numpy as np
import torch
from torch.utils.data import Dataset

from charsets import CHARSETS
from render import augment_ink


def encode_label(text: str, task: str) -> list[int]:
    chars = CHARSETS[task]
    mapping = {c: i + 1 for i, c in enumerate(chars)}
    missing = [c for c in text if c not in mapping]
    if missing:
        raise ValueError(f"Label {text!r} has characters outside the {task} charset: {missing!r}")
    return [mapping[c] for c in text]


class RealCropDataset(Dataset):
    """Labeled real normalized ink crops (optionally lightly augmented)."""

    def __init__(self, meta_path: str | Path, task: str, augment: bool = False, seed: int = 0):
        self.meta_path = Path(meta_path)
        meta: dict[str, Any] = json.loads(self.meta_path.read_text(encoding="utf-8"))
        if meta.get("task") != task:
            raise ValueError(f"{self.meta_path}: task {meta.get('task')!r} != {task!r}")
        self.width = int(meta["width"])
        self.height = int(meta["height"])
        self.items: list[dict[str, Any]] = list(meta["items"])
        bin_path = self.meta_path.with_suffix(".bin")
        flat = np.fromfile(bin_path, dtype="<f4")
        expected = len(self.items) * self.height * self.width
        if flat.size != expected:
            raise ValueError(f"{bin_path}: expected {expected} floats, got {flat.size}")
        self.crops = flat.reshape(-1, self.height, self.width)
        self.targets = [encode_label(str(item["label"]), task) for item in self.items]
        self.augment = augment
        self.seed = seed

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, idx: int):
        canvas = self.crops[idx].copy()
        if self.augment:
            rng = random.Random((self.seed * 1_000_003) ^ (idx * 97_409 + 12_345))
            canvas = augment_ink(canvas, rng)
        x = torch.from_numpy(np.ascontiguousarray(canvas, dtype=np.float32)).unsqueeze(0)
        y = torch.tensor(self.targets[idx], dtype=torch.long)
        return x, y


class MixedCropDataset(Dataset):
    """Draw each item from the real pool with probability `real_ratio`, else synthetic."""

    def __init__(
        self,
        synth: Dataset,
        real: Dataset,
        real_ratio: float,
        length: int,
        seed: int = 0,
    ):
        super().__init__()
        if not 0.0 <= real_ratio <= 1.0:
            raise ValueError("real_ratio must be in [0, 1]")
        self.synth = synth
        self.real = real
        self.real_ratio = real_ratio
        self.length = length
        self.seed = seed

    def __len__(self) -> int:
        return self.length

    def __getitem__(self, idx: int):
        rng = random.Random((self.seed * 1_000_003) ^ (idx * 97_409 + 12_345))
        if self.real_ratio > 0.0 and rng.random() < self.real_ratio:
            return self.real[rng.randrange(len(self.real))]
        return self.synth[rng.randrange(len(self.synth))]
