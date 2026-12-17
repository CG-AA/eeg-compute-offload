"""Independent numpy oracle for the target category (plan docs/plans/target.md, section 4.17).

It implements the linearised SPM canonical microcircuit (CMC) from a link list, in the
second-order population form, with the four delay models of the contract and the two
diagnostic variants of the spike, and writes golden fixtures for the TypeScript reference.

Run from sim/oracle:
    uv run python -m dcm_oracle.selfcheck
    uv run python -m dcm_oracle.make_fixtures --out ../fixtures/target/golden
    uv run --extra mat python -m dcm_oracle.make_mat_fixtures --out ../fixtures/target/mat

Every equation taken from SPM cites `file:line` at the pinned commit below.
"""

ORACLE_VERSION = "1.0.0"
SCHEMA_VERSION = 1

SPM_REPO = "https://github.com/spm/spm"
SPM_COMMIT = "8ea577ddb2e635f05a03521953cd34da3339da61"

# The paper's grid: 42 integer bins 4..45 Hz.
PAPER_FREQS = [float(f) for f in range(4, 46)]
# Coarse grid for the non-default cases (plan 4.18).
GRID9 = [4.0, 7.5, 10.0, 13.0, 18.0, 22.0, 30.0, 38.5, 45.0]
