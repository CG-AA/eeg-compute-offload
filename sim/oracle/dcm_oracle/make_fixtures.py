"""Write the golden fixtures of the target category (plan 4.18).

    uv run python -m dcm_oracle.make_fixtures --out ../fixtures/target/golden

Runs the self-checks first and writes nothing if one fails. Deterministic: a second run
reproduces every case file bit for bit (only `generated` in the manifest carries the date).
"""
from __future__ import annotations

import argparse
import copy
import datetime as _dt
import platform
import sys
from pathlib import Path

import numpy as np

from . import GRID9, ORACLE_VERSION, PAPER_FREQS, SCHEMA_VERSION, SPM_COMMIT, SPM_REPO
from . import cmc
from . import reference as ref
from . import selfcheck
from . import tables as tb
from .jsonio import tensor, write

MODELS = ("none", "lag", "pure", "spm")
LAG_STATE_SPACE_MAX = 110       # plan 4.18: lag.stateSpace only up to 110 states
RANDOM_CASES = 24
MAX_RETRIES = 50
EPS = 2.2e-16


def clean_table(t: dict) -> dict:
    """The table with the key order and value types of DcmTable (floats, booleans, strings)."""
    f = float
    return {
        "regions": [str(r) for r in t["regions"]],
        "mask": {"forward": [[bool(x) for x in row] for row in t["mask"]["forward"]],
                 "backward": [[bool(x) for x in row] for row in t["mask"]["backward"]]},
        "A": [[[f(x) for x in row] for row in t["A"][c]] for c in range(4)],
        "G": [[f(x) for x in row] for row in t["G"]],
        "T": [f(x) for x in t["T"]],
        "S": f(t["S"]),
        "D": [[f(x) for x in row] for row in t["D"]],
        "a": [[f(x) for x in row] for row in t["a"]],
        "b": [f(x) for x in t["b"]],
        "c": [[f(x) for x in row] for row in t["c"]],
        "J": [[f(x) for x in row] for row in t["J"]],
        "L": [[f(x) for x in row] for row in t["L"]],
        "delayModel": "lag",      # placeholder: the tests set it per model (plan 4.18)
    }


def compute_case(table: dict, freqs: list[float]) -> dict:
    """Everything the case file needs, plus the numbers used by the acceptance rule."""
    rt = cmc.rates(table)
    lk = cmc.links(table, rt)
    J0, B, C = ref.base_linearisation(table, rt, lk)
    Gu, Gn, Gs = ref.spectra(table, freqs)
    models: dict = {}
    for m in ("none", "lag", "pure"):
        T = ref.transfer_population(table, freqs, m, rt, lk)
        models[m] = {"transfer": T, "csd": ref.csd(T, Gu, Gn, Gs)}
    models["none"]["maxRealEig"] = ref.max_real_eig(J0)
    A, Ba, Ca = ref.lag_state_space(table, rt, lk)
    models["lag"]["maxRealEig"] = ref.max_real_eig(A)
    models["lag"]["stateSpace"] = (A, Ba, Ca)
    Dspm = ref.spm_delay_matrix(table, J0)
    Jd, Bd, info = ref.spm_delay(J0, B, Dspm)
    Tspm, det = ref.transfer_spm_split(C, Jd, Bd, freqs)
    models["spm"] = {
        "transfer": Tspm, "csd": ref.csd(Tspm, Gu, Gn, Gs), "maxRealEig": float(np.max(det["eig"].real)),
        "delayedJ": Jd, "delayedB": Bd, "rm": info, "condV": det["condV"], "conditioningEffect": det["conditioningEffect"],
    }
    return {"rt": rt, "links": lk, "J0": J0, "B": B, "C": C, "Gu": Gu, "Gn": Gn, "Gs": Gs, "models": models}


def acceptable(res: dict) -> tuple[bool, str]:
    """Acceptance rule for a random table (plan 4.18)."""
    m = res["models"]
    rm = m["spm"]["rm"]
    if not (rm["converged"] and rm["finite"]):
        return False, "Robbins-Monro loop did not converge"
    for name in ("none", "lag", "spm"):
        if not m[name]["maxRealEig"] < -5.0:
            return False, f"largest real eigenvalue {m[name]['maxRealEig']:.3f} under {name} is not below -5"
    bound = m["spm"]["condV"] * EPS * m["spm"]["conditioningEffect"]
    if not bound < 1e-10:
        return False, f"condV * eps * conditioningEffect = {bound:.2e}"
    return True, ""


def case_json(case_id: str, description: str, table: dict, freqs: list[float], res: dict, seed: int | None) -> dict:
    out: dict = {"schemaVersion": SCHEMA_VERSION, "id": case_id, "description": description}
    if seed is not None:
        out["seed"] = seed
    out["table"] = clean_table(table)
    out["knobIds"] = tb.knob_ids(table)
    out["knobValues"] = tb.knob_values(table)
    out["freqs"] = [float(f) for f in freqs]
    out["populations"] = cmc.populations(table, res["rt"])
    links = []
    for l in res["links"]:
        e = {"target": l["target"], "source": l["source"], "rate0": l["rate0"], "delay": l["delay"], "kind": l["kind"]}
        if "knob" in l:
            e["knob"] = l["knob"]
        links.append(e)
    out["links"] = links
    out["base"] = {"n": int(res["J0"].shape[0]), "J": tensor(res["J0"]), "B": tensor(res["B"]), "C": tensor(res["C"])}
    out["spectra"] = {"Gu": tensor(res["Gu"]), "Gn": tensor(res["Gn"]), "Gs": tensor(res["Gs"])}
    models = {}
    for name in MODELS:
        src = res["models"][name]
        m: dict = {"transfer": tensor(src["transfer"]), "csd": tensor(src["csd"])}
        if "maxRealEig" in src:
            m["maxRealEig"] = float(src["maxRealEig"])
        if name == "lag":
            A, Ba, Ca = src["stateSpace"]
            if A.shape[0] <= LAG_STATE_SPACE_MAX:
                m["stateSpace"] = {"n": int(A.shape[0]), "A": tensor(A), "B": tensor(Ba), "C": tensor(Ca)}
        if name == "spm":
            rm = src["rm"]
            m["delayedJ"] = tensor(src["delayedJ"])
            m["delayedB"] = tensor(src["delayedB"])
            m["rm"] = {"outerIterations": int(rm["outerIterations"]), "innerMax": int(rm["innerMax"]), "converged": bool(rm["converged"])}
            m["condV"] = float(src["condV"])
            m["conditioningEffect"] = float(src["conditioningEffect"])
        models[name] = m
    out["models"] = models
    return out


def fixed_cases() -> list[dict]:
    """Cases 000..010 (plan 4.18)."""
    out = []
    t = tb.default_table()
    out.append({"slug": "default-h1-4", "description": "default table, 4 regions, H1, L = 10 I", "table": t,
                "freqs": PAPER_FREQS, "preset": "H1"})
    t8 = tb.with_leadfield(tb.default_table(), tb.synthetic_leadfield(8, 4))
    out.append({"slug": "default-h1-4-leadfield8", "description": "default table with syntheticLeadfield(8, 4), 8 modes",
                "table": t8, "freqs": PAPER_FREQS, "preset": "H1"})
    tp = tb.default_table()
    tp["A"][1][2][3] = 0.338
    out.append({"slug": "planted-h1-4", "description": "default table with A{2} 4->3 = +0.338 (planted difference)",
                "table": tp, "freqs": PAPER_FREQS, "preset": "H1"})
    for n, preset in ((3, "chain"), (5, "hub"), (2, "full"), (8, "H1"), (8, "full")):
        out.append({"slug": f"default-{preset.lower()}-{n}", "description": f"default table, {n} regions, {preset}",
                    "table": tb.default_table(n, preset), "freqs": GRID9, "preset": preset})
    for S, slug, note in ((1.6, "s16", "unstable under spm; conditioning matters"),
                          (1.8, "s18", "strongly unstable under spm; conditioning changes the transfer by order 1")):
        ts = tb.default_table()
        ts["S"] = S
        out.append({"slug": f"default-h1-4-{slug}", "description": f"default table with S = {S} ({note})",
                    "table": ts, "freqs": GRID9, "preset": "H1"})
    ts = tb.default_table()
    ts["S"] = 1.6
    out.append({"slug": "default-h1-4-s16-lowfreq", "description": "as case-008 at 0.25, 0.5, 1 Hz (the other conditioning branch of spm_dcm_mtf.m:104)",
                "table": ts, "freqs": [0.25, 0.5, 1.0], "preset": "H1"})
    return out


def build(out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in list(out_dir.glob("case-*.json")) + [out_dir / "manifest.json"]:
        if old.exists():
            old.unlink()
    entries = []
    retries = {}
    rm_margins = {}
    specs = fixed_cases()
    idx = 0
    for spec in specs:
        case_id = f"case-{idx:03d}"
        res = compute_case(spec["table"], spec["freqs"])
        if not (res["models"]["spm"]["rm"]["converged"] and res["models"]["spm"]["rm"]["finite"]):
            raise RuntimeError(f"{case_id}: SPM delay operator did not converge")
        doc = case_json(case_id, spec["description"], spec["table"], spec["freqs"], res, None)
        fname = f"{case_id}-{spec['slug']}.json"
        sha = write(out_dir / fname, doc)
        entries.append({"id": case_id, "file": fname, "sha256": sha, "regions": len(spec["table"]["regions"]),
                        "modes": len(spec["table"]["L"]), "preset": spec["preset"], "random": False})
        rm = res["models"]["spm"]["rm"]
        rm_margins[case_id] = [rm["outerMargin"], rm["innerMargin"]]
        idx += 1
    for i in range(RANDOM_CASES):
        case_id = f"case-{idx:03d}"
        reasons = []
        for attempt in range(MAX_RETRIES):
            table, seed = tb.random_table(i, attempt)
            res = compute_case(table, GRID9)
            ok, why = acceptable(res)
            if ok:
                break
            reasons.append(f"seed {seed}: {why}")
        else:
            raise RuntimeError(f"random table {i}: no acceptable table in {MAX_RETRIES} attempts")
        if reasons:
            retries[case_id] = reasons
        n = len(table["regions"])
        preset = tb.PRESETS[i % 4]
        desc = f"random table {i}, {n} regions, {preset}, {len(table['L'])} modes"
        doc = case_json(case_id, desc, table, GRID9, res, seed)
        fname = f"{case_id}-random-{preset.lower()}-{n}.json"
        sha = write(out_dir / fname, doc)
        entries.append({"id": case_id, "file": fname, "sha256": sha, "regions": n, "modes": len(table["L"]),
                        "preset": preset, "random": True})
        rm = res["models"]["spm"]["rm"]
        rm_margins[case_id] = [rm["outerMargin"], rm["innerMargin"]]
        idx += 1

    t2 = selfcheck.t2_numbers()
    t = tb.default_table()
    J0, B, C = ref.base_linearisation(t)
    Jd, _, _, _ = ref.spm_operator(t)
    tu = copy.deepcopy(t)
    tu["L"] = np.eye(4).tolist()
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "oracleVersion": ORACLE_VERSION,
        "generated": _dt.date.today().isoformat(),
        "numpy": np.__version__,
        "python": platform.python_version(),
        "spmSource": {"repo": SPM_REPO, "commit": SPM_COMMIT},
        "cases": entries,
        "spikeReproduction": t2["spikeReproduction"],
        "contractGaps": t2["contractGaps"],
        "defaultTable": {
            "maxRealEig": {"none": ref.max_real_eig(J0), "lag": ref.max_real_eig(ref.lag_state_space(t)[0]),
                           "spm": ref.max_real_eig(Jd)},
            "noiseShare": ref.noise_share(t, PAPER_FREQS),
            "noiseShareUnitLeadfield": ref.noise_share(tu, PAPER_FREQS),
        },
        "randomRetries": retries,
        # Smallest |norm - TOL| / TOL over the break tests of the Robbins-Monro loop, [outer, inner],
        # per case: how far the iteration counts in models.spm.rm are from flipping under rounding.
        "rmMargins": rm_margins,
    }
    write(out_dir / "manifest.json", manifest)
    return manifest


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", required=True, type=Path, help="output folder, normally ../fixtures/target/golden")
    args = p.parse_args(argv)
    if not selfcheck.run():
        print("make_fixtures: selfcheck failed, nothing written", file=sys.stderr)
        return 1
    m = build(args.out)
    total = sum((args.out / e["file"]).stat().st_size for e in m["cases"])
    print(f"wrote {len(m['cases'])} cases and manifest.json to {args.out} ({total / 1e6:.2f} MB)")
    if m["randomRetries"]:
        print(f"random tables resampled: {m['randomRetries']}")
    worst = min(m["rmMargins"].items(), key=lambda kv: min(kv[1]))
    print(f"closest Robbins-Monro break test: {worst[0]} margins {worst[1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
