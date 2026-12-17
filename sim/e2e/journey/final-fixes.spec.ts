// Regression checks in the browser for the viewer faults of the final review (docs/FINAL_REVIEW.md, section 4), on
// the real backend (`/`). Theme of all: the viewer must not show something as healthy, ready or current when it is not.
// 1. reduced variant: the header and the spectra panel say it does not carry the links between regions, with the
//    between-region error taken live from the machine's own check; no "all met", no plain "ready";
// 2. a rig measurement of an earlier design is marked stale (label, grey dashed series, status line);
// 3. a design with failed limit checks says "Limits failed: N of M checks", not "ready";
// 4. a gain typed above the bound is limited with a visible message;
// 5. the modes text does not claim one mode per population;
// 6. the physical overview states what the simulation does not model.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const APP = '[data-testid="app"]';
interface Check {
  id: string;
  ok: boolean;
  value: number;
}
interface Machine {
  params: { variant: string; stick: { diameter: number } };
  checks: Check[];
  populations: unknown[];
}
interface Debug {
  setControl(id: string, shown: number | string | boolean): void;
  results(key: string): unknown;
  getState(): { table: { A: number[][][] } };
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
const setControl = (page: Page, id: string, v: number | string) => page.evaluate(([i, x]) => (window as unknown as { __viewer: Debug }).__viewer.setControl(i as string, x as number), [id, v] as const);
const machine = (page: Page) => page.evaluate(() => (window as unknown as { __viewer: Debug }).__viewer.results("machine")) as Promise<Machine>;
const pct = (x: number) => `${(x * 100).toPrecision(3)} %`;

test("reduced variant: header and spectra panel say it carries no links between regions, with the machine's own figure", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  await expect(page.getByTestId("variant-note")).toBeHidden();
  await expect(page.getByTestId("kpi-limits")).toContainText("all met");
  expect(await attr(page, "status", "data-state")).toBe("ready");

  await setControl(page, "variant", "reduced");
  await idle(page);
  await expect.poll(async () => (await machine(page)).params.variant, { timeout: 120_000 }).toBe("reduced");
  await idle(page);
  const m = await machine(page);
  const between = m.checks.find((c) => c.id === "reduced-fit-error-offdiag");
  expect(between, "the machine's report-only check").toBeDefined();
  if (!between) return;
  const figure = pct(between.value);

  await expect(page.getByTestId("variant-note")).toBeVisible();
  await expect(page.getByTestId("variant-note")).toContainText("does not carry the links between regions");
  await expect(page.getByTestId("variant-note")).toContainText(figure);
  expect(Number(await attr(page, "variant-note", "data-between"))).toBe(between.value);
  await expect(page.getByTestId("kpi-limits")).not.toContainText("all met");
  expect(await attr(page, "kpi-limits", "data-state")).toBe("warn");
  await expect(page.getByTestId("kpi-error")).toContainText(`${figure} between regions`);
  expect(await attr(page, "status", "data-state")).toBe("warn");
  await expect(page.getByTestId("status")).toContainText("no links between regions");
  await expect(page.getByTestId("status")).toContainText(figure);
  await expect(page.getByTestId("spectra-reduced")).toBeVisible();
  await expect(page.getByTestId("spectra-reduced")).toContainText("does not carry the links between regions");
  await expect(page.getByTestId("spectra-reduced")).toContainText(figure);

  await setControl(page, "variant", "full");
  await idle(page);
  await expect.poll(async () => (await machine(page)).params.variant, { timeout: 120_000 }).toBe("full");
  await idle(page);
  await expect(page.getByTestId("variant-note")).toBeHidden();
  await expect(page.getByTestId("spectra-reduced")).toBeHidden();
  await expect(page.getByTestId("kpi-limits")).toContainText("all met");
  expect(await attr(page, "status", "data-state")).toBe("ready");
  expect(errors).toEqual([]);
});

test("a rig measurement of an earlier design is marked stale, and current again after a new measurement", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  const series = async () => (await attr(page, "plot-spectra-mag", "data-series")) ?? "";
  await page.getByTestId("btn-measure").click();
  await expect(page.getByTestId("measure-status")).toHaveAttribute("data-status", "done", { timeout: 120_000 });
  await expect.poll(series).toContain("measured");
  expect((await series()).split(",")).toContain("measured");
  expect(await attr(page, "measure-status", "data-stale")).toBe("false");

  const d0 = (await machine(page)).params.stick.diameter * 1e3;
  await setControl(page, "stick-diameter", d0 === 0.75 ? 0.7 : 0.75);
  await idle(page);
  await expect.poll(async () => (await series()).split(",")).toContain("measured-stale");
  expect((await series()).split(",")).not.toContain("measured");
  expect(await attr(page, "measure-status", "data-stale")).toBe("true");
  await expect(page.getByTestId("measure-status")).toContainText("earlier design");
  await expect(page.getByTestId("plot-spectra-mag").locator(".u-legend")).toContainText("stale: earlier design");

  // a change of the table also makes it stale; the same holds for the variant (checked in the unit tests)
  await page.getByTestId("btn-measure").click();
  await expect.poll(async () => attr(page, "measure-status", "data-stale"), { timeout: 120_000 }).toBe("false");
  await expect.poll(async () => (await series()).split(",")).toContain("measured");
  await page.getByTestId("tab-table").click();
  await page.getByTestId("preset-planted").click();
  await idle(page);
  await page.getByTestId("tab-spectra").click();
  await expect.poll(async () => attr(page, "measure-status", "data-stale")).toBe("true");
  await expect.poll(async () => (await series()).split(",")).toContain("measured-stale");
  expect(errors).toEqual([]);
});

test("a design with failed limit checks is not 'ready': the status says how many failed", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  expect(await attr(page, "status", "data-state")).toBe("ready");
  await setControl(page, "stick-diameter", 0.9);
  await idle(page);
  await expect.poll(async () => (await machine(page)).params.stick.diameter, { timeout: 120_000 }).toBeCloseTo(0.9e-3, 9);
  await idle(page);
  const m = await machine(page);
  const failed = m.checks.filter((c) => !c.ok).length;
  expect(failed, "0.9 mm sticks fail some limit checks").toBeGreaterThan(0);
  expect(await attr(page, "app", "data-buildable")).toBe("true");
  expect(await attr(page, "status", "data-state")).toBe("warn");
  await expect(page.getByTestId("status")).toHaveText(`Limits failed: ${failed} of ${m.checks.length} checks`);
  await expect(page.getByTestId("kpi-limits")).toContainText(`${failed} failed`);
  expect(errors).toEqual([]);
});

test("a gain typed above the bound is limited with a visible message", async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId("tab-table").click();
  const cell = page.getByTestId("cell-A2-3-4");
  await cell.fill("5");
  await cell.press("Tab");
  await expect(page.getByTestId("table-message")).toBeVisible();
  expect(await attr(page, "table-message", "data-kind")).toBe("warn");
  await expect(page.getByTestId("table-message")).toContainText("you typed 5");
  await expect(page.getByTestId("table-message")).toContainText("limited to 2");
  await expect(cell).toHaveValue("2");
  expect(await page.evaluate(() => (window as unknown as { __viewer: Debug }).__viewer.getState().table.A[1][2][3])).toBe(2);
  // a value inside the bounds clears the message
  await cell.fill("0.5");
  await cell.press("Tab");
  await expect(page.getByTestId("table-message")).toBeHidden();
  expect(errors).toEqual([]);
});

test("physical data: modes text is true for the list, and the overview says what is not modelled", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await page.getByTestId("tab-physical").click();
  const box = page.getByTestId("physical-not-modelled");
  await expect(box).toBeVisible();
  for (const w of ["Follower gain error", "Sensor noise inside the follower loops", "Joint friction and play", "Piezo hysteresis", "Floor vibration", "Temperature"]) {
    await expect(box).toContainText(w);
  }
  await page.getByTestId("physical-tab-modes").click();
  const rows = page.getByTestId("mode-list").locator('[data-testid^="mode-row-"]');
  await expect.poll(() => rows.count(), { timeout: 60_000 }).toBeGreaterThan(2);
  const total = await rows.count();
  const operating = await page.getByTestId("mode-list").locator('[data-testid^="mode-row-"][data-kind="population"]').count();
  const pops = (await machine(page)).populations.length;
  const note = page.getByTestId("panel-physical").locator(".sm-pd-sec[data-sub=modes] .sm-pd-note");
  await expect(note).not.toContainText("one per population");
  await expect(note).toContainText(`${total} modes: ${operating} of the operating machine`);
  await expect(note).toContainText(`${pops} populations`);
  expect(errors).toEqual([]);
});
