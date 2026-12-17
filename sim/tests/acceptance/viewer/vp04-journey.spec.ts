// VP4 (criterion V3): load, move sliders, edit the table, run a scenario, save screenshots, no console errors.
// Real backend (`/`). docs/plans/viewer.md 6.2.
import { statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { attr, dockTabs, dragSlider, openApp, openTab, waitIdle } from "./helpers";

test("VP4 journey with screenshots and no console error (V3)", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors = await openApp(page);

  for (const [id, f] of [
    ["stick-diameter", 0.6],
    ["isolation", 0.7],
    ["exaggeration", 0.6],
  ] as const) {
    await dragSlider(page, id, f);
    await waitIdle(page);
  }

  await openTab(page, "table");
  const cell = page.getByTestId("cell-A2-3-4");
  await cell.fill("0.338");
  await cell.dispatchEvent("change");
  await waitIdle(page);

  await openTab(page, "tests");
  const rows = page.locator('[data-testid^="scenario-row-"]');
  await expect.poll(() => rows.count(), { timeout: 60_000, message: "scenario rows are listed" }).toBeGreaterThan(0);
  const costs = await rows.evaluateAll((els) => els.map((e) => ({ id: (e.getAttribute("data-testid") ?? "").slice("scenario-row-".length), cost: e.getAttribute("data-cost") })));
  const chosen = costs.find((r) => r.cost === "instant") ?? costs.find((r) => r.cost === "seconds") ?? costs[0];
  const scenario = chosen.id;
  await page.getByTestId(`scenario-run-${scenario}`).click();
  await expect
    .poll(() => attr(page, `scenario-row-${scenario}`, "data-status"), { timeout: 110_000, message: `scenario ${scenario} finishes` })
    .toMatch(/^(pass|fail|report)$/);
  expect(((await page.getByTestId(`scenario-metrics-${scenario}`).textContent()) ?? "").trim().length).toBeGreaterThan(0);

  const shots: string[] = [];
  const whole = testInfo.outputPath("page.png");
  await page.screenshot({ path: whole, fullPage: true });
  shots.push(whole);
  const tabs = await dockTabs(page);
  expect(tabs.length).toBeGreaterThanOrEqual(5);
  for (const tab of tabs) {
    await openTab(page, tab);
    await waitIdle(page);
    const file = testInfo.outputPath(`panel-${tab}.png`);
    await page.getByTestId(`panel-${tab}`).screenshot({ path: file });
    shots.push(file);
  }
  for (const f of shots) expect(statSync(f).size, f).toBeGreaterThan(10_000);

  expect(errors, "console errors").toEqual([]);
  expect((await attr(page, "app", "data-error")) ?? "").toBe("");
});
