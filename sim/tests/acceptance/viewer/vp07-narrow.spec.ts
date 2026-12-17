// VP7: readable on a phone (390 x 844), mock backend. docs/plans/viewer.md 3.8 and 6.2.
import { expect, test } from "@playwright/test";
import { expectChanged, modelHash, openApp, setNumber, waitIdle } from "./helpers";

test.use({ viewport: { width: 390, height: 844 } });

test("VP7 narrow screen: no sideways page, key elements reachable, a control works", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors = await openApp(page, "backend=mock");

  const widths = await page.evaluate(() => ({ scroll: document.scrollingElement?.scrollWidth ?? Infinity, inner: window.innerWidth }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.inner);

  for (const id of ["scene-canvas", "plot-spectra-mag"]) {
    const el = page.getByTestId(id);
    await el.scrollIntoViewIfNeeded();
    await expect(el).toBeVisible();
    const box = await el.boundingBox();
    expect(box, id).not.toBeNull();
    expect(box?.width ?? 0, `${id} width`).toBeGreaterThanOrEqual(200);
  }
  const ctl = page.getByTestId("ctl-stick-diameter");
  await ctl.scrollIntoViewIfNeeded();
  await expect(ctl).toBeVisible();

  await waitIdle(page);
  await expectChanged(() => modelHash(page), () => setNumber(page, "stick-diameter", 2), "stick-diameter 2 mm changes the model hash");
  await waitIdle(page);

  await page.screenshot({ path: testInfo.outputPath("narrow-390x844.png"), fullPage: true });
  expect(errors, "console errors").toEqual([]);
});
