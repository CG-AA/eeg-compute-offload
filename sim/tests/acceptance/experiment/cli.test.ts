// CLI-run, CLI-list (experiment plan section 6): the command-line runner `src/experiment/cli.ts`.
import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DISCLAIMER_TEXT, SCENARIO_IDS } from "./helpers";

/** The `sim/` directory. */
const SIM = fileURLToPath(new URL("../../../", import.meta.url));

describe("experiment cli", () => {
  it(
    "CLI-run: `cli.ts spm-gap --out DIR` exits 0 and writes a JSON and a Markdown report",
    () => {
      const tmp = mkdtempSync(join(tmpdir(), "exp-cli-"));
      try {
        // execFileSync throws on a non-zero exit code.
        execFileSync("npx", ["tsx", "src/experiment/cli.ts", "spm-gap", "--out", tmp], { cwd: SIM, stdio: "pipe" });
        const jsonPath = join(tmp, "spm-gap.json");
        const mdPath = join(tmp, "spm-gap.md");
        expect(existsSync(jsonPath)).toBe(true);
        expect(existsSync(mdPath)).toBe(true);
        const doc = JSON.parse(readFileSync(jsonPath, "utf8")) as { schema: number; disclaimer: string; reports: { scenario: string; title: string }[] };
        expect(doc.schema).toBe(1);
        expect(doc.reports[0].scenario).toBe("spm-gap");
        expect(doc.disclaimer).toBe(DISCLAIMER_TEXT);
        const md = readFileSync(mdPath, "utf8");
        expect(md).toContain(doc.reports[0].title);
        expect(md).toContain(DISCLAIMER_TEXT);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it(
    "CLI-list: `--list` prints the 15 ids and exits 0; an unknown id exits 2",
    () => {
      const list = spawnSync("npx", ["tsx", "src/experiment/cli.ts", "--list"], { cwd: SIM, encoding: "utf8" });
      expect(list.status, list.stderr).toBe(0);
      for (const id of SCENARIO_IDS) expect(list.stdout, `--list prints '${id}'`).toContain(id);
      const bad = spawnSync("npx", ["tsx", "src/experiment/cli.ts", "nope"], { cwd: SIM, encoding: "utf8" });
      expect(bad.status).toBe(2);
    },
    120_000,
  );
});
