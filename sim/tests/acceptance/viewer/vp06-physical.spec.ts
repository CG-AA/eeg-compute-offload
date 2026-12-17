// VP6 (criterion V3): physical data panel and build sheet. Real backend (`/`). docs/plans/viewer.md 5.4 and 6.2.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { attr, openApp, openTab, viewerResult, viewerState, waitIdle, waitLabIdle } from "./helpers";

interface MachineLike {
  checks: { ok: boolean }[];
  parts: { kind: string }[];
  buildSheet: { rows: unknown[] };
}

test("VP6 physical data and build sheet (V3)", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await openApp(page);
  await openTab(page, "physical");

  // modes: clicking the second row shows that mode in 3D
  await page.getByTestId("physical-tab-modes").click();
  const modeRows = page.getByTestId("mode-list").locator('[data-testid^="mode-row-"]');
  await expect.poll(() => modeRows.count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
  await modeRows.nth(1).click();
  await expect.poll(async () => (await attr(page, "scene", "data-motion")) ?? "", { timeout: 60_000 }).toMatch(/^mode/);
  expect((await viewerState(page)).view.anim.modeIndex).toBe(1);
  await waitIdle(page);

  // limits: failed rows match the failed checks, and the header KPI shows the number
  const machine = await viewerResult<MachineLike>(page, "machine");
  expect(machine, "machine result").toBeDefined();
  if (!machine) return;
  const failed = machine.checks.filter((c) => !c.ok).length;
  await page.getByTestId("physical-tab-overview").click();
  await expect(page.getByTestId("limit-list")).toBeVisible();
  await expect(page.locator('[data-testid^="limit-row-"][data-ok="false"]')).toHaveCount(failed);
  expect(new RegExp(`(^|\\D)${failed}(\\D|$)`).test((await page.getByTestId("kpi-limits").textContent()) ?? "")).toBe(true);

  // sticks: one row per stick part
  await page.getByTestId("physical-tab-sticks").click();
  const sticks = machine.parts.filter((p) => p.kind === "stick").length;
  await expect(page.getByTestId("stick-table").locator("tbody tr")).toHaveCount(sticks);

  // time trace
  await page.getByTestId("physical-tab-traces").click();
  await page.getByTestId("btn-trace-run").click();
  await expect.poll(async () => Number(await attr(page, "plot-trace", "data-points")), { timeout: 120_000 }).toBeGreaterThan(10);
  await waitLabIdle(page);

  // transfer sweep
  await page.getByTestId("physical-tab-sweep").click();
  await page.getByTestId("btn-sweep-run").click();
  await expect.poll(async () => Number(await attr(page, "plot-sweep", "data-points")), { timeout: 120_000 }).toBeGreaterThan(10);
  await waitLabIdle(page);

  // build sheet CSV
  await openTab(page, "build");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("btn-build-csv").click()]);
  const file = testInfo.outputPath("build-sheet.csv");
  await download.saveAs(file);
  const text = readFileSync(file, "utf8");
  const lines = (text.endsWith("\r\n") ? text.slice(0, -2) : text).split("\r\n");
  expect(lines[0].startsWith("part_id,kind,description,quantity")).toBe(true);
  expect(lines.length).toBe(machine.buildSheet.rows.length + 1);
});
