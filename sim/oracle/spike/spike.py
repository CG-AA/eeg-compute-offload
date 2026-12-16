"""Physics spike (Step 0a of the grand plan). numpy only.

Question: can a machine of masses, bending sticks, dampers and powered followers
reproduce the linearised SPM canonical-microcircuit DCM for cross-spectra?

Reference equations are taken from the SPM source (github.com/spm/spm, main):
  spm_fx_cmc.m, spm_dcm_delay.m, spm_dcm_mtf.m, spm_csd_mtf.m, spm_csd_mtf_gu.m,
  spm_cmc_priors.m, spm_L_priors.m.
Run:  python3 spike.py
"""
import numpy as np

np.set_printoptions(precision=4, suppress=True, linewidth=160)
HZ = np.arange(4, 46, dtype=float)          # 42 integer bins, as in the paper
KINDS = ["ss", "sp", "ii", "dp"]            # state pairs 1-2, 3-4, 5-6, 7-8 in spm_fx_cmc
N = 4                                       # regions
# H1 mask, target x source (0-based). Forward 1->4, 2->4, 4->3; backward reversed.
FWD = [(3, 0), (3, 1), (2, 3)]
BWD = [(0, 3), (1, 3), (3, 2)]


# ----------------------------------------------------------------- parameters
def default_theta():
    A = [np.full((N, N), -32.0) for _ in range(4)]
    for t, s in FWD:
        A[0][t, s] = 0.0; A[1][t, s] = 0.0
    for t, s in BWD:
        A[2][t, s] = 0.0; A[3][t, s] = 0.0
    return dict(A=A, G=np.zeros((N, 4)), T=np.zeros(4), S=0.0, D=np.zeros((N, N)),
                a=np.zeros((2, N)), b=np.zeros(2), c=np.zeros((2, N)))


KNOBS = [(c, t, s) for c in (0, 1) for (t, s) in FWD] + [(c, t, s) for c in (2, 3) for (t, s) in BWD]


def get_knobs(th):
    return np.array([th["A"][c][t, s] for c, t, s in KNOBS])


def set_knobs(th, v):
    th = dict(th, A=[a.copy() for a in th["A"]])
    for (c, t, s), x in zip(KNOBS, v):
        th["A"][c][t, s] = x
    return th


def rates(th):
    """Fixed scalings of spm_fx_cmc with the free log-parameters applied."""
    E = np.array([1, .5, 1, .5]) * 200.0
    G = np.tile(np.array([4, 4, 8, 4, 4, 2, 4, 4, 2, 1]) * 200.0, (N, 1))
    T = np.tile(np.array([2, 2, 16, 28]) / 1000.0, (N, 1)) * np.exp(th["T"])[None, :]
    for i, j in enumerate([7, 2, 3, 4]):            # j = [7 2 3 4 ...] (1-based) in spm_fx_cmc
        G[:, j - 1] *= np.exp(th["G"][:, i])
    A = [np.exp(th["A"][i]) * E[i] for i in range(4)]
    for i in range(4):                              # lateral reduction
        L = (A[i] > np.exp(-8)) & (A[i].T > np.exp(-8))
        A[i] = A[i] / (1 + 4 * L)
    dS = (2.0 / 3.0) * np.exp(th["S"]) / 4.0        # slope of the sigmoid at 0
    return A, G, T, dS


def links(th):
    """Medium-neutral list of required dynamics: (target pop, source pop, signed rate, delay s).
    pop = (kind index, region). Input to a population is sum(rate * dS * v_source)."""
    A, G, T, dS = rates(th)
    out = []
    ss, sp, ii, dp = 0, 1, 2, 3
    for r in range(N):
        g = G[r]
        intr = [(ss, ss, -g[0]), (ss, ii, -g[2]), (ss, sp, -g[1]),
                (sp, ss, +g[7]), (sp, sp, -g[6]),
                (ii, ss, +g[4]), (ii, dp, +g[5]), (ii, ii, -g[3]),
                (dp, dp, -g[9]), (dp, ii, -g[8])]
        for kt, ks, w in intr:
            out.append(((kt, r), (ks, r), w * dS, 1e-3 if kt != ks else 1e-3, "intr"))
    ext = [(0, ss, sp, +1), (1, dp, sp, +1), (2, sp, dp, -1), (3, ii, dp, -1)]
    for c, kt, ks, sign in ext:
        for t in range(N):
            for s in range(N):
                if A[c][t, s] > 1e-9:
                    out.append(((kt, t), (ks, s), sign * A[c][t, s] * dS, 8e-3, "ext%d" % c))
    return out, T


def vi(k, r):   # SPM state index of the voltage of population (k, r); current is +N
    return r + N * (2 * k)


# ------------------------------------------------------------------ reference
def jacobian(th):
    """Analytic df/dx and df/du of spm_fx_cmc at x = 0 (endogenous input, U = 512 u)."""
    lk, T = links(th)
    n = 8 * N
    J = np.zeros((n, n)); B = np.zeros((n, N))
    for k in range(4):
        for r in range(N):
            v, i = vi(k, r), vi(k, r) + N
            J[v, i] = 1.0
            J[i, i] = -2.0 / T[r, k]
            J[i, v] += -1.0 / T[r, k] ** 2
    for (kt, rt), (ks, rs), w, d, _ in lk:
        J[vi(kt, rt) + N, vi(ks, rs)] += w / T[rt, kt]
    for r in range(N):
        B[vi(0, r) + N, r] = 512.0 / T[r, 0]
    return J, B


def delay_matrix(th, J):
    De = np.exp(th["D"]); Di = np.diag(np.diag(De)); De = De - Di
    De = De * 8e-3; Di = Di * 1e-3
    D = np.kron(np.ones((8, 8)) - np.eye(8), Di) + np.kron(np.ones((8, 8)), De)
    D[J == 1] = 0.0                                  # M.nodelay = 1
    return D


def delay_operator(th, J, order=256):
    """spm_dcm_delay: order 0 = first-order inverse, otherwise the Robbins-Monro series."""
    D = delay_matrix(th, J)
    n = len(J)
    if order == 0:
        return np.linalg.inv(np.eye(n) + D * J)
    D = -D
    QJ = np.linalg.solve(np.eye(n) - D * J, J)
    tol = np.linalg.norm(QJ, np.inf) * 1e-6
    Dn, dn = [], np.ones_like(D)
    for _ in range(order):
        dn = dn * D; Dn.append(dn * J)
    for _ in range(order):
        QJn = np.eye(n); Q = J.copy()
        for k in range(order):
            QJn = QJn @ QJ / (k + 1)
            dQ = Dn[k] @ QJn
            dQ[np.isnan(dQ)] = 0
            Q = Q + dQ
            if np.linalg.norm(dQ, np.inf) < tol:
                break
        QJ = QJ * 0.75 + Q * 0.25
        if np.linalg.norm(QJ - Q, np.inf) < tol:
            break
    return Q @ np.linalg.inv(J + np.eye(n) * np.exp(-16))


def observer(L=None):
    """spm_lx_erp with J = [0 0 1 0 0 0 0 0]: sp voltage, times a lead field (modes x regions)."""
    L = np.eye(N) if L is None else L
    Jw = np.zeros(8); Jw[2] = 1.0
    return np.kron(Jw[None, :], L)


def transfer_ref(th, hz=HZ, delay="spm", L=None, condition=True):
    J, B = jacobian(th)
    if delay == "none":
        Q = np.eye(len(J))
    else:
        Q = delay_operator(th, J, 0 if delay == "first" else 256)
    Jd, Bd = Q @ J, Q @ B
    C = observer(L)
    s, V = np.linalg.eig(Jd)
    if condition:                                    # spm_dcm_mtf conditioning
        s = 1j * s.imag + s.real - np.exp(s.real)
    left = C @ V; right = np.linalg.pinv(V) @ Bd
    w = 2j * np.pi * hz
    S = np.einsum("ik,fk,kj->fij", left, 1.0 / (w[:, None] - s[None, :]), right)
    return S, np.linalg.eigvals(Jd)


def transfer_true_delay(th, hz=HZ, L=None):
    """Same network, but every link carries a true pure delay exp(-s d). Exact in frequency."""
    lk, T = links(th)
    n = 4 * N
    pid = lambda k, r: r + N * k
    out = np.zeros((len(hz), N, N), complex)
    L = np.eye(N) if L is None else L
    for f, h in enumerate(hz):
        s = 2j * np.pi * h
        Z = np.zeros((n, n), complex)
        for k in range(4):
            for r in range(N):
                p = pid(k, r)
                # SPM delays the population's own restoring term by 1 ms as well
                Z[p, p] = s * s + 2 * s / T[r, k] + np.exp(-s * 1e-3) / T[r, k] ** 2
        for (kt, rt), (ks, rs), w, d, _ in lk:
            Z[pid(kt, rt), pid(ks, rs)] -= w / T[rt, kt] * np.exp(-s * d)
        Bm = np.zeros((n, N)); 
        for r in range(N):
            Bm[pid(0, r), r] = 512.0 / T[r, 0]
        X = np.linalg.solve(Z, Bm)
        out[f] = L @ X[[pid(1, r) for r in range(N)], :]
    return out


def spectra(th, hz=HZ, nchan=N):
    Gu = np.stack([np.exp(th["a"][0, i]) * hz ** (-np.exp(th["a"][1, i])) for i in range(N)], 1)
    Gn = np.exp(th["b"][0] - 2) * hz ** (-np.exp(th["b"][1]))
    Gs = np.exp(th["c"][0, 0] - 2) * hz ** (-np.exp(th["c"][1, 0]))
    return Gu, Gs, Gn


def csd_from_transfer(S, th, hz=HZ, noise=True):
    Gu, Gs, Gn = spectra(th, hz)
    G = np.einsum("fik,fk,fjk->fij", S, Gu, S.conj())
    if noise:
        nc = S.shape[1]
        G = G + Gn[:, None, None] + Gs[:, None, None] * np.eye(nc)[None]
    return G


def relerr(a, b):
    return np.linalg.norm(a - b) / np.linalg.norm(b)


# -------------------------------------------------------------------- machine
def machine(th, mass=0.02, isolation=1.0, follower_tau=0.0, lag_as_delay=False,
            damper_trim=True, hz=HZ, L=None, stick_gain=1.0):
    """Lumped machine built element by element (not from the Jacobian).

    Per population: mass m on a suspension spring k_s and a viscous damper c.
    Per directed link: a follower stage y that copies gain * x_source (first-order lag tau),
    and a stick of stiffness k_l from y to the target mass.  Force on target = k_l (y - x_t).
    isolation < 1 lets a fraction of the stick's reaction reach the source (passive stick at 0).
    Returns transfer (drive force per region -> sp displacement), scaled to model units, and a
    table of physical values.
    """
    lk, T = links(th)
    n = 4 * N
    pid = lambda k, r: r + N * k
    m = np.full(n, mass)
    k_need = np.zeros(n); c = np.zeros(n)
    for k in range(4):
        for r in range(N):
            p = pid(k, r)
            k_need[p] = m[p] / T[r, k] ** 2
            c[p] = 2 * m[p] / T[r, k]
            if damper_trim:                      # SPM delays the self restoring term by 1 ms:
                c[p] -= m[p] * 1e-3 / T[r, k] ** 2   # to first order that is a lighter damper
    stick = []        # (target, source, k_l, gain, tau)
    k_self_extra = np.zeros(n)
    for (kt, rt), (ks, rs), w, d, tag in lk:
        pt, ps = pid(kt, rt), pid(ks, rs)
        kc = m[pt] * w / T[rt, kt]               # required force per unit source displacement
        if pt == ps:                             # self-inhibition: plain added stiffness
            k_self_extra[pt] += -kc
            if damper_trim:
                c[pt] -= (-kc) * d               # its 1 ms delay, first order
            continue
        k_l = abs(kc) / stick_gain               # stick stiffness; follower gain carries the rest
        gain = np.sign(kc) * stick_gain
        tau = d if lag_as_delay else follower_tau
        stick.append((pt, ps, k_l, gain, tau, tag))
    k_sticks_on = np.zeros(n)
    for pt, ps, k_l, gain, tau, tag in stick:
        k_sticks_on[pt] += k_l
    k_susp = k_need + k_self_extra - k_sticks_on  # what the suspension itself must supply
    out = np.zeros((len(hz), N, N), complex)
    Lm = np.eye(N) if L is None else L
    for f, h in enumerate(hz):
        s = 2j * np.pi * h
        Z = np.diag(m * s * s + c * s + k_susp + k_sticks_on).astype(complex)
        for pt, ps, k_l, gain, tau, tag in stick:
            H = gain / (1 + s * tau)
            # powered part: follower output drives the stick, source feels nothing
            Z[pt, ps] -= isolation * k_l * H
            # passive part: stick end tied to the source through a lever of ratio `gain`
            Z[pt, ps] -= (1 - isolation) * k_l * gain
            Z[ps, pt] -= (1 - isolation) * k_l * gain
            Z[ps, ps] += (1 - isolation) * k_l * gain * gain
        F = np.zeros((n, N))
        for r in range(N):
            F[pid(0, r), r] = m[pid(0, r)] * 512.0 / T[r, 0]
        X = np.linalg.solve(Z, F)
        out[f] = Lm @ X[[pid(1, r) for r in range(N)], :]
    info = dict(k_susp=k_susp, k_need=k_need + k_self_extra, c=c, m=m, stick=stick, T=T)
    return out, info


# ------------------------------------------------------------------------ main
def main():
    th = default_theta()
    print("=" * 78, "\n1. Reference at SPM default values (H1 mask, 4 regions, 32 states)")
    J, B = jacobian(th)
    for name in ("none", "first", "spm"):
        S, ev = transfer_ref(th, delay=name)
        print(f"  delay={name:5s}  max Re(eig) = {ev.real.max():9.3f} 1/s   "
              f"least-damped mode: {abs(ev[np.argmax(ev.real)].imag)/2/np.pi:6.2f} Hz, "
              f"zeta = {-ev.real.max()/abs(ev[np.argmax(ev.real)]):.3f}")
    S_spm, ev = transfer_ref(th, delay="spm")
    S_unc, _ = transfer_ref(th, delay="spm", condition=False)
    print(f"  eigenvalue conditioning changes the transfer by {relerr(S_spm, S_unc):.2e} (relative)")
    G = csd_from_transfer(S_spm, th)
    p = np.abs(G[:, 3, 3])
    print(f"  auto-spectrum region 4: peak at {HZ[np.argmax(p)]:.0f} Hz; "
          f"|G| at 4/10/22/45 Hz = {p[0]:.3g} {p[6]:.3g} {p[18]:.3g} {p[41]:.3g}")
    Sn, _ = transfer_ref(th, delay="none"); Sf, _ = transfer_ref(th, delay="first")
    St = transfer_true_delay(th)
    print("  how much the delay treatment matters (relative transfer error, 4-45 Hz):")
    print(f"    no delay      vs SPM operator : {relerr(Sn, S_spm):.3f}")
    print(f"    first order   vs SPM operator : {relerr(Sf, S_spm):.3f}")
    print(f"    true delays   vs SPM operator : {relerr(St, S_spm):.3f}")
    print(f"    first order   vs true delays  : {relerr(Sf, St):.3f}")

    print("=" * 78, "\n2. Ideal machine against the reference")
    Sm, info = machine(th, damper_trim=False)
    print(f"  no-delay machine vs no-delay reference        : {relerr(Sm, transfer_ref(th, delay='none', condition=False)[0]):.2e}")
    for tau_name, kw in [("instant followers, trimmed dampers", dict()),
                         ("follower lag = DCM delay (1 / 8 ms)", dict(lag_as_delay=True))]:
        Sm, info = machine(th, **kw)
        print(f"  {tau_name:38s} vs first-order ref {relerr(Sm, Sf):.3f} | vs SPM ref {relerr(Sm, S_spm):.3f} | vs true delay {relerr(Sm, St):.3f}")

    print("=" * 78, "\n3. Physical values (mass 20 g per population, stick gain 1)")
    Sm, info = machine(th)
    T = info["T"]
    print("  pop   tau(ms)  f0(Hz)   k_total(N/m)  k_suspension(N/m)  damper(N s/m)")
    for k in range(4):
        p = 3 + N * k                      # region 4 (the hub), worst case
        print(f"  {KINDS[k]:3s}  {T[3,k]*1e3:6.1f}  {1/(2*np.pi*T[3,k]):6.1f}  {info['k_need'][p]:12.1f}  {info['k_susp'][p]:16.1f}  {info['c'][p]:12.3f}")
    neg = int((info["k_susp"] < 0).sum())
    print(f"  suspensions needing negative stiffness at stick gain 1: {neg} of {len(info['k_susp'])}")
    for sg in (2.0, 4.0, 8.0):
        _, i2 = machine(th, stick_gain=sg)
        print(f"    with follower gain {sg:.0f} (thinner sticks): {int((i2['k_susp'] < 0).sum())} negative, "
              f"min k_susp = {i2['k_susp'].min():.1f} N/m")
    ks = np.array([s[2] for s in info["stick"]])
    n_int = sum(1 for s in info["stick"] if s[5] == "intr"); n_ext = len(info["stick"]) - n_int
    print(f"  powered links: {len(info['stick'])} ({n_int} intrinsic, {n_ext} extrinsic); stick stiffness {ks.min():.1f} to {ks.max():.1f} N/m")
    E, Lr = 200e9, 0.10
    d = (ks * Lr ** 3 / 3 / E * 64 / np.pi) ** 0.25
    print(f"  as 100 mm steel cantilevers that is diameter {d.min()*1e3:.2f} to {d.max()*1e3:.2f} mm")

    print("=" * 78, "\n4. Follower bandwidth (first-order lag on every follower), error vs first-order reference")
    for bw in (50, 100, 200, 500, 1000, 5000):
        Sm, _ = machine(th, follower_tau=1 / (2 * np.pi * bw))
        print(f"  bandwidth {bw:5d} Hz : {relerr(Sm, Sf):.4f}")

    print("=" * 78, "\n5. Passive compare (isolation 1 = powered, 0 = plain sticks)")
    Sp1, _ = machine(th)
    Gp1 = csd_from_transfer(Sp1, th)
    for iso in (1.0, 0.99, 0.9, 0.5, 0.0):
        try:
            Sm, _ = machine(th, isolation=iso)
            print(f"  isolation {iso:4.2f} : transfer error {relerr(Sm, Sp1):8.3f}   CSD error {relerr(csd_from_transfer(Sm, th), Gp1):8.3f}")
        except np.linalg.LinAlgError as e:
            print(f"  isolation {iso:4.2f} : singular ({e})")

    print("=" * 78, "\n6. Can the 12 gains be recovered from the spectra? (noise-free, source space)")
    def model(v, noise=True, fn=None):
        t2 = set_knobs(th, v)
        S = machine(t2)[0] if fn == "machine" else transfer_ref(t2, delay="first")[0]
        G = csd_from_transfer(S, t2, noise=noise)
        return np.concatenate([G.real.ravel(), G.imag.ravel()])
    v0 = get_knobs(th)
    def jac(v, **kw):
        y0 = model(v, **kw); Jm = np.zeros((len(y0), len(v)))
        for i in range(len(v)):
            dv = v.copy(); dv[i] += 1e-5
            Jm[:, i] = (model(dv, **kw) - y0) / 1e-5
        return Jm, y0
    Jm, y0 = jac(v0)
    sv = np.linalg.svd(Jm / np.linalg.norm(y0), compute_uv=False)
    print("  singular values of d(CSD)/d(log-gain), relative:", sv)
    print(f"  condition number {sv[0]/sv[-1]:.1f}")
    print("  (default scale is ~94% channel noise, so sensitivity is low; fits are in probe.py and probe2.py)")


if __name__ == "__main__":
    main()
