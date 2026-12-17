// VP10 (criterion V3): fit back on the current design, machine in the loop, reference data. Mock backend.
// docs/plans/viewer.md 4.7, 5.3 and 6.2.
import { expect, test } from "@playwright/test";
import { attr, firstNumber, openApp, openTab, waitIdle } from "./helpers";

test("VP10 fit back with the machine in the loop recovers the planted table (V3)", async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, "backend=mock");
  await openTab(page, "table");
  await page.getByTestId("preset-planted").click();
  await waitIdle(page);

  await openTab(page, "tests");
  await page.getByTestId("fit-plant").selectOption("machine");
  await page.getByTestId("fit-data").selectOption("reference");
  await page.getByTestId("btn-fit-run").click();
  await expect.poll(() => attr(page, "fit-status", "data-status"), { timeout: 30_000, message: "the fit finishes" }).toMatch(/^(done|error|cancelled)$/);
  expect(await attr(page, "fit-status", "data-status")).toBe("done");

  expect(Number(await attr(page, "plot-fit-trace", "data-points"))).toBeGreaterThanOrEqual(2);
  const knobs = Number(await attr(page, "app", "data-knobs"));
  expect(knobs).toBeGreaterThan(0);
  expect(Number(await attr(page, "plot-fit-gains", "data-points"))).toBe(knobs);
  const err = firstNumber(await page.getByTestId("fit-max-error").textContent());
  expect(Number.isFinite(err), "fit-max-error shows a number").toBe(true);
  expect(err).toBeLessThan(0.05);
});
