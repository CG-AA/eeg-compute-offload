"""Spike probe 2: does a group difference in one gain survive model mismatch and part tolerance?"""
import numpy as np, time
from spike import *
import spike

th = default_theta(); v0 = get_knobs(th)
names = [f"A{c+1}({t+1}<-{s+1})" for c, t, s in KNOBS]; k = names.index("A2(3<-4)")
L = np.eye(N) * 10.0          # lead-field scale that makes the signal dominate channel noise

def machine_tol(t2, tol=None, **kw):
    """machine() with per-part stiffness and damper errors (multiplicative), fixed per machine."""
    if tol is None:
        return machine(t2, lag_as_delay=True, L=L, **kw)[0]
    return machine_perturbed(t2, tol)

def machine_perturbed(t2, tol):
    lk, T = links(t2); n = 4 * N; pid = lambda kk, r: r + N * kk
    m = np.full(n, 0.02); e_k, e_c, e_l = tol
    out = np.zeros((len(HZ), N, N), complex)
    kn = np.zeros(n); c = np.zeros(n); stick = []
    for kk in range(4):
        for r in range(N):
            p = pid(kk, r); kn[p] = m[p] / T[r, kk] ** 2; c[p] = 2 * m[p] / T[r, kk] - m[p] * 1e-3 / T[r, kk] ** 2
    for (kt, rt), (ks, rs), w, d, tag in lk:
        pt, ps = pid(kt, rt), pid(ks, rs); kc = m[pt] * w / T[rt, kt]
        if pt == ps: kn[pt] += -kc; c[pt] -= (-kc) * d
        else: stick.append((pt, ps, kc, d))
    for f, h in enumerate(HZ):
        s = 2j * np.pi * h
        Z = np.diag(m * s * s + c * e_c * s + kn * e_k).astype(complex)
        for j, (pt, ps, kc, d) in enumerate(stick):
            Z[pt, ps] -= kc * e_l[j] / (1 + s * d)
        F = np.zeros((n, N))
        for r in range(N): F[pid(0, r), r] = m[pid(0, r)] * 512.0 / T[r, 0]
        out[f] = L @ np.linalg.solve(Z, F)[[pid(1, r) for r in range(N)], :]
    return out

def model(v, which, tol=None):
    t2 = set_knobs(th, v)
    if which == "spm":     S = transfer_ref(t2, delay="spm", L=L)[0]
    elif which == "first": S = transfer_ref(t2, delay="first", L=L)[0]
    else:                  S = machine_tol(t2, tol)
    G = csd_from_transfer(S, t2)
    return np.concatenate([G.real.ravel(), G.imag.ravel()])

def fit(target, which, tol=None, sigma_rel=1e-2, iters=40):
    sig = sigma_rel * np.linalg.norm(target) / np.sqrt(len(target)); v = v0.copy()
    for it in range(iters):
        y = model(v, which, tol); Jm = np.zeros((len(y), 12))
        for i in range(12):
            dv = v.copy(); dv[i] += 1e-6; Jm[:, i] = (model(dv, which, tol) - y) / 1e-6
        H = Jm.T @ Jm / sig**2 + 16 * np.eye(12)
        g = Jm.T @ (target - y) / sig**2 - 16 * (v - v0)
        step = np.linalg.solve(H, g); step *= min(1.0, 0.5 / np.abs(step).max()); v = v + step
        if np.abs(step).max() < 1e-6: break
    return v, relerr(model(v, which, tol), target)

rng = np.random.default_rng(7)
print("Data: SPM-operator reference. Two tables per case that differ only by +0.338 on A2(3<-4).")
print("Fitted with: the first-order-delay reference, and the machine (lagging followers).")
rows = []
t0 = time.time()
for case in range(6):
    base = v0 + rng.normal(0, 0.25, 12)
    hi = base.copy(); hi[k] += 0.338
    ya, yb = model(base, "spm"), model(hi, "spm")
    r = [case]
    for which in ("first", "machine"):
        va, ra = fit(ya, which); vb, rb = fit(yb, which)
        r += [vb[k] - va[k], np.abs(va - base).max(), np.sqrt(np.mean((va - base) ** 2)), ra,
              np.abs((vb - va) - (hi - base)).max()]
    rows.append(r)
    print(f"  case {case}: first-order fit: diff {r[1]:+.3f} (abs err max {r[2]:.2f}, rms {r[3]:.2f}, residual {r[4]:.3f}, worst spill {r[5]:.3f}) | "
          f"machine fit: diff {r[6]:+.3f} (abs err max {r[7]:.2f}, rms {r[8]:.2f}, residual {r[9]:.3f}, worst spill {r[10]:.3f})", flush=True)
R = np.array(rows)
print(f"  recovered difference, true +0.338: first-order {R[:,1].mean():+.3f} +- {R[:,1].std():.3f} | machine {R[:,6].mean():+.3f} +- {R[:,6].std():.3f}   ({time.time()-t0:.0f} s)")

print("\nPart tolerance: data from an exact machine, fitted with a machine whose parts are off (uncalibrated).")
for pct in (0.1, 0.5, 1.0, 2.0, 5.0):
    d_err, a_err = [], []
    for case in range(4):
        r2 = np.random.default_rng(100 + case)
        base = v0 + r2.normal(0, 0.25, 12); hi = base.copy(); hi[k] += 0.338
        tol = (1 + r2.normal(0, pct / 100, 16), 1 + r2.normal(0, pct / 100, 16), 1 + r2.normal(0, pct / 100, 36))
        ya, yb = model(base, "machine"), model(hi, "machine")
        va, _ = fit(ya, "machine", tol); vb, _ = fit(yb, "machine", tol)
        d_err.append(vb[k] - va[k]); a_err.append(np.sqrt(np.mean((va - base) ** 2)))
    print(f"  stiffness/damper error {pct:4.1f}% (rod diameter error {pct/4:.2f}%): rms abs gain error {np.mean(a_err):.3f}, "
          f"recovered difference {np.mean(d_err):+.3f} +- {np.std(d_err):.3f}")
