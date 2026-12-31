"""Import the shipped UltraFlash ONNX weights back into a PyTorch checkpoint.

Used to resume fine-tuning from the delivered 1.3.0 weights without the
original PyTorch checkpoints. BatchNorm layers are identity because the ONNX
export folded them into the preceding Conv weights/biases.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))

from charsets import CHARSETS
from model import CRNN


def reorder_gru_gate_rows(mat: np.ndarray, hidden: int) -> np.ndarray:
    """ONNX GRU gate order (z, r, h) -> PyTorch (r, z, n)."""
    return np.concatenate([mat[hidden : 2 * hidden], mat[:hidden], mat[2 * hidden : 3 * hidden]], axis=0)


def import_onnx(onnx_path: Path, task: str, width: int) -> dict:
    chars = CHARSETS[task]
    num_classes = len(chars) + 1
    model = CRNN(num_classes=num_classes)
    state = model.state_dict()

    graph = onnx.load(str(onnx_path)).graph
    init = {i.name: onnx.numpy_helper.to_array(i) for i in graph.initializer}
    nodes = {n.name: n for n in graph.node}

    # Conv weights/biases in layer order.
    conv_nodes = [n for n in graph.node if n.op_type == "Conv"]
    conv_targets = [0, 4, 8, 12]
    if len(conv_nodes) != len(conv_targets):
        raise RuntimeError(f"Expected 4 Conv nodes, got {len(conv_nodes)}")
    for node, layer in zip(conv_nodes, conv_targets):
        w = init[node.input[1]]
        b = init[node.input[2]]
        state[f"cnn.{layer}.weight"] = torch.from_numpy(w.copy())
        state[f"cnn.{layer}.bias"] = torch.from_numpy(b.copy())
    # Folded BatchNorm layers become identity.
    for bn_layer in (1, 5, 9, 13):
        state[f"cnn.{bn_layer}.weight"] = torch.ones_like(state[f"cnn.{bn_layer}.weight"])
        state[f"cnn.{bn_layer}.bias"] = torch.zeros_like(state[f"cnn.{bn_layer}.bias"])
        state[f"cnn.{bn_layer}.running_mean"] = torch.zeros_like(state[f"cnn.{bn_layer}.running_mean"])
        state[f"cnn.{bn_layer}.running_var"] = torch.ones_like(state[f"cnn.{bn_layer}.running_var"])
        state[f"cnn.{bn_layer}.num_batches_tracked"] = torch.zeros_like(state[f"cnn.{bn_layer}.num_batches_tracked"])

    gru_node = [n for n in graph.node if n.op_type == "GRU"][0]
    w_all = init[gru_node.input[1]]  # [2, 3h, input]
    r_all = init[gru_node.input[2]]  # [2, 3h, h]
    b_all = init[gru_node.input[3]]  # [2, 6h]
    num_dir, three_h, in_size = w_all.shape
    hidden = three_h // 3
    if num_dir != 2 or hidden != 96 or in_size != 128:
        raise RuntimeError(f"Unexpected GRU layout: {w_all.shape}")
    for d, suffix in ((0, ""), (1, "_reverse")):
        w = reorder_gru_gate_rows(w_all[d], hidden)
        r = reorder_gru_gate_rows(r_all[d], hidden)
        wb = reorder_gru_gate_rows(b_all[d][:three_h], hidden)
        rb = reorder_gru_gate_rows(b_all[d][three_h:], hidden)
        state[f"rnn.weight_ih_l0{suffix}"] = torch.from_numpy(w.copy())
        state[f"rnn.weight_hh_l0{suffix}"] = torch.from_numpy(r.copy())
        state[f"rnn.bias_ih_l0{suffix}"] = torch.from_numpy(wb.copy())
        state[f"rnn.bias_hh_l0{suffix}"] = torch.from_numpy(rb.copy())

    matmul_node = [n for n in graph.node if n.op_type == "MatMul"][0]
    fc_w = init[matmul_node.input[1]]  # [192, num_classes]
    state["fc.weight"] = torch.from_numpy(fc_w.T.copy())
    state["fc.bias"] = torch.from_numpy(init["fc.bias"].copy())
    model.load_state_dict(state)
    model.eval()

    # Parity check against ONNX Runtime.
    rng = np.random.default_rng(7)
    x = rng.random((3, 1, 32, width), dtype=np.float32)
    with torch.no_grad():
        ref = model(torch.from_numpy(x)).numpy()
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    got = sess.run(None, {"input": x})[0]
    diff = float(np.max(np.abs(ref - got)))
    print(f"{task}: parity max diff {diff:.2e}")
    if diff > 2e-3:
        raise RuntimeError("Imported PyTorch weights do not match ONNX")
    return {
        "task": task,
        "width": width,
        "height": 32,
        "chars": chars,
        "model": model.state_dict(),
        "step": 0,
        "importedFrom": onnx_path.name,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", choices=list(CHARSETS), required=True)
    ap.add_argument("--onnx", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--width", type=int, default=None)
    args = ap.parse_args()
    width = args.width or {"numeric": 192, "names": 320}[args.task]
    ckpt = import_onnx(Path(args.onnx), args.task, width)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    torch.save(ckpt, out)
    print("Saved", out)


if __name__ == "__main__":
    main()
