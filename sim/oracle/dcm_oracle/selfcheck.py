"""Self-checks of the oracle (plan 4.17). All must pass before fixtures are written.

    uv run python -m dcm_oracle.selfcheck

Exit code 0 when every check passes. Prints the T2 numbers.
"""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import numpy as np

from . import GRID9, PAPER_FREQS
from . import cmc
from . import reference as ref
from . import tables as tb

SPIKE_PATH = Path(__file__).resolve().parent.parent / "spike" / "spike.py"

# GRAND_PLAN section 8, T2 (spike numbers) and addendum D1 / plan 6 T2-contract-gaps.
T2_SPIKE = {"maxRealEigSpm": (-30.6, 0.05), "gapNoneVsSpm": (0.289, 0.005),
            "gapSpmFirstOrderVsSpm": (0.188, 0.005), "gapAllDelayedVsSpm": (0.174, 0.005)}
CONTRACT_GAPS = {"lagVsSpm": (0.379, 0.005), "pureVsSpm": (0.372, 0.005),
                 "lagVsPure": (0.021, 0.002), "lagVsNone": (0.196, 0.005)}


class Report:
    def __init__(self) -> None:
        self.failures: list[str] = []

    def check(self, name: str, value: float, limit: float, op: str = "<=") -> None:
        ok = value <= limit if op == "<=" else value >= limit
        print(f"  [{'ok' if ok else 'FAIL'}] {name}: {value:.3e} {op} {limit:.1e}")
        if not ok:
            self.failures.append(name)

    def flag(self, name: str, ok: bool, detail: str = "") -> None:
        print(f"  [{'ok' if ok else 'FAIL'}] {name}{': ' + detail if detail else ''}")
        if not ok:
            self.failures.append(name)


def sample_tables() -> list[tuple[str, dict, list[float]]]:
    out = [("default", tb.default_table(), PAPER_FREQS)]
    for i in (0, 3, 6, 9):
        t, _ = tb.random_table(i)
        out.append((f"random{i} ({len(t['regions'])} regions)", t, GRID9))
    full3 = tb.default_table(3, "full")
    out.append(("full3 (lateral)", full3, GRID9))
    return out


def fd_jacobian(table: dict, h: float = 1e-6):
    n = len(table["regions"])
    x0 = np.zeros(8 * n)
    u0 = np.zeros(n)
    J = np.zeros((8 * n, 8 * n))
    for k in range(8 * n):
        e = np.zeros(8 * n)
        e[k] = h
        J[:, k] = (cmc.fx_cmc(table, x0 + e, u0) - cmc.fx_cmc(table, x0 - e, u0)) / (2 * h)
    B = np.zeros((8 * n, n))
    for r in range(n):
        e = np.zeros(n)
        e[r] = h
        B[:, r] = (cmc.fx_cmc(table, x0, u0 + e) - cmc.fx_cmc(table, x0, u0 - e)) / (2 * h)
    return J, B


def check_jacobians(rep: Report) -> None:
    print("Base Jacobian from links vs central difference of a direct transcription of spm_fx_cmc:")
    for name, t, _ in sample_tables():
        J0, B, _ = ref.base_linearisation(t)
        Jf, Bf = fd_jacobian(t)
        rep.check(f"{name}: J0 max |diff| / max |J0|", float(np.max(np.abs(J0 - Jf)) / np.max(np.abs(J0))), 1e-6)
        rep.check(f"{name}: B  max |diff| / max |B|", float(np.max(np.abs(B - Bf)) / np.max(np.abs(B))), 1e-6)


def check_forms(rep: Report) -> None:
    print("Population form vs first-order elementwise form and the augmented lag state space:")
    for name, t, freqs in sample_tables():
        rt = cmc.rates(t)
        lk = cmc.links(t, rt)
        J0, B, C = ref.base_linearisation(t, rt, lk)
        Dc = ref.contract_delay_matrix(t, rt)
        Ds = ref.spm_delay_matrix(t, J0)
        for model, D, kernel in (("none", Dc, "none"), ("lag", Dc, "lag"), ("pure", Dc, "pure"), ("allDelayed", Ds, "pure")):
            Tp = ref.transfer_population(t, freqs, model, rt, lk)
            Te = ref.transfer_elementwise(J0, B, C, D, kernel, freqs)
            rep.check(f"{name}: {model} elementwise vs population", ref.rel(Te, Tp), 1e-12)
        A, Ba, Ca = ref.lag_state_space(t, rt, lk)
        Ts = ref.transfer_state_space(A, Ba, Ca, freqs)
        rep.check(f"{name}: lag augmented state space ({A.shape[0]} states) vs population", ref.rel(Ts, ref.transfer_population(t, freqs, "lag", rt, lk)), 1e-12)


def check_spm_routes(rep: Report) -> None:
    print("SPM split route vs SPM's literal eigen route (default table):")
    t = tb.default_table()
    for order, label in ((ref.RM_ORDER, "spm"), (0, "spm1")):
        Jd, Bd, C, info = ref.spm_operator(t, order)
        Ts, det = ref.transfer_spm_split(C, Jd, Bd, PAPER_FREQS)
        Tr = ref.transfer_spm_eig_raw(C, Jd, Bd, PAPER_FREQS)
        rep.check(f"{label}: split vs literal eigen route", ref.rel(Ts, Tr), 1e-8)
    # The split form must also hold on a table that is unstable under spm, on both branches.
    u = dict(t)
    u["S"] = 1.6
    Jd, Bd, C, info = ref.spm_operator(u)
    for freqs, label in ((GRID9, "max f > 1"), ([0.25, 0.5, 1.0], "max f <= 1")):
        Ts, det = ref.transfer_spm_split(C, Jd, Bd, freqs)
        Tr = ref.transfer_spm_eig_raw(C, Jd, Bd, freqs)
        rep.check(f"S = 1.6 ({label}): split vs literal eigen route (condV {det['condV']:.1e})", ref.rel(Ts, Tr), 1e-8)


def check_spike(rep: Report) -> None:
    print("Reproduction of oracle/spike/spike.py (default table):")
    if not SPIKE_PATH.exists():
        rep.flag("spike.py found", False, str(SPIKE_PATH))
        return
    old = sys.dont_write_bytecode
    sys.dont_write_bytecode = True          # oracle/spike/__pycache__ is tracked in git: never rewrite it
    try:
        spec = importlib.util.spec_from_file_location("spike_for_selfcheck", SPIKE_PATH)
        assert spec and spec.loader
        spike = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(spike)
    finally:
        sys.dont_write_bytecode = old
    th = spike.default_theta()
    Js, Bs = spike.jacobian(th)
    t = tb.default_table()
    J0, B, _ = ref.base_linearisation(t)
    rep.check("spike jacobian J", ref.rel(J0, Js), 1e-12)
    rep.check("spike jacobian B", ref.rel(B, Bs), 1e-12)
    tu = dict(t)
    tu["L"] = np.eye(4).tolist()
    Tt = spike.transfer_true_delay(th)
    rep.check("spike transfer_true_delay vs allDelayed", ref.rel(ref.transfer_population(tu, spike.HZ, "allDelayed"), Tt), 1e-12)


def t2_numbers() -> dict:
    t = tb.default_table()
    g = ref.delay_gaps(t, PAPER_FREQS)
    Jd, _, _, info = ref.spm_operator(t)
    return {
        "spikeReproduction": {
            "maxRealEigSpm": ref.max_real_eig(Jd),
            "gapNoneVsSpm": g["noneVsSpm"],
            "gapSpmFirstOrderVsSpm": g["spmFirstOrderVsSpm"],
            "gapAllDelayedVsSpm": g["allDelayedVsSpm"],
        },
        "contractGaps": {k: g[k] for k in ("lagVsSpm", "pureVsSpm", "lagVsPure", "lagVsNone")},
        "rm": info,
    }


def check_t2(rep: Report) -> dict:
    print("T2: the oracle reproduces the spike (default table, 42 bins 4..45 Hz):")
    nums = t2_numbers()
    for k, (want, tol) in T2_SPIKE.items():
        got = nums["spikeReproduction"][k]
        rep.check(f"{k} = {got:.5f} (spike {want})", abs(got - want), tol)
    print("Contract-model gaps (addendum D1):")
    for k, (want, tol) in CONTRACT_GAPS.items():
        got = nums["contractGaps"][k]
        rep.check(f"{k} = {got:.5f} (plan {want})", abs(got - want), tol)
    rm = nums["rm"]
    rep.flag("Robbins-Monro on the default table: 60 outer iterations, 22 terms, converged",
             rm["outerIterations"] == 60 and rm["innerMax"] == 22 and rm["converged"],
             f"{rm['outerIterations']} / {rm['innerMax']} / {rm['converged']}")
    return nums


def run() -> bool:
    rep = Report()
    check_spike(rep)
    check_jacobians(rep)
    check_forms(rep)
    check_spm_routes(rep)
    check_t2(rep)
    if rep.failures:
        print(f"selfcheck FAILED: {len(rep.failures)} check(s): " + "; ".join(rep.failures))
        return False
    print("selfcheck passed")
    return True


def main() -> int:
    return 0 if run() else 1


if __name__ == "__main__":
    sys.exit(main())
