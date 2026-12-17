// VP3 (criterion V2): at default settings a slider move refreshes spectra within 300 ms. Real backend (`/`).
// Measured strictly (decision K13): from the control's DOM event to the magnitude plot drawn with that change,
// every move counted, no warm-up discarded. docs/plans/viewer.md 4.15 and 6.2.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { attr, dragSlider, latencyLast, openApp, openTab, setNumber, waitIdle } from "./helpers";

const BUDGET_MS = 300;

interface Sample {
  control: string;
  move: number;
  rev: number;
  controlId: string;
  ms: number;
}

/** After waitIdle: wait until the latency meter has a sample for the newest settled revision, and return it. */
async function sampleAfter(page: Page, prevRev: number): Promise<{ rev: number; controlId: string; ms: number }> {
  await waitIdle(page);
  await expect
    .poll(
      async () => {
        const last = await latencyLast(page);
        const rev = Number(await attr(page, "app", "data-rev"));
        return last !== null && last.rev > prevRev && last.rev >= rev;
      },
      { timeout: 30_000, message: "a latency sample for the settled revision" },
    )
    .toBe(true);
  const last = await latencyLast(page);
  if (!last) throw new Error("no latency sample");
  return last;
}

test("VP3 slider moves refresh spectra within 300 ms (V2)", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await openApp(page);
  await openTab(page, "spectra");
  const samples: Sample[] = [];
  let prevRev = (await latencyLast(page))?.rev ?? -1;
  const take = async (control: string, move: number) => {
    const s = await sampleAfter(page, prevRev);
    prevRev = s.rev;
    samples.push({ control, move, ...s });
  };

  const fractions = [0.35, 0.5, 0.4, 0.6, 0.45];
  for (let i = 0; i < fractions.length; i++) {
    await dragSlider(page, "stick-diameter", fractions[i]);
    await take("stick-diameter", i + 1);
  }

  const isolation = [0.9, 0.8, 0.95, 0.85, 0.75];
  for (let i = 0; i < isolation.length; i++) {
    await setNumber(page, "isolation", isolation[i]);
    await take("isolation", i + 1);
  }

  await openTab(page, "table");
  const gains = [0.1, 0.2, -0.1, 0.338, 0.05];
  const cell = page.getByTestId("cell-A2-3-4");
  for (let i = 0; i < gains.length; i++) {
    await cell.fill(String(gains[i]));
    await cell.dispatchEvent("change");
    await take("cell-A2-3-4", i + 1);
  }

  await testInfo.attach("v2-latency.json", { body: JSON.stringify(samples, null, 2), contentType: "application/json" });

  expect(samples.length).toBe(15);
  for (const s of samples) {
    expect.soft(s.controlId, `move ${s.move} of ${s.control} names the moved control`).toBe(s.control);
    expect.soft(s.ms, `move ${s.move} of ${s.control}: ${s.ms.toFixed(1)} ms`).toBeLessThanOrEqual(BUDGET_MS);
  }
});
