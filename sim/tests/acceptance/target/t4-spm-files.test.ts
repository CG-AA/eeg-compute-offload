// Locked acceptance tests, unit "target": criterion T4 (equality with SPM25 output itself).
// Plan docs/plans/target.md section 6: T4-spm-files. Without real SPM25 DCM .mat files in
// fixtures/target/spm the test is skipped and says that the equality is UNVERIFIED.
// The 1e-6 threshold is provisional (plan risk R3): if a real file gives more, report the number.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { target } from "../../../src/target";
import { SPM_DIR, relErr } from "./helpers";

const SKIP_TEXT = "T4 SKIPPED: no SPM25 DCM .mat file in fixtures/target/spm; equality with SPM25 is UNVERIFIED";

const files = existsSync(SPM_DIR)
  ? readdirSync(SPM_DIR).filter((f) => f.toLowerCase().endsWith(".mat")).sort()
  : [];

describe("T4: equality with SPM25", () => {
  if (files.length === 0) {
    console.warn(SKIP_TEXT);
    it.skip(SKIP_TEXT, () => {});
    return;
  }
  for (const name of files) {
    it(`T4-spm-files ${name}: spmPredict equals the stored SPM prediction to 1e-6 (provisional)`, () => {
      const bytes = new Uint8Array(readFileSync(join(SPM_DIR, name)));
      const fit = target.loadSpmMat(bytes);
      expect(fit.fitted, `${name}: DCM.Hc{1} (fitted CSD) must be present`).toBeDefined();
      const pred = target.extras.spmPredict(fit);
      expect([...pred.data.shape]).toEqual([...fit.fitted!.data.shape]);
      const err = relErr(pred.data, fit.fitted!.data);
      console.log(`T4-spm-files ${name}: relErr(spmPredict, DCM.Hc) = ${err}`);
      expect(err, `${name} relErr`).toBeLessThanOrEqual(1e-6);
    });
  }
});
