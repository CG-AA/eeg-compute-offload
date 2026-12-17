"""DCM tables as plain dicts with the layout of `DcmTable` (src/contracts/target.ts).

Presets, defaults, knob order, lead fields and the random tables of the golden fixtures
(plan sections 2 D5-D7, 4.11, 4.18). Values are Python floats so the JSON is exact.
"""
from __future__ import annotations

import copy
import math

import numpy as np

PRESETS = ("H1", "chain", "hub", "full")
PAPER_REGIONS = ["Occipital", "Auditory/insula", "Medial temporal", "Precuneus/PCC"]
DEFAULT_LEADFIELD_SCALE = 10.0
# Classes 0, 1 use the forward mask, 2, 3 the backward mask (spm_cmc_priors.m:63-66, :80).
CLASS_MASK = ("forward", "forward", "backward", "backward")
CLASS_NAMES = ("A{1} forward sp->ss", "A{2} forward sp->dp", "A{3} backward dp->sp", "A{4} backward dp->ii")
# Off-mask log-gain, as SPM's prior mean for absent connections (spm_cmc_priors.m:80).
OFF = -32.0


def mask_preset(n: int, preset: str) -> dict:
    """Forward mask [target][source] of plan D7 (1-based in the plan, 0-based here); backward = transpose."""
    if n < 1:
        raise ValueError("regions must be >= 1")
    fwd = [[False] * n for _ in range(n)]
    if preset == "H1":
        for s in range(n - 2):          # s -> N for s = 1..N-2
            fwd[n - 1][s] = True
        if n >= 2:                      # N -> N-1
            fwd[n - 2][n - 1] = True
    elif preset == "chain":
        for i in range(n - 1):          # i -> i+1
            fwd[i + 1][i] = True
    elif preset == "hub":
        for i in range(n - 1):          # i -> N
            fwd[n - 1][i] = True
    elif preset == "full":
        for t in range(n):
            for s in range(n):
                fwd[t][s] = t != s
    else:
        raise ValueError(f"unknown preset {preset!r}")
    bwd = [[fwd[s][t] for s in range(n)] for t in range(n)]
    return {"forward": fwd, "backward": bwd}


def class_mask(table: dict, c: int) -> list[list[bool]]:
    return table["mask"][CLASS_MASK[c]]


def default_table(regions: int = 4, preset: str = "H1", delay_model: str = "lag") -> dict:
    """SPM prior table (plan 4.11): spm_cmc_priors.m:80, :121-124; spm_ssr_priors.m:47-49; spm_L_priors.m:112."""
    if not 2 <= regions <= 8:
        raise ValueError("regions must be 2..8")
    n = regions
    mask = mask_preset(n, preset)
    A = []
    for c in range(4):
        m = mask[CLASS_MASK[c]]
        A.append([[0.0 if m[t][s] else OFF for s in range(n)] for t in range(n)])
    names = PAPER_REGIONS[:] if (n == 4 and preset == "H1") else [f"R{r + 1}" for r in range(n)]
    return {
        "regions": names,
        "mask": mask,
        "A": A,
        "G": [[0.0] * 4 for _ in range(n)],
        "T": [0.0] * 4,
        "S": 0.0,
        "D": [[0.0] * n for _ in range(n)],
        "a": [[0.0, 0.0] for _ in range(n)],
        "b": [0.0, 0.0],
        "c": [[0.0, 0.0] for _ in range(n)],
        "J": [[0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0] for _ in range(n)],
        "L": [[DEFAULT_LEADFIELD_SCALE if i == j else 0.0 for j in range(n)] for i in range(n)],
        "delayModel": delay_model,
    }


def knob_entries(table: dict) -> list[tuple[int, int, int]]:
    """In-mask entries of A: class, then source ascending, then target ascending (spm_vec order, plan D6)."""
    n = len(table["regions"])
    out = []
    for c in range(4):
        m = class_mask(table, c)
        for s in range(n):
            for t in range(n):
                if m[t][s]:
                    out.append((c, t, s))
    return out


def knob_ids(table: dict) -> list[str]:
    return [f"A{c + 1}[{t + 1}<-{s + 1}]" for c, t, s in knob_entries(table)]


def knob_values(table: dict) -> list[float]:
    return [float(table["A"][c][t][s]) for c, t, s in knob_entries(table)]


def with_knobs(table: dict, values) -> dict:
    out = copy.deepcopy(table)
    for (c, t, s), v in zip(knob_entries(table), values, strict=True):
        out["A"][c][t][s] = float(v)
    return out


def synthetic_leadfield(modes: int, regions: int, scale: float = DEFAULT_LEADFIELD_SCALE) -> list[list[float]]:
    """DCT-II columns 1..N times the scale (plan 4.11): orthonormal, zero-mean columns."""
    if modes <= regions:
        raise ValueError("synthetic lead field needs modes > regions")
    return [
        [scale * math.sqrt(2.0 / modes) * math.cos(math.pi * (2 * m + 1) * (r + 1) / (2 * modes)) for r in range(regions)]
        for m in range(modes)
    ]


def with_leadfield(table: dict, L: list[list[float]]) -> dict:
    """Install a lead field and resize c to its number of modes, copying c[0] (plan 3.2)."""
    out = copy.deepcopy(table)
    out["L"] = [[float(x) for x in row] for row in L]
    c0 = list(out["c"][0])
    out["c"] = [list(c0) for _ in range(len(L))]
    return out


def random_table(i: int, attempt: int = 0) -> tuple[dict, int]:
    """Random table i (plan 4.18). Returns (table, seed). `attempt` k uses seed 20261217 + i + 1000 k."""
    seed = 20261217 + i + 1000 * attempt
    rng = np.random.default_rng(seed)
    n = 2 + (i % 7)
    preset = PRESETS[i % 4]
    t = default_table(n, preset)
    t["regions"] = [f"R{r + 1}" for r in range(n)]
    entries = knob_entries(t)
    knobs = rng.normal(0.0, 0.25, size=len(entries))
    t = with_knobs(t, knobs)
    t["G"] = rng.normal(0.0, 0.15, size=(n, 4)).tolist()
    t["T"] = rng.normal(0.0, 0.10, size=4).tolist()
    t["S"] = float(rng.normal(0.0, 0.10))
    t["D"] = rng.normal(0.0, 0.10, size=(n, n)).tolist()
    t["a"] = rng.normal(0.0, 0.2, size=(n, 2)).tolist()
    t["b"] = rng.normal(0.0, 0.2, size=2).tolist()
    m = [n, n + 2, 8][i % 3]
    m = max(m, n)
    t["c"] = rng.normal(0.0, 0.2, size=(m, 2)).tolist()
    t["L"] = rng.normal(0.0, 5.0, size=(m, n)).tolist()
    jw = rng.normal(0.0, 0.2, size=(n, 2))
    t["J"] = [[float(jw[r, 0]), 0.0, 1.0, 0.0, 0.0, 0.0, float(jw[r, 1]), 0.0] for r in range(n)]
    return t, seed


def preset_of(table: dict) -> str | None:
    """Name of the preset whose mask equals the table's, or None."""
    n = len(table["regions"])
    for p in PRESETS:
        if mask_preset(n, p) == table["mask"]:
            return p
    return None
