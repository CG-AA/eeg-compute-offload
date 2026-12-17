// VP5: the permanent delay-model note and the gap chip. Real backend (`/`).
// docs/plans/viewer.md 1.2, 3.8, 3.10 and 6.2, with addendum G5 (live gap numbers, fixed sentence).
import { expect, test } from "@playwright/test";
import { attr, dockTabs, openApp, openTab, setSelect, waitIdle } from "./helpers";

const G5_SENTENCE =
  "At SPM default values the lag model is about 38% from SPM's delay operator and about 2% from pure delays. Results are not comparable with the paper's SPM gains.";

function norm(s: string | null): string {
  return (s ?? "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

test("VP5 permanent note: not comparable with SPM, live gap, sticky on a phone", async ({ page }) => {
  test.setTimeout(300_000);
  await openApp(page);
  const note = page.getByTestId("delay-note");
  await expect(note).toBeVisible();
  const text0 = (await note.innerText()).toLowerCase();
  expect(text0).toContain("not comparable");
  expect(text0).toContain("spm");

  await waitIdle(page);
  await expect
    .poll(
      async () => {
        const raw = await attr(page, "gap-value", "data-gap");
        const v = raw === null || raw.trim() === "" ? NaN : Number(raw);
        return v > 0 && v < 1.5;
      },
      { timeout: 60_000, message: "gap-value[data-gap] is a number in (0, 1.5)" },
    )
    .toBe(true);

  // G5: the Compute tests panel shows the fixed sentence
  await openTab(page, "tests");
  await expect.poll(async () => norm(await page.getByTestId("gap-panel").innerText()), { timeout: 60_000 }).toContain(norm(G5_SENTENCE));

  // the note follows the delay model
  const before = await note.innerText();
  await setSelect(page, "delay-model", "none");
  await expect.poll(() => note.innerText()).not.toBe(before);
  expect((await note.innerText()).toLowerCase()).toContain("not comparable");
  await setSelect(page, "delay-model", "spm");
  await expect.poll(async () => (await note.innerText()).toLowerCase()).toContain("gap");
  await waitIdle(page);

  // visible on every dock tab
  for (const tab of await dockTabs(page)) {
    await openTab(page, tab);
    await expect(note, `note visible on tab ${tab}`).toBeVisible();
  }

  // phone: visible, and still inside the viewport after scrolling to the bottom
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(note).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement?.scrollHeight ?? 0));
  await page.waitForTimeout(300);
  const box = await note.boundingBox();
  expect(box, "note has a box").not.toBeNull();
  if (box) {
    expect(box.y).toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height).toBeLessThanOrEqual(844 + 1);
    expect(box.height).toBeGreaterThan(0);
  }
});
