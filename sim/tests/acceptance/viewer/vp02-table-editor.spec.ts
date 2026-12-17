// VP2 (criteria V1, V3): the DCM table editor, presets, mask edit, JSON export and import. Real backend (`/`).
// docs/plans/viewer.md 3.11, 4.12 and 6.2.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { attr, openApp, openTab, viewerState, waitIdle } from "./helpers";

test("VP2 table editor (V1, V3)", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await openApp(page);
  await openTab(page, "table");

  const cell = page.getByTestId("cell-A2-3-4");
  await expect(cell).toBeEnabled();
  await expect(page.getByTestId("cell-A1-1-2")).toBeDisabled();

  // a gain edit changes the spectra and the state
  const plotHash = () => attr(page, "plot-spectra-mag", "data-hash");
  await waitIdle(page);
  const h0 = await plotHash();
  await cell.fill("0.338");
  await cell.dispatchEvent("change");
  await expect.poll(plotHash, { timeout: 60_000, message: "a gain edit changes the magnitude plot" }).not.toBe(h0);
  await expect.poll(async () => (await viewerState(page)).table.A[1][2][3]).toBe(0.338);
  await waitIdle(page);
  const edited = (await viewerState(page)).table;

  // presets: spm-default restores 0, planted gives the edited table again
  await page.getByTestId("preset-spm-default").click();
  await expect.poll(async () => (await viewerState(page)).table.A[1][2][3]).toBe(0);
  await waitIdle(page);
  await page.getByTestId("preset-planted").click();
  await expect.poll(async () => (await viewerState(page)).table).toEqual(edited);
  await waitIdle(page);

  // random: changes the spectra, repeatable for the same seed
  const seed = page.getByTestId("table-seed");
  await seed.fill("5");
  await seed.dispatchEvent("change");
  await page.getByTestId("preset-spm-default").click();
  await waitIdle(page);
  const h1 = await plotHash();
  await page.getByTestId("preset-random").click();
  await expect.poll(plotHash, { timeout: 60_000, message: "preset-random changes the magnitude plot" }).not.toBe(h1);
  await waitIdle(page);
  const random1 = (await viewerState(page)).table;
  await page.getByTestId("preset-spm-default").click();
  await waitIdle(page);
  await page.getByTestId("preset-random").click();
  await expect.poll(async () => (await viewerState(page)).table).toEqual(random1);
  await waitIdle(page);

  // mask edit: one forward link adds two knobs and enables its cell
  const knobs0 = Number(await attr(page, "app", "data-knobs"));
  await page.getByTestId("btn-mask-edit").click();
  const box = page.getByTestId("mask-fwd-1-2");
  await expect(box).toBeVisible();
  await box.check();
  await expect.poll(async () => Number(await attr(page, "app", "data-knobs")), { timeout: 60_000 }).toBe(knobs0 + 2);
  await expect(page.getByTestId("cell-A1-1-2")).toBeEnabled();
  await waitIdle(page);

  // export downloads the table; import after a reset restores it
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("btn-table-export").click()]);
  const file = testInfo.outputPath("table-export.json");
  await download.saveAs(file);
  const exported = JSON.parse(readFileSync(file, "utf8")) as { table: unknown };
  expect(exported.table).toEqual((await viewerState(page)).table);

  await openApp(page);
  await openTab(page, "table");
  expect((await viewerState(page)).table).not.toEqual(exported.table);
  await page.getByTestId("file-table-import").setInputFiles(file);
  await expect.poll(async () => (await viewerState(page)).table, { timeout: 60_000 }).toEqual(exported.table);
  await waitIdle(page);

  // a broken file shows a message and leaves the state unchanged
  const before = await viewerState(page);
  await page.getByTestId("file-table-import").setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ format: "stick-sim/dcm-table", version: 1, table: { regions: ["R1"], A: [[[0]]] } })),
  });
  await expect.poll(async () => ((await page.getByTestId("table-message").textContent()) ?? "").trim().length, { timeout: 10_000 }).toBeGreaterThan(0);
  await waitIdle(page);
  expect(await viewerState(page)).toEqual(before);
});
