# Target fixtures

Written by the numpy oracle in `sim/oracle/` (package `dcm_oracle`). **Never edit these files by hand**; regenerate them.

## Regenerate

From `sim/oracle` (needs `uv`; Python packages come from `pyproject.toml` and `uv.lock`):

```sh
export PYTHONDONTWRITEBYTECODE=1
uv run python -m dcm_oracle.selfcheck                                         # must exit 0
uv run python -m dcm_oracle.make_fixtures --out ../fixtures/target/golden    # runs the selfcheck first
uv run --extra mat python -m dcm_oracle.make_mat_fixtures --out ../fixtures/target/mat
```

Both writers are deterministic: a second run gives the same bytes (only `generated` in `golden/manifest.json` carries the date). The last digits of results may move with the numpy build, far below the 1e-8 of criterion T1.

## Contents

| Path | What |
|---|---|
| `golden/manifest.json` | schema and oracle versions, SPM commit, the case list with SHA-256 of each file, the spike reproduction (criterion T2), the contract-model delay gaps, default-table eigenvalues and noise share, random-table resampling, Robbins-Monro break margins |
| `golden/case-NNN-*.json` | 35 cases (plan `docs/plans/target.md` 4.18): 11 fixed tables (000 default, 001 8-mode lead field, 002 planted +0.338, 003-007 preset defaults, 008-010 `S = 1.6 / 1.8`, unstable under `spm`) and 24 random tables |
| `mat/synthetic_dcm_v6.mat`, `_v7.mat` | a `DCM` struct as `spm_dcm_csd` leaves it, uncompressed and compressed; `T`, `G`, `D`, `a`, `d` stored sparse; `xY.y` and `Hc` are random and not Hermitian |
| `mat/synthetic_dcm.expected.json` | the expected loader output by plan 4.16, computed in Python from the same arrays |
| `mat/narrowed.mat`, `narrowed.expected.json` | hand-packed MAT v5: doubles stored as `miUINT8`, `miINT16` in a small data element, complex with `miINT8` real and `miDOUBLE` imaginary part, char as `miUINT16`, logical (`uint8` class with the logical flag) |
| `mat/v73_header.bin` | 528 bytes: a MAT v7.3 header and the HDF5 signature at byte 512 |
| `spm/` | drop real SPM25 `DCM_*.mat` files here (git-ignored); criterion T4 runs on them |

## Case file layout (schema 1)

Tensors are `{"shape": [...], "re": [...], "im": [...]}`, row-major, `im` absent for real tensors.

- `table`: a `DcmTable`; `delayModel` is a placeholder (`"lag"`), the tests set it per model.
- `knobIds`, `knobValues`: in-mask entries of `A` in knob order (class, source, target).
- `populations`, `links`: the `RequiredDynamics` lists; `links[].rate0` excludes `exp(A)`.
- `base`: `J`, `B`, `C` of the no-delay linearisation in SPM state order (index `r + N j`).
- `spectra`: `Gu [F, N]`, `Gn [F]`, `Gs [F, M]`.
- `models.none | lag | pure | spm`: `transfer [F, M, N]`, `csd [F, M, M]`; `maxRealEig` for `none`, `lag` (augmented state space) and `spm`; `lag.stateSpace` when it has at most 110 states; `spm.delayedJ`, `spm.delayedB`, `spm.rm` (Robbins-Monro counts), `spm.condV`, `spm.conditioningEffect`.

Bump `oracleVersion` in `dcm_oracle/__init__.py` on any change of the maths and `schemaVersion` on any change of this layout.
