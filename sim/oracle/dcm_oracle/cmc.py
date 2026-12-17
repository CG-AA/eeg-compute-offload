"""Canonical microcircuit: effective rates, populations and the directed link list.

Plan sections 4.1, 4.3 and 4.5. SPM citations are `file:line` at commit
8ea577ddb2e635f05a03521953cd34da3339da61 of github.com/spm/spm.
"""
from __future__ import annotations

import math

import numpy as np

from .tables import CLASS_MASK, knob_entries

KINDS = ("ss", "sp", "ii", "dp")
SS, SP, II, DP = 0, 1, 2, 3

# spm_fx_cmc.m:46   E = [1 1/2 1 1/2]*200
E0 = (1.0 * 200.0, 0.5 * 200.0, 1.0 * 200.0, 0.5 * 200.0)
# spm_fx_cmc.m:47   G = [4 4 8 4 4 2 4 4 2 1]*200  (the comment at :125-134 says 4 for G(:,3); the code is followed)
G0 = tuple(x * 200.0 for x in (4, 4, 8, 4, 4, 2, 4, 4, 2, 1))
# spm_fx_cmc.m:48, :113   T = [2 2 16 28] / 1000
TAU0 = tuple(x / 1000.0 for x in (2, 2, 16, 28))
# spm_fx_cmc.m:150-152   j = [7 2 3 4 ...]: P.G(:,i) scales G(:,j(i)); 0-based columns
G_COLS = (6, 1, 2, 3)
# spm_dcm_delay.m:62-63  intrinsic 1 ms, extrinsic 8 ms
DELAY_INTRINSIC = 1.0 / 1000.0
DELAY_EXTRINSIC = 8.0 / 1000.0
# spm_fx_cmc.m:101  endogenous input U = u * 512
INPUT_SCALE = 512.0
# spm_fx_cmc.m:79-80  lateral threshold exp(-8), factor 1/(1 + 4)
LATERAL_THRESHOLD = math.exp(-8.0)

# Sign and populations of the four extrinsic classes (spm_fx_cmc.m:170, :188, :176, :182):
# (target kind, source kind, sign)
EXTRINSIC = ((SS, SP, +1.0), (DP, SP, +1.0), (SP, DP, -1.0), (II, DP, -1.0))

# The ten intrinsic links per region in the order of plan 4.5: (target kind, source kind, sign, G column 0-based)
#   spm_fx_cmc.m:171  ss: -G1 S(ss) - G3 S(ii) - G2 S(sp)
#   spm_fx_cmc.m:177  sp: +G8 S(ss) - G7 S(sp)
#   spm_fx_cmc.m:183  ii: +G5 S(ss) + G6 S(dp) - G4 S(ii)
#   spm_fx_cmc.m:189  dp: -G10 S(dp) - G9 S(ii)
INTRINSIC = (
    (SS, SS, -1.0, 0), (SS, II, -1.0, 2), (SS, SP, -1.0, 1),
    (SP, SS, +1.0, 7), (SP, SP, -1.0, 6),
    (II, SS, +1.0, 4), (II, DP, +1.0, 5), (II, II, -1.0, 3),
    (DP, DP, -1.0, 9), (DP, II, -1.0, 8),
)


def sigmoid_slope(S: float) -> float:
    """Slope of S(x) = 1/(1 + exp(-R x)) - 1/2 at x = 0, R = 2/3 exp(S) (spm_fx_cmc.m:89-93): R/4."""
    R = (2.0 / 3.0) * math.exp(S)
    return R / 4.0


def rates(table: dict) -> dict:
    """Effective parameters after all log-scalings (plan 4.3)."""
    n = len(table["regions"])
    # spm_fx_cmc.m:147-149   T(:,i) = T(:,i).*exp(P.T(:,i))
    tau = np.array([TAU0[k] * math.exp(table["T"][k]) for k in range(4)])
    # spm_fx_cmc.m:114, :150-153
    G = np.tile(np.array(G0), (n, 1))
    for i, j in enumerate(G_COLS):
        for r in range(n):
            G[r, j] = G[r, j] * math.exp(table["G"][r][i])
    dS = sigmoid_slope(table["S"])
    # spm_fx_cmc.m:68-71   A{c} = exp(P.A{c}) * E(c); entries outside the mask are exactly 0 (plan D9)
    a = []
    for c in range(4):
        m = table["mask"][CLASS_MASK[c]]
        a.append(np.array([[math.exp(table["A"][c][t][s]) * E0[c] if m[t][s] else 0.0 for s in range(n)] for t in range(n)]))
    # spm_fx_cmc.m:78-81   lateral (reciprocal) connections are divided by 5
    lat = [(x > LATERAL_THRESHOLD) & (x.T > LATERAL_THRESHOLD) for x in a]
    Aeff = [a[c] / (1.0 + 4.0 * lat[c]) for c in range(4)]
    # spm_dcm_delay.m:68-72
    Dx = np.exp(np.array(table["D"], dtype=float))
    delay_intrinsic = np.array([DELAY_INTRINSIC * Dx[r, r] for r in range(n)])
    delay_extrinsic = DELAY_EXTRINSIC * Dx
    np.fill_diagonal(delay_extrinsic, 0.0)
    return {
        "n": n, "tau": tau, "G": G, "dS": dS, "a": a, "lat": lat, "Aeff": Aeff,
        "delayIntrinsic": delay_intrinsic, "delayExtrinsic": delay_extrinsic,
    }


def pop_index(r: int, k: int) -> int:
    """Population index p = 4 r + k (region-major), plan 4.2."""
    return 4 * r + k


def populations(table: dict, rt: dict | None = None) -> list[dict]:
    rt = rt or rates(table)
    out = []
    for r in range(rt["n"]):
        for k in range(4):
            out.append({"id": f"r{r + 1}.{KINDS[k]}", "region": r, "kind": KINDS[k], "tau": float(rt["tau"][k])})
    return out


def links(table: dict, rt: dict | None = None) -> list[dict]:
    """Directed links in the order of plan 4.5.

    Each link has `rate0` (without exp(A), as the contract's Link) and `rate` (= rate0 * exp(knob)
    for knobbed links), both already containing the sigmoid slope.
    """
    rt = rt or rates(table)
    n, G, dS = rt["n"], rt["G"], rt["dS"]
    out = []
    for r in range(n):
        for kt, ks, sign, j in INTRINSIC:
            rate0 = sign * G[r, j] * dS
            self_link = kt == ks
            out.append({
                "target": pop_index(r, kt), "source": pop_index(r, ks), "rate0": float(rate0),
                "delay": 0.0 if self_link else float(rt["delayIntrinsic"][r]),
                "kind": "self" if self_link else "intrinsic", "rate": float(rate0),
            })
    knob = 0
    entries = knob_entries(table)
    for c in range(4):
        kt, ks, sign = EXTRINSIC[c]
        m = table["mask"][CLASS_MASK[c]]
        for s in range(n):
            for t in range(n):
                if not m[t][s]:
                    continue
                assert entries[knob] == (c, t, s)
                rate0 = sign * E0[c] * dS / (1.0 + 4.0 * float(rt["lat"][c][t, s]))
                out.append({
                    "target": pop_index(t, kt), "source": pop_index(s, ks), "rate0": float(rate0),
                    "delay": float(rt["delayExtrinsic"][t, s]), "kind": "extrinsic", "knob": knob,
                    "rate": float(rate0 * math.exp(table["A"][c][t][s])),
                })
                knob += 1
    return out


def fx_cmc(table: dict, x: np.ndarray, u: np.ndarray) -> np.ndarray:
    """Direct transcription of the nonlinear spm_fx_cmc.m:40-198 (endogenous input), for self-checks only.

    x is the spm_vec of the n x 8 state array (column-major), u has n entries.
    """
    n = len(table["regions"])
    X = x.reshape(8, n).T                           # spm_unvec: column-major n x 8
    E = np.array([1, 0.5, 1, 0.5]) * 200.0          # :46
    G = np.array([4, 4, 8, 4, 4, 2, 4, 4, 2, 1]) * 200.0   # :47
    T = np.array([2, 2, 16, 28], dtype=float)       # :48
    A = []
    for c in range(4):
        P = np.array(table["A"][c], dtype=float)
        m = np.array(table["mask"][CLASS_MASK[c]])
        A.append(np.where(m, np.exp(P), 0.0) * E[c])   # :68-71 (masked entries 0, plan D9)
    for c in range(4):                               # :78-81
        L = (A[c] > np.exp(-8)) & (A[c].T > np.exp(-8))
        A[c] = A[c] / (1 + 4 * L)
    R = 2.0 / 3.0 * np.exp(table["S"])               # :89-91
    S = 1.0 / (1.0 + np.exp(-R * X)) - 0.5           # :92-93
    U = u * 512.0                                    # :101
    T = np.ones((n, 1)) * T / 1000.0                 # :113
    G = np.ones((n, 1)) * G                          # :114
    PT = np.array(table["T"], dtype=float)[None, :]
    T = T * np.exp(PT)                               # :147-149
    PG = np.array(table["G"], dtype=float)
    for i, j in enumerate([7, 2, 3, 4]):             # :150-153 (1-based j)
        G[:, j - 1] = G[:, j - 1] * np.exp(PG[:, i])
    f = np.zeros((n, 8))
    uu = A[0] @ S[:, 2] + U                                                  # :170
    uu = -G[:, 0] * S[:, 0] - G[:, 2] * S[:, 4] - G[:, 1] * S[:, 2] + uu     # :171
    f[:, 1] = (uu - 2 * X[:, 1] - X[:, 0] / T[:, 0]) / T[:, 0]               # :172
    uu = -A[2] @ S[:, 6]                                                     # :176
    uu = G[:, 7] * S[:, 0] - G[:, 6] * S[:, 2] + uu                          # :177
    f[:, 3] = (uu - 2 * X[:, 3] - X[:, 2] / T[:, 1]) / T[:, 1]               # :178
    uu = -A[3] @ S[:, 6]                                                     # :182
    uu = G[:, 4] * S[:, 0] + G[:, 5] * S[:, 6] - G[:, 3] * S[:, 4] + uu      # :183
    f[:, 5] = (uu - 2 * X[:, 5] - X[:, 4] / T[:, 2]) / T[:, 2]               # :184
    uu = A[1] @ S[:, 2]                                                      # :188
    uu = -G[:, 9] * S[:, 6] - G[:, 8] * S[:, 4] + uu                         # :189
    f[:, 7] = (uu - 2 * X[:, 7] - X[:, 6] / T[:, 3]) / T[:, 3]               # :190
    f[:, 0] = X[:, 1]                                                        # :194-197
    f[:, 2] = X[:, 3]
    f[:, 4] = X[:, 5]
    f[:, 6] = X[:, 7]
    return f.T.reshape(-1)                                                   # :198 spm_vec (column-major)
