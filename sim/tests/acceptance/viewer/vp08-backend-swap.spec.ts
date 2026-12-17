// VP8: the one-file swap. `?backend=mock` runs the mock; `/` runs the real categories.
// docs/plans/viewer.md 3.3 and 6.2.
import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("VP8 mock on request, real by default", async ({ page }) => {
  test.setTimeout(240_000);
  await openApp(page, "backend=mock");
  await expect(page.getByTestId("app")).toHaveAttribute("data-backend", "mock");
  await expect(page.getByTestId("backend-chip")).toContainText(/mock/i);
  await expect(page.getByTestId("gap-value")).toContainText(/mock/i, { timeout: 60_000 });

  await openApp(page);
  await expect(page.getByTestId("app")).toHaveAttribute("data-backend", "real");
  await expect(page.getByTestId("backend-chip")).not.toContainText(/mock/i);
});
