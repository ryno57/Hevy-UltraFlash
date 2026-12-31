"""Train a tiny CRNN on synthetic crops (numeric/times or driver names).

Usage:
    python training/train.py --task numeric --steps 2500
    python training/train.py --task names   --steps 3000

The script writes checkpoints to training/runs/<task>-<seed>/ and, when done,
exports the best model to apps/web/public/models/ultraflash-<task>.onnx and updates
apps/web/public/models/manifest.json.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader

from charsets import CHARSETS
from export_onnx import export_onnx
from model import CRNN, count_parameters
from fonts import build_font_registry
from ink import INPUT_HEIGHT, INPUT_WIDTHS
from real_dataset import MixedCropDataset, RealCropDataset
from synth_dataset import SynthCropDataset, ctc_collate

REPO_ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = REPO_ROOT / "apps" / "web" / "public" / "models"
ENGINE_NAME = "hevy"
MODEL_FAMILY = "ultraflash"
MODEL_FILES = {"numeric": "ultraflash-numeric.onnx", "names": "ultraflash-names.onnx"}


def project_version() -> str:
    return str(json.loads((REPO_ROOT / "package.json").read_text(encoding="utf-8"))["version"])


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def greedy_decode(logits: torch.Tensor, chars: str) -> list[str]:
    """logits: [T, B, C] -> decoded strings (CTC greedy)."""
    idx = logits.detach().argmax(dim=2).cpu().numpy()  # [T, B]
    out: list[str] = []
    for b in range(idx.shape[1]):
        prev = 0
        text: list[str] = []
        for t in range(idx.shape[0]):
            cur = int(idx[t, b])
            if cur != 0 and cur != prev:
                text.append(chars[cur - 1])
            prev = cur
        out.append("".join(text))
    return out


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


@torch.no_grad()
def evaluate(model: nn.Module, loader: DataLoader, chars: str, freeze_bn: bool = False) -> dict:
    model.eval()
    exact = 0
    total = 0
    edits = 0
    length = 0
    for x, targets, target_lengths in loader:
        logits = model(x)
        preds = greedy_decode(logits, chars)
        pos = 0
        tl = target_lengths.tolist()
        tgt = targets.tolist()
        for b, pred in enumerate(preds):
            n = tl[b]
            ref = "".join(chars[i - 1] for i in tgt[pos : pos + n])
            pos += n
            total += 1
            exact += int(pred == ref)
            edits += levenshtein(pred, ref)
            length += len(ref)
    train_mode(model, freeze_bn)
    return {"exact": exact / max(1, total), "cer": edits / max(1, length), "n": total}


def train_mode(model: nn.Module, freeze_bn: bool) -> None:
    """Switch to train mode, optionally keeping BatchNorm in eval mode.

    Checkpoints imported from the delivered ONNX models have folded BatchNorm
    layers stored as identity; letting them recompute batch statistics while
    fine-tuning would corrupt the folded convolution weights' behaviour.
    """
    model.train()
    if freeze_bn:
        for module in model.modules():
            if isinstance(module, nn.BatchNorm2d):
                module.eval()


def lr_at(step: int, total_steps: int, base_lr: float, warmup: int = 80) -> float:
    if step < warmup:
        return base_lr * (step + 1) / warmup
    progress = (step - warmup) / max(1, total_steps - warmup)
    return base_lr * (0.05 + 0.95 * 0.5 * (1.0 + math.cos(math.pi * min(1.0, progress))))


def update_manifest(task: str, entry: dict) -> None:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = MODELS_DIR / "manifest.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        manifest = {"version": 1, "tasks": {}}
    manifest.setdefault("tasks", {})[task] = entry
    manifest["version"] = 1
    manifest["engine"] = ENGINE_NAME
    manifest["model"] = MODEL_FAMILY
    manifest["modelVersion"] = project_version()
    manifest["updatedAt"] = datetime.now(timezone.utc).isoformat()
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Updated", manifest_path)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", choices=list(CHARSETS), required=True)
    ap.add_argument("--steps", type=int, default=2000)
    ap.add_argument("--batch-size", type=int, default=64)
    ap.add_argument("--lr", type=float, default=1.5e-3)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--width", type=int, default=None)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--val-every", type=int, default=400)
    ap.add_argument("--val-samples", type=int, default=320)
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--run-dir", type=str, default=None)
    ap.add_argument("--no-export", action="store_true")
    # Fine-tuning on real crops (see tools/export-real-crops.ts).
    ap.add_argument("--init", type=str, default=None, help="checkpoint to continue from (fine-tune)")
    ap.add_argument("--real-meta", type=str, default=None, help="exported real crops .json path(s), comma-separated")
    ap.add_argument("--real-ratio", type=float, default=0.3, help="share of real crops per batch (0..1)")
    ap.add_argument("--real-val", type=str, default=None, help="exported real crops .json path(s) for validation, comma-separated")
    ap.add_argument("--trained-on", type=str, default="synthetic-v1", help="manifest provenance label")
    ap.add_argument("--freeze-bn", action="store_true", help="keep BatchNorm in eval mode (ONNX-imported init)")
    ap.add_argument("--freeze-cnn", action="store_true", help="freeze the CNN feature extractor (train GRU/FC only)")
    args = ap.parse_args()

    set_seed(args.seed)
    if args.threads > 0:
        torch.set_num_threads(args.threads)

    task = args.task
    width = args.width or INPUT_WIDTHS[task]
    chars = CHARSETS[task]
    num_classes = len(chars) + 1
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    run_dir = Path(args.run_dir) if args.run_dir else REPO_ROOT / "training" / "runs" / f"{task}-{args.seed}-{stamp}"
    run_dir.mkdir(parents=True, exist_ok=True)

    registry = build_font_registry(verbose=True)
    if not registry:
        raise SystemExit("No usable fonts. Put TTF/OTF files into training/fonts/.")

    train_ds = SynthCropDataset(task, length=args.steps * args.batch_size, seed=args.seed + 11, fonts=registry)
    val_ds = SynthCropDataset(task, length=args.val_samples, seed=args.seed + 999_999, fonts=registry)
    if args.real_meta:
        real_ds = RealCropDataset(args.real_meta, task, augment=True, seed=args.seed + 77)
        print(f"Real train crops: {len(real_ds)} (ratio {args.real_ratio})")
        train_source: object = MixedCropDataset(
            train_ds,
            real_ds,
            real_ratio=args.real_ratio,
            length=args.steps * args.batch_size,
            seed=args.seed + 11,
        )
    else:
        train_source = train_ds
    train_loader = DataLoader(
        train_source,
        batch_size=args.batch_size,
        shuffle=False,
        num_workers=args.workers,
        collate_fn=ctc_collate,
        persistent_workers=args.workers > 0,
        prefetch_factor=2 if args.workers > 0 else None,
    )
    val_loader = DataLoader(val_ds, batch_size=args.batch_size, shuffle=False, num_workers=0, collate_fn=ctc_collate)
    real_val_loader = None
    if args.real_val:
        real_val_ds = RealCropDataset(args.real_val, task, augment=False)
        print(f"Real val crops: {len(real_val_ds)}")
        real_val_loader = DataLoader(
            real_val_ds, batch_size=args.batch_size, shuffle=False, num_workers=0, collate_fn=ctc_collate
        )

    model = CRNN(num_classes=num_classes)
    if args.init:
        init_ckpt = torch.load(args.init, map_location="cpu", weights_only=False)
        model.load_state_dict(init_ckpt["model"])
        print(f"Initialized from {args.init} (step {init_ckpt.get('step')})")
    if args.freeze_cnn:
        for param in model.cnn.parameters():
            param.requires_grad = False
    print(f"Task={task} width={width} chars={len(chars)} params={count_parameters(model):,}")
    print(f"Trainable params: {sum(p.numel() for p in model.parameters() if p.requires_grad):,}")
    print(f"Run dir: {run_dir}")

    optimizer = torch.optim.AdamW(
        [p for p in model.parameters() if p.requires_grad], lr=args.lr, weight_decay=1e-4
    )
    ctc = nn.CTCLoss(blank=0, zero_infinity=True)

    best_exact = -1.0
    best_real_exact: float | None = None
    best_key: tuple[float, ...] | None = None
    best_path = run_dir / "best.pt"
    history: list[dict] = []
    t0 = time.time()
    step = 0
    running_loss = 0.0
    running_n = 0
    train_mode(model, args.freeze_bn)

    for x, targets, target_lengths in train_loader:
        if step >= args.steps:
            break
        lr = lr_at(step, args.steps, args.lr)
        for group in optimizer.param_groups:
            group["lr"] = lr
        optimizer.zero_grad(set_to_none=True)
        logits = model(x)  # [T, B, C]
        log_probs = logits.log_softmax(dim=2)
        input_lengths = torch.full((x.shape[0],), logits.shape[0], dtype=torch.long)
        loss = ctc(log_probs, targets, input_lengths, target_lengths)
        loss.backward()
        nn.utils.clip_grad_norm_(model.parameters(), 5.0)
        optimizer.step()
        running_loss += float(loss.item()) * x.shape[0]
        running_n += x.shape[0]
        step += 1

        if step % 100 == 0 or step == 1:
            elapsed = time.time() - t0
            fps = (step * args.batch_size) / max(elapsed, 1e-6)
            print(
                f"step {step:5d}/{args.steps}  loss {running_loss / max(1, running_n):.4f}  lr {lr:.2e}  {fps:.0f} samples/s  elapsed {elapsed:.0f}s",
                flush=True,
            )
            running_loss, running_n = 0.0, 0

        if step % args.val_every == 0 or step == args.steps:
            metrics = evaluate(model, val_loader, chars, args.freeze_bn)
            real_metrics = (
                evaluate(model, real_val_loader, chars, args.freeze_bn)
                if real_val_loader is not None
                else None
            )
            elapsed = time.time() - t0
            record = {"step": step, "loss": None, "val": metrics, "elapsed_s": round(elapsed, 1)}
            if real_metrics is not None:
                record["realVal"] = real_metrics
            history.append(record)
            suffix = (
                f" | real exact={real_metrics['exact']:.4f} cer={real_metrics['cer']:.4f} (n={real_metrics['n']})"
                if real_metrics is not None
                else ""
            )
            print(
                f"  VAL step {step}: exact={metrics['exact']:.4f} cer={metrics['cer']:.4f} (n={metrics['n']}){suffix}",
                flush=True,
            )
            ckpt = {
                "task": task,
                "width": width,
                "height": INPUT_HEIGHT,
                "chars": chars,
                "model": model.state_dict(),
                "step": step,
                "metrics": metrics,
                "realMetrics": real_metrics,
                "args": vars(args),
            }
            torch.save(ckpt, run_dir / "last.pt")
            key: tuple[float, ...] = (
                (real_metrics["exact"], metrics["exact"]) if real_metrics is not None else (metrics["exact"],)
            )
            if best_key is None or key >= best_key:
                best_key = key
                best_exact = metrics["exact"]
                best_real_exact = real_metrics["exact"] if real_metrics is not None else None
                torch.save(ckpt, best_path)
                print(f"  new best -> {best_path} (key={key})", flush=True)

    (run_dir / "history.json").write_text(json.dumps(history, indent=2), encoding="utf-8")

    if not best_path.exists():
        torch.save({"task": task, "width": width, "height": INPUT_HEIGHT, "chars": chars, "model": model.state_dict(), "step": step}, best_path)

    if not args.no_export:
        ckpt = torch.load(best_path, map_location="cpu", weights_only=False)
        export_model = CRNN(num_classes=num_classes)
        export_model.load_state_dict(ckpt["model"])
        onnx_path = MODELS_DIR / MODEL_FILES[task]
        export_onnx(export_model, width, onnx_path)
        entry = {
            "file": MODEL_FILES[task],
            "height": INPUT_HEIGHT,
            "width": width,
            "chars": chars,
            "blank": 0,
            "trainedAt": datetime.now(timezone.utc).isoformat(),
            "trainedOn": args.trained_on,
            "step": int(ckpt.get("step", 0)),
            "valExact": round(float(best_exact if best_exact >= 0 else 0.0), 4),
        }
        if best_real_exact is not None:
            entry["realValExact"] = round(float(best_real_exact), 4)
        update_manifest(task, entry)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Interrupted")
        sys.exit(130)
