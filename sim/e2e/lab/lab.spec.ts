// e2e/lab (docs/plans/viewer.md 5.3 item 7): the Compute tests panel on the mock (run, progress, cancel, verdicts,
// live fit) and on the real backend (the real categories run inside the Web Workers; the cheapest scenario completes).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const APP = '[data-testid="app"]';

async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`/?reset&${query}`);
  await page.waitForSelector(`${APP}[data-ready="true"][data-busy="false"]`, { timeout: 120_000 });
  return errors;
}

async function openTests(page: Page): Promise<void> {
  await page.getByTestId("tab-tests").click();
  await expect(page.getByTestId("panel-tests")).toBeVisible();
}

function status(page: Page, id: string): Promise<string | null> {
  return page.getByTestId(`scenario-row-${id}`).getAttribute("data-status");
}

test.describe("mock backend", () => {
  test("verdicts and the report view", async ({ page }) => {
    const errors = await open(page, "backend=mock");
    await openTests(page);
    await expect(page.getByTestId("panel-tests")).toContainText("Scenarios run at fixed built-in conditions, not at the sliders");
    for (const id of ["mock-instant", "mock-fit", "mock-long", "mock-fail", "mock-report"]) {
      await expect(page.getByTestId(`scenario-row-${id}`)).toHaveAttribute("data-status", "idle");
    }
    await expect(page.getByTestId("scenario-row-mock-long")).toHaveAttribute("data-cost", "minutes");
    for (const [id, verdict, chip] of [
      ["mock-instant", "pass", "PASS"],
      ["mock-fail", "fail", "FAIL"],
      ["mock-report", "report", "REPORT ONLY"],
    ] as const) {
      await page.getByTestId(`scenario-run-${id}`).click();
      await expect.poll(() => status(page, id), { timeout: 30_000 }).toBe(verdict);
      await expect(page.getByTestId(`scenario-row-${id}`)).toContainText(chip);
      await expect(page.getByTestId(`scenario-metrics-${id}`)).not.toBeEmpty();
      await expect(page.getByTestId(`scenario-progress-${id}`)).toHaveAttribute("aria-valuenow", "100");
    }
    await expect(page.getByTestId("scenario-metrics-mock-instant")).toContainText("<= 0.01");
    await expect(page.getByTestId("scenario-metrics-mock-report")).toContainText("reported");
    await expect(page.getByTestId("scenario-plots-mock-instant").locator('[data-testid^="scenario-plot-"]')).toHaveCount(1);
    await expect(page.getByTestId("scenario-plot-mock-instant-0")).toHaveAttribute("data-series", "csd.reference,csd.machine");

    await page.getByTestId("scenario-run-mock-fit").click();
    await expect.poll(() => status(page, "mock-fit"), { timeout: 30_000 }).toBe("pass");
    // gains drawn as truth against recovered, the cost trace as a line
    await expect(page.getByTestId("scenario-plots-mock-fit").locator(".sm-plot-gains")).toHaveCount(1);
    await expect(page.getByTestId("scenario-plots-mock-fit").locator(".sm-plot-lines")).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath("tests-panel-mock.png"), fullPage: true });
    expect(errors).toEqual([]);
  });

  test("progress, cancel, and Run all skips long runs", async ({ page }) => {
    const errors = await open(page, "backend=mock");
    await openTests(page);
    await page.getByTestId("scenario-run-mock-long").click();
    await expect.poll(() => status(page, "mock-long"), { timeout: 10_000 }).toBe("running");
    const read = async () => Number(await page.getByTestId("scenario-progress-mock-long").getAttribute("aria-valuenow"));
    const p1 = await read();
    await page.waitForTimeout(1000);
    expect(await read()).toBeGreaterThan(p1);
    // a second job waits in the panel's queue and is cancelled with the first
    await page.getByTestId("scenario-run-mock-instant").click();
    await expect.poll(() => status(page, "mock-instant")).toBe("queued");
    await page.getByTestId("btn-cancel-lab").click();
    await expect.poll(() => status(page, "mock-long"), { timeout: 2_000 }).toBe("cancelled");
    expect(await status(page, "mock-instant")).toBe("cancelled");
    await page.waitForSelector(`${APP}[data-lab-busy="false"]`, { timeout: 10_000 });

    await page.getByTestId("btn-run-all").click();
    for (const [id, v] of [
      ["mock-instant", "pass"],
      ["mock-fit", "pass"],
      ["mock-fail", "fail"],
      ["mock-report", "report"],
    ] as const) {
      await expect.poll(() => status(page, id), { timeout: 30_000, message: id }).toBe(v);
    }
    expect(await status(page, "mock-long"), "Run all skips minutes").toBe("cancelled");
    expect(errors).toEqual([]);
  });

  test("live fit back, calibration note, predicted error, cancel", async ({ page }) => {
    const errors = await open(page, "backend=mock");
    await openTests(page);
    // default table: a rig fit would be calibrated at the very table it fits
    await page.getByTestId("fit-plant").selectOption("rig");
    await expect(page.getByTestId("fit-calibration-note")).toBeVisible();
    await expect(page.getByTestId("fit-calibration-note")).toHaveText("calibration point equals the table being fitted: this run cannot show an error");
    await expect(page.getByTestId("panel-tests")).toContainText("The rig fit uses a known periodic test drive, one region at a time.");
    await page.getByTestId("fit-data").selectOption("rig");
    await expect(page.getByTestId("fit-predicted-error")).toBeVisible();
    await expect(page.getByTestId("fit-predicted-error")).toContainText("predicted error is about");

    await page.getByTestId("tab-table").click();
    await page.getByTestId("preset-planted").click();
    await page.waitForSelector(`${APP}[data-busy="false"]`);
    await openTests(page);
    await expect(page.getByTestId("fit-calibration-note")).toBeHidden();

    await page.getByTestId("fit-plant").selectOption("machine");
    await page.getByTestId("fit-data").selectOption("reference");
    await page.getByTestId("btn-fit-run").click();
    await expect(page.getByTestId("fit-status")).toHaveAttribute("data-status", "running");
    // the trace grows while the fit runs (the mock waits 60 ms per iteration)
    await expect.poll(async () => Number(await page.getByTestId("plot-fit-trace").getAttribute("data-points")), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => page.getByTestId("fit-status").getAttribute("data-status"), { timeout: 30_000 }).toBe("done");
    const knobs = Number(await page.getByTestId("app").getAttribute("data-knobs"));
    expect(Number(await page.getByTestId("plot-fit-gains").getAttribute("data-points"))).toBe(knobs);
    const err = Number.parseFloat((await page.getByTestId("fit-max-error").textContent()) ?? "");
    expect(err).toBeLessThan(0.05);
    await expect(page.getByTestId("panel-tests")).toContainText("measurement runs on hardware");

    await page.getByTestId("btn-fit-run").click();
    await expect(page.getByTestId("fit-status")).toHaveAttribute("data-status", "running");
    await page.getByTestId("btn-cancel-lab").click();
    await expect(page.getByTestId("fit-status")).toHaveAttribute("data-status", "cancelled", { timeout: 2_000 });
    expect(errors).toEqual([]);
  });
});

test.describe("real backend", () => {
  test("loads in the workers, shows the gap, and the cheapest scenario completes", async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const errors = await open(page, "");
    await expect(page.getByTestId("app")).toHaveAttribute("data-backend", "real");
    await expect(page.getByTestId("app")).toHaveAttribute("data-error", "");
    await openTests(page);
    await expect(page.getByTestId("gap-panel")).toContainText("%", { timeout: 60_000 });
    await expect(page.getByTestId("gap-panel")).toContainText("about 38% from SPM's delay operator");

    const rows = page.locator('[data-testid^="scenario-row-"]');
    await expect.poll(() => rows.count(), { timeout: 60_000 }).toBeGreaterThan(0);
    const costs = await rows.evaluateAll((els) => els.map((e) => ({ id: (e.getAttribute("data-testid") ?? "").slice("scenario-row-".length), cost: e.getAttribute("data-cost") })));
    const chosen = costs.find((r) => r.cost === "instant") ?? costs.find((r) => r.cost === "seconds") ?? costs[0];
    await page.getByTestId(`scenario-run-${chosen.id}`).click();
    await expect.poll(() => status(page, chosen.id), { timeout: 120_000 }).toMatch(/^(pass|fail|report)$/);
    await expect(page.getByTestId(`scenario-metrics-${chosen.id}`)).not.toBeEmpty();

    // timings measured in the live worker at the default settings, for the package report (no threshold here;
    // V2 is judged by the locked spec VP3)
    const timing = await page.evaluate(() => {
      const v = (window as unknown as { __viewer: { results(k: string): unknown; latency: { samples: unknown[] } } }).__viewer;
      return { spectra: (v.results("spectra") as { timing: unknown } | undefined)?.timing, latency: v.latency.samples };
    });
    await testInfo.attach("timings.json", { body: JSON.stringify(timing, null, 2), contentType: "application/json" });
    await page.screenshot({ path: testInfo.outputPath("tests-panel-real.png"), fullPage: true });
    expect(errors).toEqual([]);
  });
});
