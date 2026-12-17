// e2e/journey (docs/plans/viewer.md 5.4): a full user journey with screenshots of every panel at 1440 x 900,
// the whole page at 390 x 844, and every download checked. It opens `/`, which is the real backend once
// src/viewer/real/backend.ts exists (addendum G8: the viewer integrator runs it there); set
// SIM_REQUIRE_REAL=1 to make it fail when the page fell back to the mock.
import { readFileSync, statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Download, Page, TestInfo } from "@playwright/test";

const APP = '[data-testid="app"]';

interface Debug {
  getState(): { table: unknown; view: { selectedPart: string | null; anim: { source: string; modeIndex: number } } } & Record<string, unknown>;
  setControl(id: string, shown: number | string | boolean): void;
  results(key: string): unknown;
}
interface MachineLike {
  checks: { ok: boolean; partId?: string }[];
  parts: { kind: string }[];
  buildSheet: { rows: unknown[] };
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/?reset");
  await page.waitForSelector(`${APP}[data-ready="true"][data-busy="false"]`, { timeout: 90_000 });
  const backend = await page.getByTestId("app").getAttribute("data-backend");
  test.info().annotations.push({ type: "backend", description: backend ?? "" });
  if (process.env.SIM_REQUIRE_REAL === "1") expect(backend, "journey runs on the real backend").toBe("real");
  return errors;
}

const idle = (page: Page) => page.waitForSelector(`${APP}[data-busy="false"]`, { timeout: 120_000 });
const labIdle = (page: Page) => page.waitForSelector(`${APP}[data-lab-busy="false"]`, { timeout: 300_000 });
const attr = (page: Page, testid: string, name: string) => page.getByTestId(testid).getAttribute(name);
const state = (page: Page) => page.evaluate(() => (window as unknown as { __viewer: Debug }).__viewer.getState());
const result = <T>(page: Page, key: string) => page.evaluate((k) => (window as unknown as { __viewer: Debug }).__viewer.results(k), key) as Promise<T | undefined>;

async function tab(page: Page, id: string): Promise<void> {
  await page.getByTestId(`tab-${id}`).click();
  await expect(page.getByTestId(`panel-${id}`)).toBeVisible();
}

async function shot(page: Page, info: TestInfo, testid: string, name: string): Promise<void> {
  const file = info.outputPath(`${name}.png`);
  await page.getByTestId(testid).screenshot({ path: file });
  expect(statSync(file).size, file).toBeGreaterThan(10_000);
}

async function saved(download: Download, info: TestInfo, name: string): Promise<string> {
  const file = info.outputPath(name);
  await download.saveAs(file);
  return readFileSync(file, "utf8");
}

async function downloadOf(page: Page, testid: string): Promise<Download> {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testid).click()]);
  return d;
}

test("journey: every panel, physical sub-views, downloads, no console error (1440 x 900)", async ({ page }, info) => {
  test.setTimeout(600_000);
  const errors = await open(page);

  // the machine on screen, then the spectra
  await shot(page, info, "app", "00-page");
  await tab(page, "spectra");
  await shot(page, info, "panel-spectra", "01-panel-spectra");

  // table: planted effect, then export and check the file
  await tab(page, "table");
  await page.getByTestId("preset-planted").click();
  await idle(page);
  const tableText = await saved(await downloadOf(page, "btn-table-export"), info, "table.json");
  const tableFile = JSON.parse(tableText) as { table?: unknown };
  expect(tableFile.table ?? tableFile).toEqual(JSON.parse(JSON.stringify((await state(page)).table)));
  await shot(page, info, "panel-table", "02-panel-table");

  // physical data, every sub-view
  await tab(page, "physical");
  const machine = await result<MachineLike>(page, "machine");
  expect(machine, "machine result").toBeDefined();
  if (!machine) return;

  await page.getByTestId("physical-tab-overview").click();
  await expect(page.getByTestId("limit-list")).toBeVisible();
  await expect(page.locator('[data-testid^="limit-row-"]')).toHaveCount(machine.checks.length);
  await expect(page.locator('[data-testid^="limit-row-"][data-ok="false"]')).toHaveCount(machine.checks.filter((c) => !c.ok).length);
  const withPart = page.locator('[data-testid^="limit-row-"][data-part]').first();
  if ((await withPart.count()) > 0) {
    const partId = await withPart.getAttribute("data-part");
    await withPart.click();
    await expect.poll(async () => (await state(page)).view.selectedPart).toBe(partId);
    await expect(page.getByTestId("part-info")).toContainText(partId ?? "");
  }
  await shot(page, info, "panel-physical", "03-physical-overview");

  await page.getByTestId("physical-tab-modes").click();
  const modeRows = page.getByTestId("mode-list").locator('[data-testid^="mode-row-"]');
  await expect.poll(() => modeRows.count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
  await modeRows.nth(1).click();
  await expect.poll(async () => (await attr(page, "scene", "data-motion")) ?? "", { timeout: 60_000 }).toMatch(/^mode/);
  expect((await state(page)).view.anim).toMatchObject({ source: "mode", modeIndex: 1 });
  await idle(page);
  await shot(page, info, "panel-physical", "04-physical-modes");

  await page.getByTestId("physical-tab-sticks").click();
  const stickRows = page.getByTestId("stick-table").locator("tbody tr");
  await expect(stickRows).toHaveCount(machine.parts.filter((p) => p.kind === "stick").length);
  const firstBefore = await stickRows.first().locator("td").first().textContent();
  await page.getByTestId("stick-table").locator('th[data-key="stressMargin"] button').click();
  await expect(page.getByTestId("stick-table").locator('th[data-key="stressMargin"]')).toHaveAttribute("aria-sort", "ascending");
  await expect(stickRows).toHaveCount(machine.parts.filter((p) => p.kind === "stick").length);
  test.info().annotations.push({ type: "first stick before and after sort", description: `${firstBefore} / ${await stickRows.first().locator("td").first().textContent()}` });
  await shot(page, info, "panel-physical", "05-physical-sticks");

  await page.getByTestId("physical-tab-followers").click();
  await expect(page.getByTestId("follower-table").locator("tbody tr")).toHaveCount(machine.parts.filter((p) => p.kind === "follower").length);
  await shot(page, info, "panel-physical", "06-physical-followers");

  await page.getByTestId("physical-tab-traces").click();
  await page.getByTestId("trace-signal").selectOption("impulse");
  await page.getByTestId("btn-trace-run").click();
  await expect.poll(async () => Number(await attr(page, "plot-trace", "data-points")), { timeout: 120_000 }).toBeGreaterThan(10);
  await labIdle(page);
  // the recorded run plays in 3D
  await page.getByTestId("btn-trace-3d").click();
  await expect.poll(async () => (await attr(page, "scene", "data-motion")) ?? "", { timeout: 60_000 }).toMatch(/^trajectory/);
  await idle(page);
  await shot(page, info, "panel-physical", "07-physical-traces");
  await shot(page, info, "plot-trace", "07b-plot-trace");

  await page.getByTestId("physical-tab-sweep").click();
  await page.getByTestId("btn-sweep-run").click();
  await expect.poll(async () => Number(await attr(page, "plot-sweep", "data-points")), { timeout: 120_000 }).toBeGreaterThan(10);
  await labIdle(page);
  expect(await attr(page, "plot-sweep", "data-series")).toContain("machine");
  // the second frequency scale (machine Hz, top axis) carries tick labels
  expect((await attr(page, "plot-sweep", "data-secondary-ticks")) ?? "").not.toBe("");
  await shot(page, info, "panel-physical", "08-physical-sweep");
  await shot(page, info, "plot-sweep", "08b-plot-sweep");

  // build sheet: table, totals, both downloads
  await tab(page, "build");
  await expect(page.getByTestId("build-table").locator("tbody tr")).toHaveCount(machine.buildSheet.rows.length);
  await expect(page.getByTestId("build-totals")).toContainText("masses");
  const csv = await saved(await downloadOf(page, "btn-build-csv"), info, "build-sheet.csv");
  const lines = (csv.endsWith("\r\n") ? csv.slice(0, -2) : csv).split("\r\n");
  expect(lines[0].startsWith("part_id,kind,description,quantity")).toBe(true);
  expect(lines.length).toBe(machine.buildSheet.rows.length + 1);
  const json = JSON.parse(await saved(await downloadOf(page, "btn-build-json"), info, "build-sheet.json")) as { format: string; version: number; note: string; buildSheet: { rows: unknown[] }; checks: unknown[]; design: unknown; table: unknown };
  expect(json.format).toBe("stick-sim/build-sheet");
  expect(json.version).toBe(1);
  expect(json.note).toContain("Not comparable with SPM gains");
  expect(json.buildSheet.rows.length).toBe(machine.buildSheet.rows.length);
  expect(json.checks.length).toBe(machine.checks.length);
  await shot(page, info, "panel-build", "09-panel-build");

  // every other dock panel present (for example the compute tests)
  const tabs = await page.locator('[data-testid^="tab-"]').evaluateAll((els) => els.map((e) => (e.getAttribute("data-testid") ?? "").slice(4)));
  for (const id of tabs.filter((t) => !["spectra", "table", "physical", "build"].includes(t))) {
    await tab(page, id);
    await idle(page);
    await shot(page, info, `panel-${id}`, `10-panel-${id}`);
  }

  // session export
  const session = JSON.parse(await saved(await downloadOf(page, "btn-export-session"), info, "session.json")) as { format: string };
  expect(session.format).toBe("stick-sim/session");

  expect(errors, "console errors").toEqual([]);
  expect((await attr(page, "app", "data-error")) ?? "").toBe("");
});

test.describe("narrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("journey: whole page on a phone (390 x 844), physical and build panels fit", async ({ page }, info) => {
    test.setTimeout(300_000);
    const errors = await open(page);
    for (const id of ["physical", "build"]) {
      await tab(page, id);
      await idle(page);
      const w = await page.evaluate(() => ({ scroll: document.scrollingElement?.scrollWidth ?? Infinity, inner: window.innerWidth }));
      expect(w.scroll, `page width with ${id} open`).toBeLessThanOrEqual(w.inner);
    }
    await tab(page, "physical");
    await page.getByTestId("physical-tab-sticks").click();
    const w = await page.evaluate(() => ({ scroll: document.scrollingElement?.scrollWidth ?? Infinity, inner: window.innerWidth }));
    expect(w.scroll, "page width with the stick table open").toBeLessThanOrEqual(w.inner);
    const file = info.outputPath("narrow-390x844.png");
    await page.screenshot({ path: file, fullPage: true });
    expect(statSync(file).size).toBeGreaterThan(10_000);
    expect(errors, "console errors").toEqual([]);
  });
});
