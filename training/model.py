"""Tiny CRNN (CNN + BiGRU + CTC) used for both numeric and driver-name OCR.

~250k parameters (~1 MB FP32), small enough for onnxruntime-web on old CPUs.
Input:  float32 [B, 1, 32, W]  (ink map, 0 = background, 1 = ink)
Output: float32 [T, B, num_classes] logits for CTC greedy decoding.
"""

from __future__ import annotations

import torch
from torch import nn


class CRNN(nn.Module):
    def __init__(self, num_classes: int, hidden: int = 96) -> None:
        super().__init__()
        self.cnn = nn.Sequential(
            nn.Conv2d(1, 24, kernel_size=3, padding=1),
            nn.BatchNorm2d(24),
            nn.ReLU(inplace=True),
            nn.MaxPool2d((2, 2)),  # 32xW -> 16xW/2
            nn.Conv2d(24, 48, kernel_size=3, padding=1),
            nn.BatchNorm2d(48),
            nn.ReLU(inplace=True),
            nn.MaxPool2d((2, 2)),  # -> 8xW/4
            nn.Conv2d(48, 64, kernel_size=3, padding=1),
            nn.BatchNorm2d(64),
            nn.ReLU(inplace=True),
            nn.MaxPool2d((2, 1)),  # -> 4xW/4
            nn.Conv2d(64, 64, kernel_size=3, padding=1),
            nn.BatchNorm2d(64),
            nn.ReLU(inplace=True),
            nn.MaxPool2d((2, 1)),  # -> 2xW/4
        )
        self.rnn = nn.GRU(
            input_size=64 * 2,
            hidden_size=hidden,
            num_layers=1,
            bidirectional=True,
            batch_first=True,
        )
        self.fc = nn.Linear(hidden * 2, num_classes)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: [B, 1, H, W]
        feat = self.cnn(x)  # [B, C, 2, T]
        b, c, h, t = feat.shape
        feat = feat.permute(0, 3, 1, 2).reshape(b, t, c * h)  # [B, T, C*2]
        feat, _ = self.rnn(feat)  # [B, T, 2*hidden]
        logits = self.fc(feat)  # [B, T, num_classes]
        return logits.permute(1, 0, 2).contiguous()  # [T, B, C]


def count_parameters(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters())
