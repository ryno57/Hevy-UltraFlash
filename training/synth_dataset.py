"""PyTorch dataset + CTC collate for on-the-fly synthetic crop batches."""
from __future__ import annotations

import random

import torch
from torch.utils.data import Dataset

from charsets import CHARSETS
from fonts import FontFace, build_font_registry
from render import sample_synthetic

class SynthCropDataset(Dataset):
    """Endless-on-demand synthetic crop dataset (use with a LengthSampler)."""

    def __init__(self, task: str, length: int, seed: int = 0, fonts: list[FontFace] | None = None):
        super().__init__()
        self.task = task
        self.length = length
        self.seed = seed
        self.fonts = fonts or build_font_registry()
        if not self.fonts:
            raise RuntimeError("No usable fonts found. Drop TTF/OTF files into training/fonts/.")
        self.chars = CHARSETS[task]
        self.char_to_idx = {c: i + 1 for i, c in enumerate(self.chars)}  # 0 = CTC blank

    def __len__(self) -> int:
        return self.length

    def _rng(self, idx: int) -> random.Random:
        return random.Random((self.seed * 1_000_003) ^ (idx * 97_409 + 12_345))

    def __getitem__(self, idx: int):
        rng = self._rng(idx)
        canvas, text = sample_synthetic(self.task, rng, self.fonts)
        targets = [self.char_to_idx[c] for c in text if c in self.char_to_idx]
        return torch.from_numpy(canvas).unsqueeze(0), torch.tensor(targets, dtype=torch.long)


def text_to_targets(text: str, task: str) -> list[int]:
    chars = CHARSETS[task]
    mapping = {c: i + 1 for i, c in enumerate(chars)}
    missing = [c for c in text if c not in mapping]
    if missing:
        raise ValueError(f"Characters not in {task} charset: {missing!r}")
    return [mapping[c] for c in text]


def ctc_collate(batch):
    xs, ys = zip(*batch)
    x = torch.stack(xs, dim=0)  # [B, 1, H, W]
    target_lengths = torch.tensor([len(y) for y in ys], dtype=torch.long)
    targets = torch.cat(ys) if ys else torch.zeros(0, dtype=torch.long)
    return x, targets, target_lengths

