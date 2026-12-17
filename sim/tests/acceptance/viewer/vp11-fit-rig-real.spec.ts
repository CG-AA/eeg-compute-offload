// VP11 (addendum G1): fit with the rig in the loop on the real backend. fit-plant = rig, fit-data = reference,
// planted preset: fit-status reaches done and fit-max-error is shown (no threshold).
import { expect, test } from "@playwright/test";
import { attr, firstNumber, openApp, openTab, waitIdle } from "./helpers";

test("VP11 rig-in-the-loop fit on the real backend finishes and shows its error (G1)", async ({ page }) => {
  test.setTimeout(1_200_000);
  await openApp(page);
  await expect(page.getByTestId("app")).toHaveAttribute("data-backend", "real");
  await openTab(page, "table");
  await page.getByTestId("preset-planted").click();
  await waitIdle(page);

  await openTab(page, "tests");
  await page.getByTestId("fit-plant").selectOption("rig");
  await page.getByTestId("fit-data").selectOption("reference");
  await page.getByTestId("btn-fit-run").click();
  await expect
    .poll(() => attr(page, "fit-status", "data-status"), { timeout: 1_100_000, intervals: [2_000], message: "the rig fit finishes" })
    .toMatch(/^(done|error|cancelled)$/);
  expect(await attr(page, "fit-status", "data-status")).toBe("done");
  const err = firstNumber(await page.getByTestId("fit-max-error").textContent());
  expect(Number.isFinite(err), "fit-max-error shows a number").toBe(true);
});
