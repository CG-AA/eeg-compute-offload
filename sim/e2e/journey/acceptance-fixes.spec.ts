// Regression checks in the browser for the findings of the end-to-end acceptance (docs/ACCEPTANCE.md, section 4.3),
// on the real backend (`/`):
// 1. an unbuildable design (stick thickness 1.2 mm) is shown as "cannot be built" in the status, the 3D view,
//    the spectra and the physical overview, with no machine curve and no "meets limit" badge;
// 2. the build-sheet CSV names the unit in its columns;
// 3. Fit back on the rig measurement does not end with knobs at their bounds reported as converged.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const APP = '[data-testid="app"]';
interface Debug {
  setControl(id: string, shown: number | string | boolean): void;
  results(key: string): unknown;
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/?reset");
  await page.waitForSelector(`${APP}[data-ready="true"][data-busy="false"]`, { timeout: 90_000 });
  return errors;
}
const idle = (page: Page) => page.waitForSelector(`${APP}[data-busy="false"]`, { timeout: 120_000 });
const attr = (page: Page, testid: string, name: string) => page.getByTestId(testid).getAttribute(name);
const setControl = (page: Page, id: string, v: number) => page.evaluate(([i, x]) => (window as unknown as { __viewer: Debug }).__viewer.setControl(i as string, x as number), [id, v] as const);

test("an unbuildable design is shown as such, and recovers when the design is buildable again", async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  expect(await attr(page, "app", "data-buildable")).toBe("true");
  expect(await attr(page, "status", "data-state")).toBe("ready");
  await expect(page.getByTestId("scene-blocked")).toBeHidden();
  expect((await attr(page, "plot-spectra-mag", "data-series")) ?? "").toContain("machine");

  await setControl(page, "stick-diameter", 1.2);
  await idle(page);
  await expect.poll(() => attr(page, "app", "data-buildable"), { timeout: 60_000 }).toBe("false");
  await idle(page);
  expect(await attr(page, "status", "data-state")).toBe("blocked");
  await expect(page.getByTestId("status")).toContainText("This design cannot be built");
  expect((await attr(page, "app", "data-build-block")) ?? "").toMatch(/negative|suspension/i);
  await expect(page.getByTestId("scene-blocked")).toBeVisible();
  await expect(page.getByTestId("kpi-error")).toContainText("cannot be built");
  await expect(page.getByTestId("scene-motion-note")).not.toContainText("exaggeration 0");
  await expect(page.getByTestId("spectra-blocked")).toBeVisible();
  expect((await attr(page, "plot-spectra-mag", "data-series")) ?? "").not.toContain("machine");
  await page.screenshot({ path: info.outputPath("unbuildable-1.2mm.png") });

  await page.getByTestId("tab-physical").click();
  await page.getByTestId("physical-tab-overview").click();
  await expect(page.getByTestId("physical-blocked")).toBeVisible();
  await expect(page.getByTestId("panel-physical").locator(".sm-pd-tiles")).not.toContainText("meets limit");
  await expect(page.getByTestId("panel-physical").locator(".sm-pd-tiles")).not.toContainText("∞");

  await setControl(page, "stick-diameter", 0.8);
  await idle(page);
  await expect.poll(() => attr(page, "app", "data-buildable"), { timeout: 60_000 }).toBe("true");
  await idle(page);
  expect(await attr(page, "status", "data-state")).toBe("ready");
  await expect(page.getByTestId("scene-blocked")).toBeHidden();
  await expect(page.getByTestId("physical-blocked")).toBeHidden();
  await page.getByTestId("tab-spectra").click();
  await expect.poll(async () => (await attr(page, "plot-spectra-mag", "data-series")) ?? "").toContain("machine");
  expect(errors).toEqual([]);
});

test("the build-sheet CSV carries the unit in each column name", async ({ page }, info) => {
  const errors = await open(page);
  await page.getByTestId("tab-build").click();
  await expect(page.getByTestId("btn-build-csv")).toBeEnabled({ timeout: 60_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("btn-build-csv").click()]);
  const file = info.outputPath("build-sheet.csv");
  await download.saveAs(file);
  const header = readFileSync(file, "utf8").split("\r\n")[0].split(",");
  expect(header.slice(0, 4)).toEqual(["part_id", "kind", "description", "quantity"]);
  for (const c of ["diameter_mm", "length_mm", "mass_g", "stiffness_N_per_m"]) expect(header).toContain(c);
  for (const c of ["diameter", "length", "mass", "stiffness", "bodyMass"]) expect(header).not.toContain(c);
  const shown = await page.getByTestId("build-table").locator("thead th").allTextContents();
  expect(shown).toContain("diameter_mm");
  await expect(page.getByTestId("build-caption")).toContainText("diameter_mm");
  expect(errors).toEqual([]);
});

test("Fit back on the rig measurement: no knob at a bound, not reported as converged when one is", async ({ page }) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  await page.getByTestId("tab-table").click();
  await page.getByTestId("preset-planted").click();
  await idle(page);
  await page.getByTestId("tab-tests").click();
  await page.getByTestId("fit-plant").selectOption("machine");
  await page.getByTestId("fit-data").selectOption("rig");
  await page.getByTestId("btn-fit-run").click();
  await expect.poll(() => attr(page, "fit-status", "data-status"), { timeout: 540_000, intervals: [1_000] }).toMatch(/^(done|error|cancelled)$/);
  expect(await attr(page, "fit-status", "data-status")).toBe("done");
  const fit = (await page.evaluate(() => (window as unknown as { __viewer: Debug }).__viewer.results("fit"))) as { atBound: string[]; noise: number | string; maxAbsError: number };
  expect(fit.atBound).toEqual([]);
  expect(typeof fit.noise === "number" && fit.noise > 0.05).toBe(true);
  expect(fit.maxAbsError).toBeLessThan(0.5);
  await expect(page.getByTestId("fit-warning")).toBeHidden();
  await expect(page.getByTestId("fit-converged")).not.toContainText("bound");
  expect(errors).toEqual([]);
});
