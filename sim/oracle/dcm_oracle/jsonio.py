"""JSON encoding of the fixtures (plan 4.18).

Tensors: {"shape": [...], "re": [...], "im": [...]}, row-major, `im` omitted for real tensors.
Floats are Python floats, written by json with repr (shortest round trip). Compact separators,
keys in insertion order, one trailing newline. NaN and infinities are refused.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np


def tensor(x) -> dict:
    a = np.asarray(x)
    out = {"shape": [int(d) for d in a.shape], "re": [float(v) for v in np.real(a).ravel()]}
    if np.iscomplexobj(a):
        out["im"] = [float(v) for v in np.imag(a).ravel()]
    return out


def dumps(obj) -> str:
    return json.dumps(obj, separators=(",", ":"), allow_nan=False, ensure_ascii=False) + "\n"


def write(path: Path, obj) -> str:
    """Write canonical JSON and return the SHA-256 of the bytes written."""
    data = dumps(obj).encode("utf-8")
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()
