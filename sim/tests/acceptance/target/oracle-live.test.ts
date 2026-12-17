// Locked acceptance tests, unit "target": X-oracle-live (plan docs/plans/target.md section 6).
// Runs the numpy oracle's self-check only when ORACLE_LIVE=1 is set; otherwise it is skipped
// with a name that says so.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { ORACLE_DIR } from "./helpers";

const LIVE = process.env.ORACLE_LIVE === "1";

describe("X-oracle-live", () => {
  if (!LIVE) {
    it.skip("X-oracle-live SKIPPED: set ORACLE_LIVE=1 to run `uv run python -m dcm_oracle.selfcheck` in oracle/", () => {});
    return;
  }
  it("X-oracle-live: `uv run python -m dcm_oracle.selfcheck` in oracle/ exits with code 0", () => {
    const r = spawnSync("uv", ["run", "python", "-m", "dcm_oracle.selfcheck"], {
      cwd: ORACLE_DIR,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      encoding: "utf8",
      timeout: 590_000,
    });
    if (r.stdout) console.log(r.stdout);
    if (r.stderr) console.warn(r.stderr);
    expect(r.error, "uv could be started").toBeUndefined();
    expect(r.status, "selfcheck exit code").toBe(0);
  }, 600_000);
});
