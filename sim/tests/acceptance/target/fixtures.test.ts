// Locked acceptance tests, unit "target": golden fixture integrity (plan section 6: T1-count, X-fixtures).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GOLDEN, loadCase, manifest } from "./helpers";

describe("target fixtures", () => {
  it("T1-count: at least 20 random cases; cases cover 2..8 regions and all four presets", () => {
    const m = manifest();
    const random = m.cases.filter((c) => c.random === true);
    expect(random.length).toBeGreaterThanOrEqual(20);
    const regions = new Set(m.cases.map((c) => c.regions));
    for (let n = 2; n <= 8; n++) expect(regions.has(n), `a case with ${n} regions`).toBe(true);
    const presets = new Set(m.cases.map((c) => c.preset));
    for (const p of ["H1", "chain", "hub", "full"]) expect(presets.has(p as "H1"), `a case with preset ${p}`).toBe(true);
  });

  it("X-fixtures: schemaVersion 1; every listed file exists with matching SHA-256; spmSource.commit is 40 hex digits", () => {
    const m = manifest();
    expect(m.schemaVersion).toBe(1);
    expect(m.spmSource.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(m.cases.length).toBeGreaterThan(0);
    for (const entry of m.cases) {
      const path = join(GOLDEN, entry.file);
      expect(existsSync(path), `${entry.file} exists`).toBe(true);
      const sha = createHash("sha256").update(readFileSync(path)).digest("hex");
      expect(sha, `${entry.file} sha256`).toBe(entry.sha256);
      const c = loadCase(entry);
      expect(c.schemaVersion, `${entry.file} schemaVersion`).toBe(1);
      expect(c.id).toBe(entry.id);
    }
  });
});
