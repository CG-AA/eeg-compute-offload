"""Write the .mat fixtures of the target category (plan 4.18).

    uv run --extra mat python -m dcm_oracle.make_mat_fixtures --out ../fixtures/target/mat

Files:
  synthetic_dcm_v6.mat         a DCM struct as spm_dcm_csd leaves it; scipy.io.savemat, uncompressed
  synthetic_dcm_v7.mat         the same content, compressed (miCOMPRESSED)
  synthetic_dcm.expected.json  table, extras, observed, fitted, freeEnergy by plan 4.16, from the same arrays
  narrowed.mat                 hand-packed with struct.pack (no scipy): narrowed storage types, small element,
                               complex with mixed storage, char as uint16, logical
  narrowed.expected.json       dims, class, logical flag and values of each variable
  v73_header.bin               528 bytes: a MAT v7.3 text header and the HDF5 signature at byte 512

The DCM layout follows spm_dcm_csd.m:63-65, :127-140, :148, :161-169, :234-241 and the priors of
spm_cmc_priors.m, spm_ssr_priors.m:42-59, spm_L_priors.m.
"""
from __future__ import annotations

import argparse
import struct
import sys
from pathlib import Path

import numpy as np

from .jsonio import dumps, tensor

SEED = 20261219
N_REGIONS = 3
N_CHANNELS = 5
N_MODES = 4
MODES_PER_SOURCE = 2
HZ = np.arange(4, 46, dtype=float)


# ----------------------------------------------------------------------------- synthetic DCM

def cell(items, shape) -> np.ndarray:
    out = np.empty(shape, dtype=object)
    for k, x in enumerate(items):
        out.flat[k] = x
    return out


def synthetic_arrays() -> dict:
    """All arrays of the synthetic DCM, drawn from one seeded generator."""
    rng = np.random.default_rng(SEED)
    n = N_REGIONS
    fwd = np.zeros((n, n))                     # chain mask: 1 -> 2, 2 -> 3 (DCM.A{1}, target x source)
    fwd[1, 0] = 1.0
    fwd[2, 1] = 1.0
    bwd = fwd.T.copy()                         # DCM.A{2}
    masks = [fwd, fwd, bwd, bwd]
    A = []
    for c in range(4):                         # in-mask values non-zero, -32 outside (spm_cmc_priors.m:80)
        x = np.full((n, n), -32.0)
        on = masks[c] != 0
        x[on] = rng.normal(0.0, 0.3, size=int(on.sum()))
        A.append(x)
    G = rng.normal(0.0, 0.2, size=(n, 4))
    G[0, 1] = 0.0                              # exact zeros, so the sparse storage really is sparse
    G[2, 3] = 0.0
    T = rng.normal(0.0, 0.1, size=(1, 4))
    S = float(rng.normal(0.0, 0.1))
    D = rng.normal(0.0, 0.1, size=(n, n))
    D[1, 0] = 0.0
    a = rng.normal(0.0, 0.2, size=(2, n))
    b = rng.normal(0.0, 0.2, size=(2, 1))
    c = rng.normal(0.0, 0.2, size=(2, 1))
    d = rng.normal(0.0, 0.2, size=(4, n))
    f = rng.normal(0.0, 0.2, size=(2, 1))
    jw = rng.normal(0.0, 0.2, size=2)
    J = np.array([[jw[0], 0.0, 1.0, 0.0, 0.0, 0.0, jw[1], 0.0]])
    L = rng.normal(0.0, 1.0, size=(MODES_PER_SOURCE, n))
    Gd = [rng.normal(0.0, 1.0, size=(N_CHANNELS, MODES_PER_SOURCE)) for _ in range(n)]
    U = rng.normal(0.0, 1.0, size=(N_CHANNELS, N_MODES)) / np.sqrt(N_CHANNELS)
    nf = len(HZ)
    y = rng.normal(size=(nf, N_MODES, N_MODES)) + 1j * rng.normal(size=(nf, N_MODES, N_MODES))
    Hc = rng.normal(size=(nf, N_MODES, N_MODES)) + 1j * rng.normal(size=(nf, N_MODES, N_MODES))
    return {"fwd": fwd, "bwd": bwd, "A": A, "G": G, "T": T, "S": S, "D": D, "a": a, "b": b, "c": c, "d": d, "f": f,
            "J": J, "L": L, "Gd": Gd, "U": U, "y": y, "Hc": Hc, "F": -1234.5, "names": ["a", "b", "c"]}


def dcm_struct(x: dict) -> dict:
    """The DCM struct for scipy.io.savemat (dicts become structs, object arrays cells)."""
    from scipy import sparse

    n = N_REGIONS

    def sp(m):
        return sparse.csc_matrix(np.atleast_2d(m))

    Ep = {
        "A": cell(x["A"], (1, 4)),
        "G": sp(x["G"]),
        "T": sp(x["T"]),
        "S": x["S"],
        "D": sp(x["D"]),
        "a": sp(x["a"]),
        "b": x["b"],
        "c": x["c"],
        "d": sp(x["d"]),
        "f": x["f"],
        "J": x["J"],
        "L": x["L"],
    }
    prior_A = [np.where(m != 0, 0.0, -32.0) for m in (x["fwd"], x["fwd"], x["bwd"], x["bwd"])]
    pE = {                                     # prior means: different from Ep, so a loader reading pE shows
        "A": cell(prior_A, (1, 4)),
        "G": sp(np.zeros((n, 4))),
        "T": sp(np.zeros((1, 4))),
        "S": 0.0,
        "D": sp(np.zeros((n, n))),
        "a": sp(np.zeros((2, n))),
        "b": np.zeros((2, 1)),
        "c": np.zeros((2, 1)),
        "d": sp(np.zeros((4, n))),
        "f": np.zeros((2, 1)),
        "J": np.array([[0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0]]),
        "L": np.ones((MODES_PER_SOURCE, n)),
    }
    return {
        "name": "synthetic_dcm",
        "options": {"model": "CMC", "spatial": "IMG", "analysis": "CSD", "Nmodes": float(N_MODES)},
        "Sname": cell(x["names"], (n, 1)),
        "A": cell([x["fwd"], x["bwd"], np.zeros((n, n))], (1, 3)),
        "xU": {"X": np.zeros((1, 0))},
        "M": {
            "IS": "spm_csd_mtf",
            "g": "spm_gx_erp",
            "f": "spm_fx_cmc",
            "pE": pE,
            "dipfit": {"model": "CMC", "type": "IMG", "G": cell(x["Gd"], (1, n)), "Ns": float(n), "Nc": float(N_CHANNELS)},
            "U": x["U"],
            "l": float(N_MODES),
            "Hz": HZ[None, :],
        },
        "xY": {"Hz": HZ[None, :], "y": cell([x["y"]], (1, 1)), "dt": 1.0 / 90.0},
        "Ep": Ep,
        "Hc": cell([x["Hc"]], (1, 1)),
        "F": x["F"],
    }


def expected_fit(x: dict) -> dict:
    """Expected loader output by plan 4.16, computed from the arrays (not from the file)."""
    n = N_REGIONS
    fwd = (x["fwd"] != 0) & ~np.eye(n, dtype=bool)
    bwd = (x["bwd"] != 0) & ~np.eye(n, dtype=bool)
    masks = [fwd, fwd, bwd, bwd]
    A = [np.where(masks[c], x["A"][c], -32.0).tolist() for c in range(4)]
    # IMG lead field, spm_erp_L.m:95: column r = dipfit.G{r} * P.L(:, r); then spm_gx_erp.m:23: L = U' * L
    Lc = np.stack([x["Gd"][r] @ x["L"][:, r] for r in range(n)], axis=1)
    L = x["U"].T @ Lc
    M = L.shape[0]
    c = x["c"]
    cs = [[float(c[0, m] if m < c.shape[1] else c[0, 0]), float(c[1, 0])] for m in range(M)]
    table = {
        "regions": list(x["names"]),
        "mask": {"forward": fwd.tolist(), "backward": bwd.tolist()},
        "A": A,
        "G": x["G"].tolist(),
        "T": x["T"][0].tolist(),
        "S": float(x["S"]),
        "D": x["D"].tolist(),
        "a": [[float(x["a"][0, r]), float(x["a"][1, r])] for r in range(n)],
        "b": [float(x["b"][0, 0]), float(x["b"][1, 0])],
        "c": cs,
        "J": [x["J"][0].tolist() for _ in range(n)],
        "L": L.tolist(),
        "delayModel": "spm",
    }
    return {
        "table": table,
        "extras": {"d": x["d"].tolist(), "f": [float(x["f"][0, 0]), float(x["f"][1, 0])], "gridHz": HZ.tolist(),
                   "source": "Ep", "spatial": "IMG"},
        "observed": {"freqs": HZ.tolist(), "data": tensor(x["y"])},
        "fitted": {"freqs": HZ.tolist(), "data": tensor(x["Hc"])},
        "freeEnergy": float(x["F"]),
    }


# ----------------------------------------------------------------------------- hand-packed MAT v5

MI_INT8, MI_UINT8, MI_INT16, MI_UINT16, MI_INT32, MI_UINT32, MI_DOUBLE, MI_MATRIX = 1, 2, 3, 4, 5, 6, 9, 14
MX_CHAR, MX_DOUBLE, MX_UINT8 = 4, 6, 9
FLAG_COMPLEX, FLAG_LOGICAL = 0x0800, 0x0200
FORMATS = {MI_INT8: "b", MI_UINT8: "B", MI_INT16: "h", MI_UINT16: "H", MI_INT32: "i", MI_UINT32: "I", MI_DOUBLE: "d"}


def header(text: str, version: int = 0x0100) -> bytes:
    t = text.encode("ascii")
    assert len(t) <= 116
    # bytes 0..115 text, 116..123 subsystem offset, 124..125 version, 126..127 "IM" (little-endian)
    return t.ljust(116, b" ") + b"\x00" * 8 + struct.pack("<H", version) + b"IM"


def element(mi_type: int, values, small: bool = False) -> bytes:
    data = struct.pack("<" + FORMATS[mi_type] * len(values), *values)
    if small:                                  # small data element: bytes in the upper 16 bits, 4 data bytes
        assert len(data) <= 4
        return struct.pack("<I", (len(data) << 16) | mi_type) + data.ljust(4, b"\x00")
    pad = (-len(data)) % 8
    return struct.pack("<II", mi_type, len(data)) + data + b"\x00" * pad


def matrix(name: str, mx_class: int, dims, parts, flags: int = 0) -> bytes:
    body = element(MI_UINT32, [mx_class | flags, 0])
    body += element(MI_INT32, list(dims))
    nm = list(name.encode("ascii"))
    body += element(MI_INT8, nm, small=len(nm) <= 4)
    for p in parts:
        body += p
    return struct.pack("<II", MI_MATRIX, len(body)) + body


def narrowed() -> tuple[bytes, dict]:
    out = header("MATLAB 5.0 MAT-file, Platform: GLNXA64, Created by: dcm_oracle (hand-packed narrowed types)")
    # x: double 2 x 3 [[1,2,3],[4,5,6]] stored as miUINT8, column-major 1 4 2 5 3 6
    out += matrix("x", MX_DOUBLE, [2, 3], [element(MI_UINT8, [1, 4, 2, 5, 3, 6])])
    # y: double 1 x 2 [-300, 7] stored as miINT16 in a small data element (two int16 = 4 bytes)
    out += matrix("y", MX_DOUBLE, [1, 2], [element(MI_INT16, [-300, 7], small=True)])
    # z: complex double 1 x 2: real part miINT8 [1, -2], imaginary part miDOUBLE [0.5, 0.25]
    out += matrix("z", MX_DOUBLE, [1, 2], [element(MI_INT8, [1, -2]), element(MI_DOUBLE, [0.5, 0.25])], FLAG_COMPLEX)
    # s: char 'CMC' stored as miUINT16
    out += matrix("s", MX_CHAR, [1, 3], [element(MI_UINT16, [ord(ch) for ch in "CMC"])])
    # t: logical 1 x 3 [1, 0, 1]: class uint8 with the logical flag, stored as miUINT8
    out += matrix("t", MX_UINT8, [1, 3], [element(MI_UINT8, [1, 0, 1])], FLAG_LOGICAL)
    expected = {
        "x": {"dims": [2, 3], "class": "double", "logical": False, "values": [[1, 2, 3], [4, 5, 6]]},
        "y": {"dims": [1, 2], "class": "double", "logical": False, "values": [-300, 7]},
        "z": {"dims": [1, 2], "class": "double", "logical": False, "values": [1, -2], "imag": [0.5, 0.25]},
        "s": {"dims": [1, 3], "class": "char", "rows": ["CMC"]},
        "t": {"dims": [1, 3], "class": "uint8", "logical": True, "values": [1, 0, 1]},
    }
    return out, expected


def v73_header() -> bytes:
    h = header("MATLAB 7.3 MAT-file, Platform: GLNXA64, Created on: Thu Dec 17 00:00:00 2026 HDF5 schema 1.00 .", 0x0200)
    body = h.ljust(512, b"\x00") + b"\x89HDF\r\n\x1a\n" + b"\x00" * 8
    assert len(body) == 528
    return body


# ----------------------------------------------------------------------------- main

def build(out_dir: Path) -> None:
    from scipy.io import loadmat, savemat, whosmat

    out_dir.mkdir(parents=True, exist_ok=True)
    x = synthetic_arrays()
    dcm = dcm_struct(x)
    for name, compress in (("synthetic_dcm_v6.mat", False), ("synthetic_dcm_v7.mat", True)):
        path = out_dir / name
        savemat(path, {"DCM": dcm}, format="5", do_compression=compress, oned_as="row")
        # savemat stamps the time into the free-text header; replace it so the files are reproducible.
        raw = bytearray(path.read_bytes())
        assert raw[:19] == b"MATLAB 5.0 MAT-file"
        raw[:116] = b"MATLAB 5.0 MAT-file, Platform: posix, Created by: dcm_oracle make_mat_fixtures (scipy.io.savemat)".ljust(116, b" ")
        path.write_bytes(bytes(raw))
        # Read back with scipy as a sanity check of what was written.
        back = loadmat(path, squeeze_me=False)["DCM"][0, 0]
        y = back["xY"][0, 0]["y"][0, 0]
        assert y.shape == (len(HZ), N_MODES, N_MODES) and np.array_equal(y, x["y"]), name
        assert np.array_equal(back["Ep"][0, 0]["G"].toarray(), x["G"]), name
    (out_dir / "synthetic_dcm.expected.json").write_text(dumps(expected_fit(x)), encoding="utf-8")

    data, expected = narrowed()
    (out_dir / "narrowed.mat").write_bytes(data)
    (out_dir / "narrowed.expected.json").write_text(dumps(expected), encoding="utf-8")
    # Independent read-back with scipy: values converted to the stored class, and the class names.
    back = loadmat(out_dir / "narrowed.mat", mat_dtype=True, variable_names=["x", "y", "s", "t"])
    assert back["x"].dtype == np.float64 and np.array_equal(back["x"], np.array([[1.0, 2.0, 3.0], [4.0, 5.0, 6.0]]))
    assert back["y"].dtype == np.float64 and np.array_equal(back["y"], np.array([[-300.0, 7.0]]))
    # (scipy's mat_dtype=True casts a narrowed complex array to real, so z is read without it)
    assert np.array_equal(loadmat(out_dir / "narrowed.mat")["z"], np.array([[1 + 0.5j, -2 + 0.25j]]))
    assert str(back["s"][0]) == "CMC"
    assert back["t"].tolist() == [[1, 0, 1]]
    classes = {name: cls for name, _, cls in whosmat(out_dir / "narrowed.mat")}
    assert classes == {"x": "double", "y": "double", "z": "double", "s": "char", "t": "logical"}, classes

    (out_dir / "v73_header.bin").write_bytes(v73_header())


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", required=True, type=Path, help="output folder, normally ../fixtures/target/mat")
    args = p.parse_args(argv)
    build(args.out)
    print(f"wrote synthetic_dcm_v6.mat, synthetic_dcm_v7.mat, narrowed.mat, v73_header.bin and expectations to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
