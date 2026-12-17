// e2e/shell (docs/plans/viewer.md 5.1 item 9): the shell on the mock backend.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const APP = '[data-testid="app"]';

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/?reset&backend=mock");
  await page.waitForSelector(`${APP}[data-ready="true"][data-busy="false"]`, { timeout: 90_000 });
  return errors;
}

async function idle(page: Page): Promise<void> {
  await page.waitForSelector(`${APP}[data-busy="false"]`, { timeout: 60_000 });
}

function appAttr(page: Page, name: string): Promise<string | null> {
  return page.getByTestId("app").getAttribute(name);
}

test("loads on the mock with no console error and every shell element", async ({ page }) => {
  const errors = await open(page);
  await expect(page.getByTestId("app")).toHaveAttribute("data-backend", "mock");
  await expect(page.getByTestId("backend-chip")).toContainText("mock");
  for (const id of ["delay-note", "gap-value", "kpi-error", "kpi-parts", "kpi-limits", "kpi-latency", "status", "controls", "dock", "scene", "scene-canvas", "scene-reset-view", "btn-reset-design", "btn-export-session", "btn-import-session"]) {
    await expect(page.getByTestId(id), id).toBeAttached();
  }
  await expect(page.getByTestId("kpi-parts")).toContainText("16 masses, 68 sticks, 36 followers");
  await expect(page.getByTestId("gap-value")).toContainText("(mock data)", { timeout: 30_000 });
  await expect(page.getByTestId("delay-note")).toContainText("not comparable");
  expect(Number(await appAttr(page, "data-knobs"))).toBeGreaterThan(0);
  expect(await appAttr(page, "data-model-hash")).toMatch(/^[0-9a-f]{8}$/);
  await expect.poll(() => page.getByTestId("scene").getAttribute("data-parts")).not.toBe("0");
  for (const t of ["spectra", "table"]) await expect(page.getByTestId(`tab-${t}`)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a slider drag changes the model hash", async ({ page }) => {
  const errors = await open(page);
  const before = await appAttr(page, "data-model-hash");
  const slider = page.getByTestId("ctl-stick-diameter-slider");
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  if (!box) throw new Error("no slider box");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 0.3 * box.width, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 0.6 * box.width, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => appAttr(page, "data-model-hash"), { timeout: 30_000 }).not.toBe(before);
  await idle(page);
  const last = await page.evaluate(() => (window as unknown as { __viewer: { latency: { last: { controlId: string } | null } } }).__viewer.latency.last);
  expect(last?.controlId).toBe("stick-diameter");
  expect(errors).toEqual([]);
});

test("a table edit changes the spectra plot hash", async ({ page }) => {
  const errors = await open(page);
  // the mock is first order in the coupling and its lead field is 10 I (plan 4.9): A{2} 4 -> 3 shows in channel 3
  await page.getByTestId("spectra-row").selectOption("2");
  await page.getByTestId("spectra-col").selectOption("2");
  await idle(page);
  await page.getByTestId("tab-table").click();
  await expect(page.getByTestId("panel-table")).toBeVisible();
  const before = await page.getByTestId("plot-spectra-mag").getAttribute("data-hash");
  const cell = page.getByTestId("cell-A2-3-4");
  await cell.fill("0.338");
  await cell.dispatchEvent("change");
  await expect.poll(() => page.getByTestId("plot-spectra-mag").getAttribute("data-hash"), { timeout: 30_000 }).not.toBe(before);
  await idle(page);
  expect(await page.evaluate(() => (window as unknown as { __viewer: { getState(): { table: { A: number[][][] } } } }).__viewer.getState().table.A[1][2][3])).toBe(0.338);
  await expect(page.getByTestId("table-message")).toBeAttached();
  expect(errors).toEqual([]);
});

test("session survives a reload and ?reset clears it", async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as { __viewer: { setControl(id: string, v: number): void } }).__viewer.setControl("isolation", 0.8));
  await idle(page);
  await page.waitForTimeout(800);
  await page.goto("/?backend=mock");
  await page.waitForSelector(`${APP}[data-ready="true"][data-busy="false"]`, { timeout: 90_000 });
  expect(await page.evaluate(() => (window as unknown as { __viewer: { getState(): { design: { isolation: number } } } }).__viewer.getState().design.isolation)).toBe(0.8);
  await page.goto("/?reset&backend=mock");
  await page.waitForSelector(`${APP}[data-ready="true"][data-busy="false"]`, { timeout: 90_000 });
  expect(await page.evaluate(() => (window as unknown as { __viewer: { getState(): { design: { isolation: number } } } }).__viewer.getState().design.isolation)).not.toBe(0.8);
});

test("screenshot 1440 x 900", async ({ page }, testInfo) => {
  const errors = await open(page);
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath("shell-1440x900.png") });
  expect(errors).toEqual([]);
});

test.describe("narrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("screenshot 390 x 844, no sideways scroll, sticky note", async ({ page }, testInfo) => {
    const errors = await open(page);
    const w = await page.evaluate(() => ({ scroll: document.scrollingElement?.scrollWidth ?? 0, inner: window.innerWidth }));
    expect(w.scroll).toBeLessThanOrEqual(w.inner);
    await expect(page.getByTestId("scene-touch-toggle")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("shell-390x844.png"), fullPage: true });
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement?.scrollHeight ?? 0));
    await page.waitForTimeout(200);
    const box = await page.getByTestId("delay-note").boundingBox();
    expect(box?.y ?? -100).toBeGreaterThanOrEqual(-1);
    expect(errors).toEqual([]);
  });
});
