# Oracle

`spike/` is the record of the physics spike (Step 0a). It is not edited.

`dcm_oracle/` is the independent numpy oracle of the target category (plan `docs/plans/target.md`, sections 4.17 and 4.18). It implements the linearised SPM canonical microcircuit in a formulation different from the TypeScript reference: the Jacobian is assembled from the link list, and the transfers of `none`, `lag`, `pure` and the diagnostic `allDelayed` use the second-order population form `Z(s) v = b u`. `spm` and the diagnostic first-order operator `spm1` are a port of `spm_dcm_delay.m` and `spm_dcm_mtf.m`. Every equation taken from SPM cites `file:line` at commit `8ea577ddb2e635f05a03521953cd34da3339da61` of `github.com/spm/spm`.

Rule: the oracle does not read `src/target/`, and the TypeScript authors do not read `dcm_oracle/`.

## Use

Needs [`uv`](https://docs.astral.sh/uv/). From this folder:

```sh
export PYTHONDONTWRITEBYTECODE=1     # oracle/spike/__pycache__ is tracked in git; never rewrite it
uv run python -m dcm_oracle.selfcheck
uv run python -m dcm_oracle.make_fixtures --out ../fixtures/target/golden
uv run --extra mat python -m dcm_oracle.make_mat_fixtures --out ../fixtures/target/mat
```

`selfcheck` exits 0 only if all of these hold, and prints the T2 numbers:

- `oracle/spike/spike.py` is reproduced on the default table: `jacobian` exactly, `transfer_true_delay` to 1e-12 (as `allDelayed`);
- the Jacobian from the link list equals a central difference of a direct transcription of `spm_fx_cmc.m` to 1e-6 (default, four random tables, a lateral case);
- the population form equals the first-order elementwise form `C (sI - J0 o H)^-1 B` to 1e-12 for `none`, `lag`, `pure`, `allDelayed`, and the augmented `lag` state space to 1e-12;
- the split SPM route equals SPM's literal eigen route to 1e-8 (default table; and `S = 1.6`, unstable under `spm`, on both conditioning branches);
- the spike numbers of criterion T2 and the contract-model gaps of addendum D1 are within their tolerances.

`make_fixtures` runs the self-check first and writes nothing if it fails.

## Modules

| File | Holds |
|---|---|
| `__init__.py` | `ORACLE_VERSION`, `SCHEMA_VERSION`, SPM commit, frequency grids |
| `tables.py` | presets, default table, knob order and ids, synthetic lead field, random tables |
| `cmc.py` | effective rates, populations, link list; a direct transcription of `spm_fx_cmc` for the self-check |
| `reference.py` | base Jacobian from links, delay matrices, port of `spm_dcm_delay`, population-form, elementwise, state-space, split and literal SPM transfers, augmented `lag` state space, spectra, CSD, gaps, noise share |
| `jsonio.py` | tensor encoding, canonical JSON, SHA-256 |
| `selfcheck.py` | the checks above |
| `make_fixtures.py` | the 35 golden cases and the manifest |
| `make_mat_fixtures.py` | synthetic DCM `.mat` files (scipy), hand-packed `narrowed.mat`, v7.3 header |
