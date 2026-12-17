"""Reference transfers, delay operators, state spaces, spectra and gaps (plan 4.4 to 4.10, 4.14, 4.17).

Formulation (deliberately different from the TypeScript port, plan D4):
  * the base Jacobian is assembled from the link list, not row by row;
  * the transfers of none / lag / pure / allDelayed use the second-order population form
    Z(s) v = b u of size 4N;
  * the SPM operator is a port of spm_dcm_delay.m, followed by spm_dcm_mtf.m's eigen route.

State order (plan 4.2): SPM's spm_vec of the N x 8 state array, index r + N j with
j = 0..7 = ss V, ss I, sp V, sp I, ii V, ii I, dp V, dp I.
"""
from __future__ import annotations

import math

import numpy as np

from .cmc import INPUT_SCALE, SS, links, rates

# spm_dcm_delay.m:35  order of the series; :136 averaging constant; :137 tolerance factor
RM_ORDER = 256
RM_A = 1.0 / 4.0
RM_TOL = 1e-6
# spm_dcm_delay.m:175, spm_inv.m:29  regulariser of the final inverse
INV_REG = math.exp(-16.0)


# ----------------------------------------------------------------------------- indices

def v_index(n: int, r: int, k: int) -> int:
    """Voltage of population (r, k): r + N (2k) (spm_fx_cmc.m:7-14, spm_vec column-major)."""
    return r + n * (2 * k)


def i_index(n: int, r: int, k: int) -> int:
    """Current of population (r, k): voltage index + N."""
    return v_index(n, r, k) + n


def rel(a: np.ndarray, b: np.ndarray) -> float:
    """Relative Frobenius error |a - b| / |b| over all entries."""
    return float(np.linalg.norm((a - b).ravel()) / np.linalg.norm(np.asarray(b).ravel()))


# ----------------------------------------------------------------------------- linearisation

def base_linearisation(table: dict, rt: dict | None = None, lk: list | None = None):
    """J0, B, C at x = 0 in SPM state order, assembled from the link list (plan 4.17).

    Structural entries (spm_fx_cmc.m:172, :178, :184, :190, :194-197):
        J0[v][i] = 1,  J0[i][i] = -2/tau,  J0[i][v] += -1/tau^2
    Links: J0[i(target)][v(source)] += rate / tau_target
    Input  (spm_fx_cmc.m:101, :170-172): B[i(t, ss)][t] = 512 / tau_ss
    Output (spm_lx_erp.m:33 kron(P.J, L); spm_gx_erp.m:28): C[m][r + N j] = L[m][r] J[r][j]
    """
    rt = rt or rates(table)
    lk = lk if lk is not None else links(table, rt)
    n = rt["n"]
    tau = rt["tau"]
    ns = 8 * n
    J = np.zeros((ns, ns))
    for r in range(n):
        for k in range(4):
            v, i = v_index(n, r, k), i_index(n, r, k)
            J[v, i] = 1.0
            J[i, i] = -2.0 / tau[k]
            J[i, v] += -1.0 / tau[k] ** 2
    for l in lk:
        rt_, kt = divmod(l["target"], 4)
        rs_, ks = divmod(l["source"], 4)
        J[i_index(n, rt_, kt), v_index(n, rs_, ks)] += l["rate"] / tau[kt]
    B = np.zeros((ns, n))
    for r in range(n):
        B[i_index(n, r, SS), r] = INPUT_SCALE / tau[SS]
    L = np.array(table["L"], dtype=float)
    W = np.array(table["J"], dtype=float)
    M = L.shape[0]
    C = np.zeros((M, ns))
    for m in range(M):
        for r in range(n):
            for j in range(8):
                C[m, r + n * j] = L[m, r] * W[r, j]
    return J, B, C


# ----------------------------------------------------------------------------- delay matrices

def contract_delay_matrix(table: dict, rt: dict | None = None) -> np.ndarray:
    """Plan D1: non-zero only on (current of (t,p), voltage of (s,q)) with (t,p) != (s,q)."""
    rt = rt or rates(table)
    n = rt["n"]
    D = np.zeros((8 * n, 8 * n))
    for t in range(n):
        for p in range(4):
            row = i_index(n, t, p)
            for s in range(n):
                for q in range(4):
                    col = v_index(n, s, q)
                    if t != s:
                        D[row, col] = rt["delayExtrinsic"][t, s]
                    elif p != q:
                        D[row, col] = rt["delayIntrinsic"][t]
    return D


def spm_delay_matrix(table: dict, J0: np.ndarray) -> np.ndarray:
    """SPM's delay matrix, spm_dcm_delay.m:68-81 and :112-117 (M.nodelay = 1)."""
    De = np.exp(np.array(table["D"], dtype=float))    # :68
    Di = np.diag(np.diag(De))                          # :69
    De = De - Di                                       # :70
    De = De * 8.0 / 1000.0                             # :71
    Di = Di * 1.0 / 1000.0                             # :72
    De = np.kron(np.ones((8, 8)), De)                  # :79
    Di = np.kron(np.ones((8, 8)) - np.eye(8), Di)      # :80
    D = Di + De                                        # :81
    D[J0 == 1] = 0.0                                   # :115
    return D


# ----------------------------------------------------------------------------- spm_dcm_delay

def spm_delay(J: np.ndarray, B: np.ndarray, D: np.ndarray, order: int = RM_ORDER):
    """Port of spm_dcm_delay.m:127-175 followed by spm_dcm_mtf.m:88-89.

    Returns (Jd, Bd, info). order 0 is the first-order operator Q = inv(I + D o J).
    """
    n = J.shape[0]
    I = np.eye(n)
    if order == 0:                                     # :127-130
        Q1 = np.linalg.inv(I + D * J)
        info = {"outerIterations": 0, "innerMax": 0, "converged": True, "finite": True, "tol": 0.0,
                "outerMargin": math.inf, "innerMargin": math.inf}
        Jd, Bd = Q1 @ J, Q1 @ B
        info["finite"] = bool(np.all(np.isfinite(Jd)) and np.all(np.isfinite(Bd)))
        return Jd, Bd, info
    Dm = -D                                            # :134
    QJ = np.linalg.solve(I - Dm * J, J)                # :135
    TOL = np.linalg.norm(QJ, np.inf) * RM_TOL          # :137
    Dn: list[np.ndarray] = []                          # :138-143, built lazily: Dn[k] = (Dm .^ (k+1)) .* J
    dn = np.ones_like(Dm)

    def dn_term(k: int) -> np.ndarray:
        nonlocal dn
        while len(Dn) <= k:
            dn = dn * Dm                               # :141 dn = dn.*D
            Dn.append(dn * J)                          # :142 Dn{n} = dn.*J
        return Dn[k]

    converged = False
    inner_max = 0
    outer = 0
    # Smallest ratio |norm - TOL| / TOL met by any break test that decided a count; reported
    # so that a reader can see how far each count is from flipping under rounding.
    inner_margin = math.inf
    outer_margin = math.inf
    Q = J.copy()
    for it in range(order):                            # :149
        outer = it + 1
        QJn = None
        Q = J.copy()                                   # :151-152
        k_used = order
        for k in range(order):                         # :153
            QJn = QJ / (k + 1) if QJn is None else (QJn @ QJ) / (k + 1)   # :157 (QJn starts as 1)
            dQ = dn_term(k) @ QJn                      # :158
            dQ[np.isnan(dQ)] = 0.0                     # :159
            Q = Q + dQ                                 # :160
            nd = np.linalg.norm(dQ, np.inf)
            inner_margin = min(inner_margin, abs(nd - TOL) / TOL)
            if nd < TOL:                               # :164
                k_used = k + 1
                break
        inner_max = max(inner_max, k_used)
        QJ = QJ * (1.0 - RM_A) + Q * RM_A              # :170
        no = np.linalg.norm(QJ - Q, np.inf)
        outer_margin = min(outer_margin, abs(no - TOL) / TOL)
        if no < TOL:                                   # :172
            converged = True
            break
    # :175  Q = Q*spm_inv(J, exp(-16)); spm_dcm_mtf.m:88-89  dfdx = Q*J, dfdu = Q*B
    X = np.linalg.solve(J + np.eye(n) * INV_REG, np.hstack([J, B]))
    Jd = Q @ X[:, :n]
    Bd = Q @ X[:, n:]
    finite = bool(np.all(np.isfinite(Jd)) and np.all(np.isfinite(Bd)))
    info = {"outerIterations": outer, "innerMax": inner_max, "converged": converged, "finite": finite,
            "tol": float(TOL), "outerMargin": float(outer_margin), "innerMargin": float(inner_margin)}
    return Jd, Bd, info


# ----------------------------------------------------------------------------- transfers

def transfer_population(table: dict, freqs, model: str, rt: dict | None = None, lk: list | None = None) -> np.ndarray:
    """Second-order population form (plan 4.17), shape [F, M, N].

        Z[p][p]   = s^2 + 2 s/tau_p + rho_p(s)/tau_p^2
        Z[t][src] -= (rate/tau_t) h(s, delay)
        b[4r][r]  = 512/tau_ss
        T = L W Z^-1 b,  W[r][4r + k] = J[r][2k]

    model: none (h = 1), lag (1/(1 + s d)), pure (exp(-s d)) with self links instant;
    allDelayed: pure delays on every term, including the restoring term and self links,
    with the intrinsic delay of the region (SPM's delay matrix, the spike's transfer_true_delay).
    """
    rt = rt or rates(table)
    lk = lk if lk is not None else links(table, rt)
    n, tau = rt["n"], rt["tau"]
    P = 4 * n
    W = np.array(table["J"], dtype=float)
    if np.any(W[:, 1::2] != 0):
        raise ValueError("the oracle does not generate tables with current weights in J")
    L = np.array(table["L"], dtype=float)
    Wp = np.zeros((n, P))
    for r in range(n):
        for k in range(4):
            Wp[r, 4 * r + k] = W[r, 2 * k]
    b = np.zeros((P, n))
    for r in range(n):
        b[4 * r + SS, r] = INPUT_SCALE / tau[SS]
    taus = np.array([tau[p % 4] for p in range(P)])
    di = rt["delayIntrinsic"]
    freqs = np.asarray(freqs, dtype=float)
    out = np.zeros((len(freqs), L.shape[0], n), dtype=complex)
    for f, hz in enumerate(freqs):
        s = 2j * np.pi * hz
        Z = np.zeros((P, P), dtype=complex)
        for p in range(P):
            rho = np.exp(-s * di[p // 4]) if model == "allDelayed" else 1.0
            Z[p, p] = s * s + 2.0 * s / taus[p] + rho / taus[p] ** 2
        for l in lk:
            t, src = l["target"], l["source"]
            if model == "none":
                h = 1.0
            elif model == "allDelayed":
                d = di[t // 4] if l["kind"] == "self" else l["delay"]
                h = np.exp(-s * d)
            elif l["kind"] == "self":
                h = 1.0
            elif model == "lag":
                h = 1.0 / (1.0 + s * l["delay"])
            elif model == "pure":
                h = np.exp(-s * l["delay"])
            else:
                raise ValueError(model)
            Z[t, src] -= l["rate"] / taus[t] * h
        X = np.linalg.solve(Z, b)
        out[f] = L @ (Wp @ X)
    return out


def transfer_elementwise(J0: np.ndarray, B: np.ndarray, C: np.ndarray, D: np.ndarray, kernel: str, freqs) -> np.ndarray:
    """First-order form T = C (sI - J0 o H(s))^-1 B (plan 4.7), for the self-check only."""
    n = J0.shape[0]
    freqs = np.asarray(freqs, dtype=float)
    out = np.zeros((len(freqs), C.shape[0], B.shape[1]), dtype=complex)
    delayed = D != 0
    for f, hz in enumerate(freqs):
        s = 2j * np.pi * hz
        H = np.ones((n, n), dtype=complex)
        if kernel == "lag":
            H[delayed] = 1.0 / (1.0 + s * D[delayed])
        elif kernel == "pure":
            H[delayed] = np.exp(-s * D[delayed])
        elif kernel != "none":
            raise ValueError(kernel)
        out[f] = C @ np.linalg.solve(s * np.eye(n) - J0 * H, B)
    return out


def transfer_state_space(A: np.ndarray, B: np.ndarray, C: np.ndarray, freqs) -> np.ndarray:
    n = A.shape[0]
    freqs = np.asarray(freqs, dtype=float)
    out = np.zeros((len(freqs), C.shape[0], B.shape[1]), dtype=complex)
    for f, hz in enumerate(freqs):
        s = 2j * np.pi * hz
        out[f] = C @ np.linalg.solve(s * np.eye(n) - A, B)
    return out


def conditioning(lam: np.ndarray, freqs) -> np.ndarray:
    """e_k such that the conditioned pole is lambda_k - e_k (spm_dcm_mtf.m:101-105)."""
    if np.max(freqs) > 1:
        return np.exp(lam.real)                               # :102  s = 1j imag + real - exp(real)
    return np.maximum(0.0, lam.real + 1.0 / 32.0)             # :104  s = 1j imag + min(real, -1/32)


def transfer_spm_split(C: np.ndarray, Jd: np.ndarray, Bd: np.ndarray, freqs):
    """SPM's transfer in split form (plan 4.7): direct solve plus the conditioning summed over modes.

    T = C (sI - Jd)^-1 Bd + sum_k (C v_k) factor_k w_k,  W = V^-1 Bd,  a_k = s - lambda_k,
    factor_k = -e_k / ((a_k + e_k) a_k)   (or -1/a_k if e_k is infinite).
    Returns (T, details) with details = {condV, conditioningEffect, eig}.
    """
    freqs = np.asarray(freqs, dtype=float)
    n = Jd.shape[0]
    lam, V = np.linalg.eig(Jd)                                # spm_dcm_mtf.m:91
    W = np.linalg.solve(V, Bd.astype(complex))                # :124 pinv(v)*dfdu
    CV = C @ V                                                # :123
    e = conditioning(lam, freqs)
    T_plain = transfer_state_space(Jd, Bd, C, freqs)
    T = T_plain.copy()
    for f, hz in enumerate(freqs):
        s = 2j * np.pi * hz
        a = s - lam
        with np.errstate(over="ignore", invalid="ignore"):
            factor = np.where(np.isinf(e), -1.0 / a, -e / ((a + e) * a))
        T[f] += (CV * factor[None, :]) @ W
    eff = rel(T, T_plain)
    return T, {"condV": float(np.linalg.cond(V)), "conditioningEffect": eff, "eig": lam, "n": n}


def transfer_spm_eig_raw(C: np.ndarray, Jd: np.ndarray, Bd: np.ndarray, freqs) -> np.ndarray:
    """SPM's literal route C V diag(1/(s - s_k)) pinv(V) Bd (spm_dcm_mtf.m:91-132)."""
    freqs = np.asarray(freqs, dtype=float)
    lam, V = np.linalg.eig(Jd)
    sk = lam - conditioning(lam, freqs)
    left = C @ V
    right = np.linalg.pinv(V) @ Bd
    w = 2j * np.pi * freqs
    return np.einsum("ik,fk,kj->fij", left, 1.0 / (w[:, None] - sk[None, :]), right)


# ----------------------------------------------------------------------------- state spaces

def lag_state_space(table: dict, rt: dict | None = None, lk: list | None = None):
    """Augmented state space of the lag model (plan 4.9): 8N states plus one lag state per non-self link."""
    rt = rt or rates(table)
    lk = lk if lk is not None else links(table, rt)
    n, tau = rt["n"], rt["tau"]
    J0, B, C = base_linearisation(table, rt, lk)
    delayed = [l for l in lk if l["kind"] != "self"]
    ns = 8 * n
    N = ns + len(delayed)
    A = np.zeros((N, N))
    A[:ns, :ns] = J0
    for q, l in enumerate(delayed):
        rt_, kt = divmod(l["target"], 4)
        rs_, ks = divmod(l["source"], 4)
        row, col = i_index(n, rt_, kt), v_index(n, rs_, ks)
        g = l["rate"] / tau[kt]
        A[row, col] -= g
        A[row, ns + q] += g
        A[ns + q, col] = 1.0 / l["delay"]
        A[ns + q, ns + q] = -1.0 / l["delay"]
    Bp = np.zeros((N, B.shape[1]))
    Bp[:ns] = B
    Cp = np.zeros((C.shape[0], N))
    Cp[:, :ns] = C
    return A, Bp, Cp


def max_real_eig(A: np.ndarray) -> float:
    return float(np.max(np.linalg.eigvals(A).real))


# ----------------------------------------------------------------------------- spectra

def spectra(table: dict, freqs):
    """Gu [F, N], Gn [F], Gs [F, M] (plan 4.10).

    spm_csd_mtf_gu.m:46  Gu = exp(a(1,i)) f^(-exp(a(2,i)))
    spm_csd_mtf_gu.m:72  Gn = exp(b(1) - 2) f^(-exp(b(2)))
    spm_csd_mtf_gu.m:77  Gs(:,i) = exp(c(1,i) - 2) f^(-exp(c(2,1)))   (exponent of channel 1 for all)
    """
    f = np.asarray(freqs, dtype=float)
    a = np.array(table["a"], dtype=float)
    b = np.array(table["b"], dtype=float)
    c = np.array(table["c"], dtype=float)
    Gu = np.stack([np.exp(a[r, 0]) * f ** (-np.exp(a[r, 1])) for r in range(a.shape[0])], axis=1)
    Gn = np.exp(b[0] - 2.0) * f ** (-np.exp(b[1]))
    Gs = np.stack([np.exp(c[m, 0] - 2.0) * f ** (-np.exp(c[0, 1])) for m in range(c.shape[0])], axis=1)
    return Gu, Gn, Gs


def csd(T: np.ndarray, Gu: np.ndarray, Gn: np.ndarray, Gs: np.ndarray, noise: bool = True) -> np.ndarray:
    """S = T diag(Gu) T^H + Gn ones + diag(Gs) (spm_csd_mtf.m:107, :129, :137)."""
    S = np.einsum("fir,fr,fjr->fij", T, Gu, T.conj())
    if noise:
        M = T.shape[1]
        S = S + Gn[:, None, None] + Gs[:, :, None] * np.eye(M)[None]
    return S


# ----------------------------------------------------------------------------- per-table bundle

def spm_operator(table: dict, order: int = RM_ORDER, rt=None, lk=None):
    rt = rt or rates(table)
    lk = lk if lk is not None else links(table, rt)
    J0, B, C = base_linearisation(table, rt, lk)
    D = spm_delay_matrix(table, J0)
    Jd, Bd, info = spm_delay(J0, B, D, order)
    return Jd, Bd, C, info


def transfer(table: dict, freqs, model: str):
    """Transfer of one model: none | lag | pure | allDelayed | spm | spm1."""
    rt = rates(table)
    lk = links(table, rt)
    if model in ("none", "lag", "pure", "allDelayed"):
        return transfer_population(table, freqs, model, rt, lk)
    Jd, Bd, C, info = spm_operator(table, 0 if model == "spm1" else RM_ORDER, rt, lk)
    return transfer_spm_split(C, Jd, Bd, freqs)[0]


def delay_gaps(table: dict, freqs) -> dict:
    """Plan 4.14: relative Frobenius gaps of the transfer over `freqs`."""
    T = {m: transfer(table, freqs, m) for m in ("none", "lag", "pure", "allDelayed", "spm", "spm1")}
    return {
        "noneVsSpm": rel(T["none"], T["spm"]),
        "spmFirstOrderVsSpm": rel(T["spm1"], T["spm"]),
        "allDelayedVsSpm": rel(T["allDelayed"], T["spm"]),
        "lagVsSpm": rel(T["lag"], T["spm"]),
        "pureVsSpm": rel(T["pure"], T["spm"]),
        "lagVsPure": rel(T["lag"], T["pure"]),
        "lagVsNone": rel(T["lag"], T["none"]),
    }


def noise_share(table: dict, freqs, model: str | None = None) -> float:
    """|S - T diag(Gu) T^H|_F / |S|_F for the table's own delay model (plan 4.14)."""
    T = transfer(table, freqs, model or table["delayModel"])
    Gu, Gn, Gs = spectra(table, freqs)
    S = csd(T, Gu, Gn, Gs)
    return float(np.linalg.norm((S - csd(T, Gu, Gn, Gs, noise=False)).ravel()) / np.linalg.norm(S.ravel()))
