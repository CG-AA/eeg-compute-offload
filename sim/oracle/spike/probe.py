"""Follow-up probes for the spike: delay operator checks, pattern-restricted machine, recovery."""
import numpy as np
from spike import *

th = default_theta()
J, B = jacobian(th)
n = len(J)

print("A. Is my port of the SPM delay operator converged and self-consistent?")
Q = delay_operator(th, J, 256); QJ = Q @ J
D = -delay_matrix(th, J)
rhs = J.copy(); P = np.eye(n); dn = np.ones_like(D)
for k in range(1, 60):
    dn = dn * D; P = P @ QJ / k; rhs = rhs + (dn * J) @ P
print(f"   residual of QJ = sum (D^n.J)(QJ)^n/n! : {np.linalg.norm(QJ-rhs)/np.linalg.norm(QJ):.2e}")
for scale in (1.0, 0.3, 0.1, 0.03):
    t2 = dict(th, D=th["D"] + np.log(scale))
    S1, _ = transfer_ref(t2, delay="first"); S2, _ = transfer_ref(t2, delay="spm"); S3 = transfer_true_delay(t2)
    print(f"   delays x{scale:4.2f}: first vs spm {relerr(S1,S2):.4f} | true vs spm {relerr(S3,S2):.4f} | first vs true {relerr(S1,S3):.4f}")

print("B. Where do SPM-operator and true-delay transfers differ? (per output<-input, relative)")
S2, _ = transfer_ref(th, delay="spm"); S3 = transfer_true_delay(th); S1, _ = transfer_ref(th, delay="first")
E = np.linalg.norm(S3 - S2, axis=0) / np.linalg.norm(S2, axis=0).max()
print(E)
print("   magnitude of SPM transfer per path (output x input), max over band:"); print(np.abs(S2).max(axis=0))
diag = [relerr(S3[:, i, i], S2[:, i, i]) for i in range(N)]
print("   diagonal paths only, true vs spm:", np.round(diag, 4), " first vs spm:", np.round([relerr(S1[:, i, i], S2[:, i, i]) for i in range(N)], 4))

print("C. Structure of the delayed Jacobian QJ (what a machine would have to realise exactly)")
vidx = [vi(k, r) for k in range(4) for r in range(N)]; iidx = [v + N for v in vidx]
Kt = QJ[np.ix_(iidx, vidx)]; Ct = QJ[np.ix_(iidx, iidx)]
K0 = J[np.ix_(iidx, vidx)]
print(f"   voltage rows unchanged: {np.allclose(QJ[vidx], J[vidx])}")
pat = np.abs(K0) > 0
for name, M in (("position coupling", Kt), ("velocity coupling", Ct)):
    off = np.abs(M[~pat]).max() / np.abs(M).max()
    print(f"   {name}: nonzero entries {(np.abs(M) > 1e-6*np.abs(M).max()).sum()} of 256 "
          f"(link pattern has {pat.sum()}); largest off-pattern entry = {off:.3f} of largest")
QB = (Q @ B)[iidx]; B0 = B[iidx]
print(f"   input matrix Q*B: nonzero {(np.abs(QB) > 1e-6*np.abs(QB).max()).sum()} (plain B has {np.count_nonzero(B0)}); "
      f"|QB-B|/|B| = {np.linalg.norm(QB-B0)/np.linalg.norm(B0):.3f}")
def tf_from(Kc, Cc, Bc):
    out = np.zeros((len(HZ), N, N), complex)
    spi = [r + N * 1 for r in range(N)]
    for f, h in enumerate(HZ):
        s = 2j * np.pi * h
        X = np.linalg.solve(s * s * np.eye(16) - s * Cc - Kc, Bc)
        out[f] = X[spi]
    return out
print(f"   exact K,C,QB (dense machine)                 vs SPM ref: {relerr(tf_from(Kt, Ct, QB), S2):.2e}")
print(f"   pattern-only K,C (36 links with position+velocity gain), exact QB : {relerr(tf_from(Kt*pat, Ct*(pat|np.eye(16,dtype=bool)), QB), S2):.4f}")
print(f"   pattern-only K,C, plain B (drive on ss only)                      : {relerr(tf_from(Kt*pat, Ct*(pat|np.eye(16,dtype=bool)), B0), S2):.4f}")

print("D. Signal against channel noise at default values (source space, L = 1)")
G_sig = csd_from_transfer(S2, th, noise=False); G_all = csd_from_transfer(S2, th)
print(f"   signal share of |CSD|: {np.linalg.norm(G_sig)/np.linalg.norm(G_all):.3f}")

print("E. Recovery of the 12 gains, noise-free, three data conditions")
names = [f"A{c+1}({t+1}<-{s+1})" for c, t, s in KNOBS]
v0 = get_knobs(th)
def run(gainL, plant, truth, sigma_rel=1e-3):
    L = np.eye(N) * gainL
    def model(v, which):
        t2 = set_knobs(th, v)
        S = machine(t2, lag_as_delay=True, L=L)[0] if which == "machine" else transfer_ref(t2, delay="first", L=L)[0]
        G = csd_from_transfer(S, t2)
        return np.concatenate([G.real.ravel(), G.imag.ravel()])
    target = model(truth, "ref")
    sig = sigma_rel * np.linalg.norm(target) / np.sqrt(len(target))
    v = v0.copy()
    for it in range(60):
        y = model(v, plant); Jm = np.zeros((len(y), 12))
        for i in range(12):
            dv = v.copy(); dv[i] += 1e-6; Jm[:, i] = (model(dv, plant) - y) / 1e-6
        H = Jm.T @ Jm / sig**2 + 16 * np.eye(12)
        g = Jm.T @ (target - y) / sig**2 - 16 * (v - v0)
        step = np.linalg.solve(H, g); step *= min(1.0, 0.5 / np.abs(step).max())
        v = v + step
        if np.abs(step).max() < 1e-8: break
    sd = np.sqrt(np.diag(np.linalg.inv(H)))
    return v, sd, it + 1, relerr(model(v, plant), target)
rng = np.random.default_rng(1)
truth = v0 + rng.normal(0, 0.25, 12); k = names.index("A2(3<-4)"); truth[k] = 0.338
for gainL, label in ((1.0, "default scale (noise-dominated)"), (10.0, "signal 100x stronger"), (100.0, "signal 10^4x stronger")):
    for plant in ("ref", "machine"):
        v, sd, it, res = run(gainL, plant, truth)
        print(f"   {label:32s} {plant:7s}: it {it:2d}  max|err| {np.abs(v-truth).max():.4f}  rms err {np.sqrt(np.mean((v-truth)**2)):.4f}  "
              f"A2(3<-4) {v[k]:+.3f} (true +0.338, sd {sd[k]:.3f})  residual {res:.1e}")
print("   truth:", np.round(truth, 3))
