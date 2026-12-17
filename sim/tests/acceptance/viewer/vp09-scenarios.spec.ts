// VP9 (criterion V3): scenario progress, cancel, verdicts; the live worker stays responsive during a lab job.
// Mock backend. docs/plans/viewer.md 4.9 and 6.2.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { attr, expectChanged, modelHash, openApp, openTab, setNumber, waitIdle } from "./helpers";

async function status(page: Page, id: string): Promise<string | null> {
  return attr(page, `scenario-row-${id}`, "data-status");
}

async function progress(page: Page): Promise<number> {
  return Number(await attr(page, "scenario-progress-mock-long", "aria-valuenow"));
}

test("VP9 run, progress, cancel, verdicts; sliders stay live during a lab job (V3)", async ({ page }) => {
  test.setTimeout(180_000);
  await openApp(page, "backend=mock");
  await openTab(page, "tests");

  await page.getByTestId("scenario-run-mock-long").click();
  await expect.poll(() => status(page, "mock-long"), { timeout: 10_000 }).toBe("running");
  const p1 = await progress(page);
  await page.waitForTimeout(1000);
  const p2 = await progress(page);
  expect(Number.isFinite(p1) && Number.isFinite(p2), `aria-valuenow readable: ${p1}, ${p2}`).toBe(true);
  expect(p2).toBeGreaterThan(p1);

  // the live worker is not blocked by the lab job
  await waitIdle(page, 5_000);
  await expectChanged(() => modelHash(page), () => setNumber(page, "isolation", 0.5), "isolation changes the model hash during mock-long", 5_000);
  expect(await status(page, "mock-long"), "mock-long is still running").toBe("running");

  await page.getByTestId("btn-cancel-lab").click();
  await expect.poll(() => status(page, "mock-long"), { timeout: 2_000 }).toBe("cancelled");

  for (const [id, verdict] of [
    ["mock-instant", "pass"],
    ["mock-fail", "fail"],
    ["mock-report", "report"],
  ] as const) {
    await page.getByTestId(`scenario-run-${id}`).click();
    await expect.poll(() => status(page, id), { timeout: 30_000, message: `${id} verdict` }).toBe(verdict);
  }
});
