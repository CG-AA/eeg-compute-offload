# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "scipy"]
# ///
"""Golden fixtures for the foundation category (docs/plans/foundation.md, section 6.2).

Run from sim/ with:  uv run --no-project oracle/foundation_fixtures.py
Writes the seven files linalg, eig, expm, fft, rng, optimize, stats (.json) into fixtures/foundation/
(path resolved from this file) and prints one line per file. Deterministic: every case draws from
numpy.random.default_rng([20261217, case_index]); a second run gives byte-identical files.
Every file is built in memory first; nothing is written unless all seven succeed.
"""
import json
import math
import os
import sys
import warnings

try:
    import numpy as np
    import scipy
    import scipy.linalg
    import scipy.optimize
    import scipy.signal
    import scipy.stats
except ImportError as exc:  # never write a partial set
    sys.exit(f"foundation_fixtures: numpy and scipy are required ({exc})")

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "fixtures", "foundation")
SEED = 20261217

# The spike is imported for the DCM Jacobian. Its __pycache__ is tracked in git, so no bytecode may be written.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(HERE, "spike"))
from spike import default_theta, jacobian, observer  # noqa: E402


def rng(case):
    return np.random.default_rng([SEED, case])


def meta():
    return {"generator": "oracle/foundation_fixtures.py", "numpy": np.__version__, "scipy": scipy.__version__, "seed": SEED}


def jmat(a):
    a = np.asarray(a, dtype=float)
    if a.ndim == 1:
        a = a[:, None]
    return {"rows": int(a.shape[0]), "cols": int(a.shape[1]), "data": a.ravel().tolist()}


def jc(a):
    a = np.asarray(a, dtype=complex)
    return {"shape": [int(s) for s in a.shape], "re": a.real.ravel().tolist(), "im": a.imag.ravel().tolist()}


def finite_or_none(v):
    v = float(v)
    return v if math.isfinite(v) else None


# ───────────────────────────── random-number mirror (plan 4.11) ─────────────────────────────
M32 = 0xFFFFFFFF


def rotl(x, k):
    return ((x << k) | (x >> (32 - k))) & M32


def mix32(z):
    z = (z + 0x9E3779B9) & M32
    z ^= z >> 16
    z = (z * 0x21F0AAAD) & M32
    z ^= z >> 15
    z = (z * 0x735A2D97) & M32
    z ^= z >> 15
    return z


class Xoshiro128:
    def __init__(self, words):
        words = [w & M32 for w in words]
        if not any(words):
            words = [1, 0, 0, 0]
        self.root = list(words)
        self.s = list(words)
        self.cache = None

    @classmethod
    def seeded(cls, seed):
        assert isinstance(seed, int) and 0 <= seed <= 2**53 - 1
        lo, hi = seed % 2**32, seed // 2**32
        h = (lo ^ (((hi + 0x9E3779B9) * 0x85EBCA6B) & M32)) & M32
        words = []
        for _ in range(4):
            h = (h + 0x9E3779B9) & M32
            words.append(mix32(h))
        return cls(words)

    def next(self):
        s = self.s
        r = (rotl((s[1] * 5) & M32, 7) * 9) & M32
        t = (s[1] << 9) & M32
        s[2] ^= s[0]
        s[3] ^= s[1]
        s[1] ^= s[2]
        s[0] ^= s[3]
        s[2] ^= t
        s[3] = rotl(s[3], 11)
        return r

    def uniform(self):
        a = self.next() >> 5
        b = self.next() >> 6
        return (a * 67108864 + b) / 9007199254740992

    def normal(self):
        if self.cache is not None:
            v, self.cache = self.cache, None
            return v
        u1 = 1 - self.uniform()
        u2 = self.uniform()
        r = math.sqrt(-2 * math.log(u1))
        th = 2 * math.pi * u2
        self.cache = r * math.sin(th)
        return r * math.cos(th)

    def fork(self, key):
        assert isinstance(key, int) and 0 <= key <= 2**32 - 1
        k = ((key + 1) * 0x9E3779B1) & M32
        c = [mix32(self.root[0] ^ k)] + [mix32(self.root[i] ^ rotl(k, 8 * i)) for i in (1, 2, 3)]
        return Xoshiro128(c)


def check_rng_golden():
    g = Xoshiro128.seeded(42)
    assert [g.next() for _ in range(4)] == [2981531395, 1526833212, 1465749526, 2616422951]
    g = Xoshiro128.seeded(42)
    assert [g.uniform() for _ in range(3)] == [0.6941918757222112, 0.3412714049904304, 0.8996364860560262]
    g = Xoshiro128.seeded(42)
    got = [g.normal() for _ in range(3)]
    want = [-0.8351806642278833, 1.2930847208117167, -1.3549532006433376]
    assert max(abs(a - b) for a, b in zip(got, want)) <= 1e-15, got
    f = Xoshiro128.seeded(42).fork(3)
    assert [f.uniform() for _ in range(3)] == [0.014213647190115308, 0.5809215353632045, 0.8311550548104897]


# ───────────────────────────── linalg.json ─────────────────────────────
def build_linalg():
    solve_cases = []
    for idx, (name, n) in enumerate([("n1", 1), ("n2", 2), ("n5", 5), ("n20", 20), ("n60", 60)]):
        g = rng(100 + idx)
        a = g.standard_normal((n, n)) + 2 * math.sqrt(n) * np.eye(n)
        b = g.standard_normal((n, 3))
        cond = np.linalg.cond(a)
        assert cond < 1e3, (name, cond)
        sign, logabsdet = np.linalg.slogdet(a)
        solve_cases.append({
            "name": name, "a": jmat(a), "b": jmat(b), "x": jmat(np.linalg.solve(a, b)), "inv": jmat(np.linalg.inv(a)),
            "det": float(np.linalg.det(a)), "sign": float(sign), "logabsdet": float(logabsdet), "cond": float(cond),
        })

    csolve_cases = []
    for idx, (name, n) in enumerate([("n1", 1), ("n3", 3), ("n16", 16), ("n64", 64)]):
        g = rng(110 + idx)
        a = g.standard_normal((n, n)) + 1j * g.standard_normal((n, n)) + 2 * math.sqrt(n) * np.eye(n)
        b = g.standard_normal((n, 4)) + 1j * g.standard_normal((n, 4))
        csolve_cases.append((name, a, b))
    # dyn16: dynamic stiffness K - w^2 M + i w C of a 16-mass chain at 10 Hz.
    n = 16
    mass = 0.02
    springs = np.logspace(math.log10(100), math.log10(6000), n)  # spring i ties mass i-1 (ground for i = 0) to mass i
    dampers = np.logspace(0, math.log10(14), n)  # each mass to ground
    K = np.zeros((n, n))
    for i, k in enumerate(springs):
        K[i, i] += k
        if i > 0:
            K[i - 1, i - 1] += k
            K[i, i - 1] -= k
            K[i - 1, i] -= k
    w = 2 * math.pi * 10
    a = K - w**2 * mass * np.eye(n) + 1j * w * np.diag(dampers)
    csolve_cases.append(("dyn16", a, np.eye(n, dtype=complex)[:, :4]))
    csolve = []
    for name, a, b in csolve_cases:
        cond = np.linalg.cond(a)
        assert cond < 1e6, (name, cond)
        d = complex(np.linalg.det(a))
        csolve.append({"name": name, "a": jc(a), "b": jc(b), "x": jc(np.linalg.solve(a, b)), "inv": jc(np.linalg.inv(a)),
                       "det": {"re": d.real, "im": d.imag}, "cond": float(cond)})

    lstsq = []
    shapes = [("tall-20x4", 20, 4), ("square-5", 5, 5), ("wide-3x6", 3, 6), ("rankdef-8x5", 8, 5)]
    for idx, (name, rows, cols) in enumerate(shapes):
        g = rng(120 + idx)
        if name == "rankdef-8x5":
            a = g.standard_normal((rows, 3)) @ g.standard_normal((3, cols))
        else:
            a = g.standard_normal((rows, cols))
        b = g.standard_normal((rows, 2))
        x, _, rank, s = np.linalg.lstsq(a, b, rcond=None)
        if name == "rankdef-8x5":
            assert rank == 3, rank
        lstsq.append({"name": name, "a": jmat(a), "b": jmat(b), "x": jmat(x), "rank": int(rank), "s": s.tolist()})

    J, B = jacobian(default_theta())
    C = observer()
    freqs = np.arange(4, 46, dtype=float)
    nI = np.eye(len(J))
    t = np.stack([C @ np.linalg.solve(2j * math.pi * f * nI - J, B) for f in freqs])
    assert t.shape == (42, 4, 4)
    resolvent = [{"name": "dcm32", "a": jmat(J), "b": jmat(B), "c": jmat(C), "freqs": freqs.tolist(), "t": jc(t)}]
    return {"meta": meta(), "solve": solve_cases, "csolve": csolve, "lstsq": lstsq, "resolvent": resolvent}


# ───────────────────────────── eig.json ─────────────────────────────
def build_eig():
    general_mats = []
    for idx, (name, n) in enumerate([("rand6", 6), ("rand12", 12), ("rand40", 40)]):
        general_mats.append((name, rng(200 + idx).standard_normal((n, n)), True))
    general_mats.append(("rot2", np.array([[0.0, 1.0], [-1.0, 0.0]]), False))
    comp = np.zeros((5, 5))
    coeffs = np.poly([1, 2, 3, 4, 5])  # monic, highest power first
    comp[0, :] = -coeffs[1:]
    comp[1:, :-1] = np.eye(4)
    general_mats.append(("companion5", comp, False))
    J, _ = jacobian(default_theta())
    general_mats.append(("dcm32", J, False))
    general_mats.append(("critical2", np.array([[0.0, 1.0], [-250000.0, -1000.0]]), False))
    general = []
    for name, a, check in general_mats:
        w, v = np.linalg.eig(a)
        cond_v = np.linalg.cond(v)
        if check:
            assert cond_v < 1e4, (name, cond_v)
        general.append({"name": name, "a": jmat(a), "values": {"re": w.real.tolist(), "im": w.imag.tolist()},
                        "cond_v": finite_or_none(cond_v)})

    symmetric = []
    for idx, (name, n) in enumerate([("sym1", 1), ("sym2", 2), ("sym10", 10), ("sym60", 60)]):
        gm = rng(210 + idx).standard_normal((n, n))
        a = (gm + gm.T) / 2
        symmetric.append({"name": name, "a": jmat(a), "values": np.linalg.eigvalsh(a).tolist()})

    generalized = []
    g = rng(220)
    n = 30
    G = g.standard_normal((n, n))
    H = g.standard_normal((n, n))
    K = G @ G.T + 30 * np.eye(n)
    M = H @ H.T * 0.01 + np.eye(n)
    generalized.append({"name": "spd30", "k": jmat(K), "m": jmat(M), "values": scipy.linalg.eigh(K, M, eigvals_only=True).tolist()})
    g = rng(221)
    n = 20
    G = g.standard_normal((n, n))
    H = g.standard_normal((n, n))
    K = G @ G.T + 20 * np.eye(n)
    M = H @ H.T * 0.01 + np.eye(n)
    S = np.diag(10.0 ** g.uniform(-2, 0, n))
    K = S @ K @ S
    M = S @ M @ S
    generalized.append({"name": "scaled20", "k": jmat(K), "m": jmat(M), "values": scipy.linalg.eigh(K, M, eigvals_only=True).tolist()})
    return {"meta": meta(), "general": general, "symmetric": symmetric, "generalized": generalized}


# ───────────────────────────── expm.json ─────────────────────────────
def build_expm():
    J, B = jacobian(default_theta())
    w = 2 * math.pi * 2e4
    zeta = 0.01
    cases = [
        ("rand6", rng(300).standard_normal((6, 6))),
        ("rand20x10", 10 * rng(301).standard_normal((20, 20))),
        ("small8", 1e-3 * rng(302).standard_normal((8, 8))),
        ("nilpotent5", np.triu(np.ones((5, 5)), 1)),
        ("zeros3", np.zeros((3, 3))),
        ("rot2", np.array([[0.0, -math.pi], [math.pi, 0.0]])),
        ("dcm32-1ms", J * 1e-3),
        ("dcm32-8ms", J * 8e-3),
        ("osc-stiff", np.array([[0.0, 1.0], [-w * w, -2 * zeta * w]]) * 1e-3),
    ]
    expm = [{"name": name, "a": jmat(a), "e": jmat(scipy.linalg.expm(a))} for name, a in cases]

    # chain3: 3 masses of 0.02 kg on springs to ground and between neighbours, light dampers to ground,
    # force input on mass 0. States [x1, x2, x3, v1, v2, v3].
    m = 0.02
    k = [3000.0, 2000.0, 1000.0]
    c = [0.5, 0.3, 0.2]
    K = np.array([[k[0] + k[1], -k[1], 0.0], [-k[1], k[1] + k[2], -k[2]], [0.0, -k[2], k[2]]])
    A3 = np.block([[np.zeros((3, 3)), np.eye(3)], [-K / m, -np.diag(c) / m]])
    B3 = np.array([[0.0], [0.0], [0.0], [1.0 / m], [0.0], [0.0]])
    c2d = []
    for name, a, b, dt in [("dcm32-1ms", J, B, 1e-3), ("chain3", A3, B3, 1e-3)]:
        ad, bd, *_ = scipy.signal.cont2discrete((a, b, np.eye(len(a)), np.zeros((len(a), b.shape[1]))), dt, method="zoh")
        c2d.append({"name": name, "a": jmat(a), "b": jmat(b), "dt": dt, "ad": jmat(ad), "bd": jmat(bd)})
    return {"meta": meta(), "expm": expm, "c2d": c2d}


# ───────────────────────────── fft.json ─────────────────────────────
def build_fft():
    ffts = []
    for idx, n in enumerate([1, 2, 8, 64, 3, 5, 12, 125, 500, 1000]):
        g = rng(400 + idx)
        x = g.standard_normal(n) + 1j * g.standard_normal(n)
        ffts.append({"n": n, "x": jc(x), "X": jc(np.fft.fft(x))})
    rffts = []
    for idx, n in enumerate([8, 9, 500]):
        x = rng(420 + idx).standard_normal(n)
        rffts.append({"n": n, "x": x.tolist(), "X": jc(np.fft.rfft(x))})
    windows = []
    for kind in ["hann", "hamming", "blackman"]:
        for n in [8, 9]:
            for periodic in [True, False]:
                w = scipy.signal.get_window(kind, n, fftbins=periodic)
                windows.append({"kind": kind, "n": n, "periodic": periodic, "w": np.asarray(w, dtype=float).tolist()})
    fs = 125.0
    fftfreq = [{"n": n, "fs": fs, "f": np.fft.fftfreq(n, 1 / fs).tolist()} for n in [8, 9]]
    rfftfreq = [{"n": n, "fs": fs, "f": np.fft.rfftfreq(n, 1 / fs).tolist()} for n in [8, 9]]
    return {"meta": meta(), "fft": ffts, "rfft": rffts, "windows": windows, "fftfreq": fftfreq, "rfftfreq": rfftfreq}


# ───────────────────────────── rng.json ─────────────────────────────
def build_rng():
    check_rng_golden()
    streams = []
    for seed in [0, 1, 42, 4294967301, 9007199254740991]:
        u = Xoshiro128.seeded(seed)
        g = Xoshiro128.seeded(seed)
        f3 = Xoshiro128.seeded(seed).fork(3)
        f31 = Xoshiro128.seeded(seed).fork(3).fork(1)
        streams.append({
            "seed": seed,
            "uniform": [u.uniform() for _ in range(16)],
            "normal": [g.normal() for _ in range(16)],
            "fork3_uniform": [f3.uniform() for _ in range(8)],
            "fork3_fork1_normal": [f31.normal() for _ in range(8)],
        })
    return {"meta": meta(), "streams": streams}


# ───────────────────────────── optimize.json ─────────────────────────────
def build_optimize():
    tol = dict(xtol=1e-15, ftol=1e-15, gtol=1e-15)
    g = rng(500)
    t = np.linspace(0, 4, 40)
    y = 2.5 * np.exp(-1.3 * t) + 0.5 + 0.05 * g.standard_normal(40)

    def res_exp(p):
        return p[0] * np.exp(-p[1] * t) + p[2] - y

    def jac_exp(p):
        e = np.exp(-p[1] * t)
        return np.column_stack([e, -p[0] * t * e, np.ones_like(t)])

    x0 = np.array([1.0, 1.0, 0.0])
    sol = scipy.optimize.least_squares(res_exp, x0, jac=jac_exp, **tol)
    assert sol.success and np.max(np.abs(sol.x - [2.5, 1.3, 0.5])) < 0.2, sol.x
    expfit = {"t": t.tolist(), "y": y.tolist(), "x0": x0.tolist(), "x": sol.x.tolist(), "cost": float(sol.cost)}

    def rosen(x):
        return np.array([10 * (x[1] - x[0] ** 2), 1 - x[0]])

    def rosen_j(x):
        return np.array([[-20 * x[0], 10.0], [-1.0, 0.0]])

    rx0 = np.array([-1.2, 1.0])
    lower = [None, None]
    upper = [0.8, None]
    lb = [-np.inf if v is None else v for v in lower]
    ub = [np.inf if v is None else v for v in upper]
    sol = scipy.optimize.least_squares(rosen, rx0, jac=rosen_j, bounds=(lb, ub), **tol)
    assert np.max(np.abs(sol.x - [0.8, 0.64])) < 1e-8 and abs(sol.cost - 0.02) < 1e-10, (sol.x, sol.cost)
    bounded = {"x0": rx0.tolist(), "lower": lower, "upper": upper, "x": sol.x.tolist(), "cost": float(sol.cost)}

    g = rng(501)
    a = g.standard_normal((30, 5))
    b = g.standard_normal(30)
    x = np.linalg.lstsq(a, b, rcond=None)[0]
    linear = {"a": jmat(a), "b": b.tolist(), "x": x.tolist()}
    return {"meta": meta(), "expfit": expfit, "rosenbrockBounded": bounded, "linear": linear}


# ───────────────────────────── stats.json ─────────────────────────────
def build_stats():
    samples = []
    ps = [0, 0.1, 0.25, 0.5, 0.9, 1]
    for idx, n in enumerate([1, 2, 7, 100]):
        x = rng(600 + idx).standard_normal(n) * 2 + 1
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # numpy warns on ddof = n; the value is nan and stored as null
            var1 = np.var(x, ddof=1)
            std1 = np.std(x, ddof=1)
        samples.append({
            "x": x.tolist(), "mean": float(np.mean(x)), "var0": float(np.var(x)),
            "var1": finite_or_none(var1), "std1": finite_or_none(std1),
            "rms": float(np.sqrt(np.mean(x * x))), "median": float(np.median(x)),
            "q": [{"p": p, "value": float(np.quantile(x, p))} for p in ps],
        })
    linfit = []
    for idx, n in enumerate([3, 50]):
        g = rng(610 + idx)
        x = np.sort(g.uniform(0, 10, n))
        y = 1.7 * x - 2.0 + 3.0 * g.standard_normal(n)
        lr = scipy.stats.linregress(x, y)
        r2 = lr.rvalue**2
        assert 0.05 < r2 < 0.99, (n, r2)  # away from 1, where scipy's (1 - r^2) form loses digits
        linfit.append({"x": x.tolist(), "y": y.tolist(), "slope": float(lr.slope), "intercept": float(lr.intercept),
                       "r2": float(r2), "slopeStdErr": float(lr.stderr)})
    return {"meta": meta(), "samples": samples, "linfit": linfit}


def main():
    builders = [("linalg", build_linalg), ("eig", build_eig), ("expm", build_expm), ("fft", build_fft),
                ("rng", build_rng), ("optimize", build_optimize), ("stats", build_stats)]
    texts = {}
    for name, build in builders:
        texts[name] = json.dumps(build(), indent=None, separators=(",", ":"), allow_nan=False)
    os.makedirs(OUT, exist_ok=True)
    for name, text in texts.items():
        path = os.path.join(OUT, f"{name}.json")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.write("\n")
        print(f"wrote {os.path.relpath(path, os.path.dirname(HERE))} ({len(text)} bytes)")


if __name__ == "__main__":
    main()
