// Component sheet at /?demo (docs/plans/viewer.md 5.2 item 6): screenshots of the scene, the plots and the
// table editor at 1440 and 390 width; edit events fire; no console error.
// SIM_DEMO_URL may point at /src/viewer/demo/demo.html while the app's main.ts is not yet in place.
import { statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const DEMO_URL = process.env.SIM_DEMO_URL ?? "/?demo";

interface Probe {
  nodes: number;
  parts: number;
  instances: Record<string, number>;
  viewHash: string;
  frame: number;
  playing: boolean;
  motionScale: number;
  colourLabel: string;
}

async function openDemo(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(DEMO_URL);
  await expect(page.getByTestId("demo-root")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("scene-canvas")).toBeVisible();
  return errors;
}

const probe = (page: Page) => page.evaluate(() => (window as unknown as { __demo: { scene(): Probe } }).__demo.scene());
const attr = async (page: Page, testid: string, name: string) => (await page.getByTestId(testid).getAttribute(name)) ?? "";

async function shot(page: Page, testid: string, file: string): Promise<void> {
  await page.getByTestId(testid).scrollIntoViewIfNeeded();
  await page.getByTestId(testid).screenshot({ path: file });
  expect(statSync(file).size, `${file} has content`).toBeGreaterThan(10_000);
}

test("component sheet at 1440 x 900: scene, plots, table editor", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await openDemo(page);

  // scene: every part drawn, the motion animates, view hash follows colour and exaggeration
  const p0 = await probe(page);
  expect(p0.parts).toBeGreaterThanOrEqual(25);
  expect(p0.instances.mass).toBe(8);
  expect(p0.instances.follower).toBe(4);
  expect(p0.instances.frame, "4 posts and the 12 edges of the box").toBe(16);
  expect(p0.motionScale).toBeGreaterThan(0);
  await expect.poll(async () => (await probe(page)).frame, { timeout: 10_000 }).toBeGreaterThan(p0.frame + 2);
  await expect(page.getByTestId("scene-scalebar")).toContainText("m");
  await expect(page.getByTestId("scene-motion-note")).toContainText("real travel at most");
  await expect(page.getByTestId("legend-title")).toContainText("part kind");

  await page.getByTestId("demo-colour-toggle").click();
  await expect.poll(async () => (await probe(page)).viewHash).not.toBe(p0.viewHash);
  await expect(page.getByTestId("legend-title")).toContainText(/stress/i);
  await expect(page.getByTestId("legend-max")).toContainText("MPa");
  const h1 = (await probe(page)).viewHash;
  await page.getByTestId("demo-exaggeration").fill("2.5");
  await expect.poll(async () => (await probe(page)).viewHash).not.toBe(h1);
  const h2 = (await probe(page)).viewHash;
  await page.getByTestId("demo-labels-toggle").click();
  await expect.poll(async () => (await probe(page)).viewHash).not.toBe(h2);
  await page.getByTestId("demo-labels-toggle").click();

  // paused: the frame counter stands still
  await page.getByTestId("demo-play-toggle").click();
  const f1 = (await probe(page)).frame;
  await page.waitForTimeout(500);
  expect((await probe(page)).frame).toBe(f1);
  expect((await probe(page)).playing).toBe(false);
  await page.getByTestId("demo-play-toggle").click();

  await shot(page, "demo-scene", testInfo.outputPath("scene-1440.png"));

  // plots: data attributes, draw callbacks, legend toggling
  await expect(page.getByTestId("demo-plot-mag")).toHaveAttribute("data-points", "42");
  await expect(page.getByTestId("demo-plot-mag")).toHaveAttribute("data-series", "reference,machine,measured");
  await expect(page.getByTestId("demo-plot-gains")).toHaveAttribute("data-points", "12");
  await expect(page.getByTestId("demo-draws")).toContainText("drawn");
  const hash0 = await attr(page, "demo-plot-mag", "data-hash");
  const rev0 = Number(await attr(page, "demo-plot-mag", "data-rev"));
  await page.getByTestId("demo-replot").click();
  await expect.poll(() => attr(page, "demo-plot-mag", "data-hash")).not.toBe(hash0);
  expect(Number(await attr(page, "demo-plot-mag", "data-rev"))).toBe(rev0 + 1);
  const entry = page.getByTestId("demo-plot-mag").locator(".u-legend .u-series").nth(3);
  await entry.click();
  await expect(entry).toHaveClass(/u-off/);
  await entry.click();
  await expect(entry).not.toHaveClass(/u-off/);
  await shot(page, "demo-plot-mag", testInfo.outputPath("plot-mag-1440.png"));
  await shot(page, "demo-plot-gains", testInfo.outputPath("plot-gains-1440.png"));

  // table editor: mask, edit events, clamping
  const cell = page.getByTestId("cell-A2-3-4");
  await expect(cell).toBeEnabled();
  await expect(cell).toHaveValue("0.338");
  await expect(page.getByTestId("cell-A1-1-2")).toBeDisabled();
  await expect(page.getByTestId("cell-A1-3-3")).toBeDisabled();
  await cell.fill("1.5");
  await cell.dispatchEvent("change");
  await expect(page.getByTestId("demo-last-edit")).toHaveText('{"type":"gain","cls":1,"target":2,"source":3,"value":1.5}');
  await cell.fill("9");
  await cell.dispatchEvent("change");
  await expect(page.getByTestId("demo-last-edit")).toContainText('"value":2}');
  await expect(cell).toHaveValue("2");
  await page.getByTestId("demo-mask-toggle").click();
  const maskBox = page.getByTestId("mask-fwd-1-2");
  await expect(maskBox).toBeVisible();
  await expect(page.getByTestId("mask-fwd-1-1")).toBeDisabled();
  await maskBox.check();
  await expect(page.getByTestId("demo-last-edit")).toHaveText('{"type":"mask","dir":"forward","target":0,"source":1,"on":true}');
  await expect(page.getByTestId("cell-A1-1-2")).toBeEnabled();
  await expect(page.getByTestId("cell-A1-1-2")).toHaveValue("0");
  await shot(page, "table-editor", testInfo.outputPath("table-1440.png"));
  await page.screenshot({ path: testInfo.outputPath("sheet-1440.png"), fullPage: true });

  expect(errors).toEqual([]);
});

test("component sheet at 390 x 844: no sideways page scroll, components readable", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openDemo(page);
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth)).toBe(true);
  const canvas = await page.getByTestId("scene-canvas").boundingBox();
  expect(canvas!.width).toBeGreaterThanOrEqual(200);
  await shot(page, "demo-scene", testInfo.outputPath("scene-390.png"));
  await shot(page, "demo-plot-mag", testInfo.outputPath("plot-mag-390.png"));
  const plot = await page.getByTestId("demo-plot-mag").boundingBox();
  expect(plot!.width).toBeGreaterThanOrEqual(200);
  await shot(page, "table-editor", testInfo.outputPath("table-390.png"));
  // grids scroll inside their own box
  const cell = page.getByTestId("cell-A2-3-4");
  await cell.scrollIntoViewIfNeeded();
  await cell.fill("-0.5");
  await cell.dispatchEvent("change");
  await expect(page.getByTestId("demo-last-edit")).toContainText('"value":-0.5');
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("sheet-390.png"), fullPage: true });
  expect(errors).toEqual([]);
});
