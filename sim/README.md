# Stick-machine simulation prototype

A 3D simulation of a machine made of masses, bending sticks, dampers and powered one-way links that plays a DCM table: gains in, cross-spectra out, checked against a digital reference, with a fit-back loop that recovers the gains.

Read first:
- [docs/OWNER_BRIEF.md](docs/OWNER_BRIEF.md): what was asked for, verbatim.
- [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md): what was measured, what passed, what is not verified.
- [docs/GRAND_PLAN.md](docs/GRAND_PLAN.md): concept, contracts and acceptance criteria.

## Run the viewer

Needs Node 22 or later.

```sh
cd sim
npm install
npm run dev          # then open the address it prints
```

A static build: `npm run build`, then `npm run preview`.

## Run the checks

```sh
npm run check                    # typecheck, lint, fast tests
SIM_SLOW=1 npm run check         # the same with the slow tests
npm run lab -- all               # the 15 scenarios; report in lab-reports/all.md
npx playwright test              # browser tests of the viewer (first time: npx playwright install chromium)
cd oracle && PYTHONDONTWRITEBYTECODE=1 uv run python -m dcm_oracle.selfcheck   # the independent numpy oracle
```

## Where things are

| Path | Holds |
|---|---|
| `src/contracts/` | The frozen types every category speaks |
| `src/foundation/` | Linear algebra, FFT, random numbers, optimiser |
| `src/target/` | The DCM table and the digital reference; SPM `.mat` loader |
| `src/machine/` | Frame solver, table-to-machine mapping, limits, build sheet |
| `src/experiment/` | Virtual rig, spectrum estimators, fit-back, scenarios |
| `src/viewer/` | The interactive 3D viewer |
| `oracle/` | The physics spike and the numpy oracle |
| `tests/acceptance/` | Acceptance tests, written before the code and locked |

To check the reference against SPM25 itself, put a `DCM_*.mat` file saved by `spm_dcm_csd` into `fixtures/target/spm/`. Until then that equality is unverified.
