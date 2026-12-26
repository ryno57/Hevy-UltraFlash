"""Export a CRNN to ONNX and verify it with onnxruntime."""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch

from charsets import CHARSETS
from model import CRNN


def export_onnx(model: CRNN, width: int, out_path: Path, opset: int = 17) -> None:
    model.eval()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    dummy = torch.zeros(2, 1, 32, width, dtype=torch.float32)
    kwargs = dict(
        input_names=["input"],
        output_names=["logits"],
        dynamic_axes={"input": {0: "batch"}, "logits": {1: "batch"}},
        opset_version=opset,
        do_constant_folding=True,
    )
    try:
        torch.onnx.export(model, dummy, str(out_path), dynamo=False, **kwargs)
    except TypeError:
        torch.onnx.export(model, dummy, str(out_path), **kwargs)

    onnx_model = onnx.load(str(out_path))
    onnx.checker.check_model(onnx_model)

    # Numerical parity check: torch vs onnxruntime on the same random input.
    rng = np.random.default_rng(7)
    test_x = rng.random((3, 1, 32, width), dtype=np.float32)
    with torch.no_grad():
        ref = model(torch.from_numpy(test_x)).numpy()
    sess = ort.InferenceSession(str(out_path), providers=["CPUExecutionProvider"])
    got = sess.run(None, {"input": test_x})[0]
    max_diff = float(np.max(np.abs(ref - got)))
    if max_diff > 2e-3:
        raise RuntimeError(f"ONNX parity check failed: max diff {max_diff}")
    print(f"Exported {out_path.name}: {out_path.stat().st_size / 1024:.0f} KB, parity max diff {max_diff:.2e}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", choices=list(CHARSETS), required=True)
    ap.add_argument("--checkpoint", required=True)
    ap.add_argument("--width", type=int, default=None)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    width = args.width or {"numeric": 192, "names": 320}[args.task]
    checkpoint = torch.load(args.checkpoint, map_location="cpu", weights_only=False)
    num_classes = len(CHARSETS[args.task]) + 1
    model = CRNN(num_classes=num_classes)
    model.load_state_dict(checkpoint["model"])
    export_onnx(model, width, Path(args.out))


if __name__ == "__main__":
    main()
