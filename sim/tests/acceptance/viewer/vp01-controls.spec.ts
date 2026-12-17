// VP1 (criterion V1): every control changes the model or the view. Real backend (`/`).
// docs/plans/viewer.md 3.2, 3.9, 3.11 and 6.2.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { CONTROLS, CONTROL_IDS } from "../../../src/viewer/controls/registry";
import {
  attr,
  measureNow,
  measuredHash,
  modelHash,
  openApp,
  openTab,
  setCheckbox,
  setNumber,
  setSelect,
  setToggle,
  stableRead,
  viewHash,
  waitIdle,
  waitLabIdle,
} from "./helpers";
import type { ViewerDebugLike } from "./helpers";

type Shown = number | string | boolean;
type Start = Record<string, Shown>;
interface Step {
  id: string;
  /** Precondition, applied (and later reset) before the probe's first reading. */
  pre?: (page: Page, start: Start) => Promise<void>;
  change: (page: Page, start: Start) => Promise<void>;
  /** Other controls this step touches, reset afterwards. */
  touches?: string[];
}

const soft = expect.configure({ soft: true });

function round6(x: number): number {
  return Number(x.toPrecision(6));
}

/** Shown start values of every control, read from the app state (stored value x factor). */
async function startValues(page: Page): Promise<Start> {
  const defs = CONTROLS.map((c) => ({ id: c.id, path: c.path, factor: c.factor ?? 1, special: c.special ?? "" }));
  return page.evaluate((ds) => {
    const st = (window as unknown as { __viewer: ViewerDebugLike }).__viewer.getState() as unknown;
    const out: Record<string, number | string | boolean> = {};
    for (const d of ds) {
      let v: unknown = st;
      for (const k of d.path.split(".")) v = (v as Record<string, unknown>)[k];
      if (d.special === "followerIdeal") out[d.id] = !Number.isFinite(v as number);
      else if (typeof v === "number") out[d.id] = v * d.factor;
      else out[d.id] = v as string | boolean;
    }
    return out;
  }, defs);
}

async function resetControls(page: Page, ids: string[], start: Start): Promise<void> {
  // regions before mask-preset (the preset is the last word), follower-ideal before follower-bandwidth.
  const order = ["regions", "mask-preset", "follower-ideal", "follower-bandwidth"];
  const sorted = [...new Set(ids)].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  for (const id of sorted) {
    await page.evaluate(([cid, v]) => (window as unknown as { __viewer: ViewerDebugLike }).__viewer.setControl(cid as string, v as Shown), [id, start[id]] as const);
    await waitIdle(page);
  }
  await waitLabIdle(page);
}

const num = (id: string, v: number) => (page: Page) => setNumber(page, id, v);
/** Sets `v`, or `alt` if the start value already is `v`. */
const numOr = (id: string, v: number, alt: number) => (page: Page, s: Start) => setNumber(page, id, s[id] === v ? alt : v);
const mul = (id: string, k: number) => (page: Page, s: Start) => setNumber(page, id, round6((s[id] as number) * k));
const pick = (id: string, v: string, alt: string) => (page: Page, s: Start) => setSelect(page, id, s[id] === v ? alt : v);
const flip = (id: string) => (page: Page, s: Start) => setToggle(page, id, !(s[id] as boolean));
async function selectOther(page: Page, id: string, current: Shown): Promise<void> {
  const values = await page.getByTestId(`ctl-${id}`).evaluate((el) => Array.from((el as HTMLSelectElement).options).map((o) => o.value));
  expect(values.length, `${id} offers at least two options`).toBeGreaterThanOrEqual(2);
  const other = values.find((v) => v !== String(current));
  if (other === undefined) throw new Error(`${id}: no other option`);
  await setSelect(page, id, other);
}

/** Probe: model hash (section 6.2, VP1 "model"). */
const MODEL: Step[] = [
  { id: "regions", change: num("regions", 5) },
  { id: "mask-preset", change: pick("mask-preset", "chain", "hub") },
  { id: "delay-model", change: pick("delay-model", "none", "lag") },
  { id: "signal-scale", change: mul("signal-scale", 2) },
  { id: "variant", change: pick("variant", "reduced", "full") },
  { id: "idealised", change: flip("idealised") },
  { id: "isolation", change: numOr("isolation", 0.5, 0.8) },
  { id: "mass", change: mul("mass", 2) },
  { id: "time-scale", change: numOr("time-scale", 4, 2) },
  { id: "metres-per-volt", change: mul("metres-per-volt", 2) },
  { id: "gravity", change: flip("gravity") },
  { id: "stick-diameter", change: mul("stick-diameter", 1.5) },
  { id: "stick-scale-suspension", change: mul("stick-scale-suspension", 1.5) },
  { id: "stick-scale-intrinsic", change: mul("stick-scale-intrinsic", 1.5) },
  { id: "stick-scale-extrinsic", change: mul("stick-scale-extrinsic", 1.5) },
  { id: "stick-length", change: mul("stick-length", 1.2) },
  { id: "material", change: (page, s) => selectOther(page, "material", s.material) },
  {
    id: "follower-bandwidth",
    pre: (page) => setToggle(page, "follower-ideal", false),
    touches: ["follower-ideal"],
    change: numOr("follower-bandwidth", 200, 400),
  },
  { id: "follower-ideal", change: flip("follower-ideal") },
  { id: "tol-diameter", change: numOr("tol-diameter", 1, 0.5) },
  { id: "tol-mass", change: numOr("tol-mass", 1, 0.5) },
  { id: "tol-damper", change: numOr("tol-damper", 1, 0.5) },
  {
    id: "tol-seed",
    pre: (page) => setNumber(page, "tol-diameter", 1),
    touches: ["tol-diameter"],
    change: (page, s) => setNumber(page, "tol-seed", (s["tol-seed"] as number) + 1),
  },
  { id: "rig-drive-level", change: mul("rig-drive-level", 2) },
];

/** Probe: measured hash after btn-measure (VP1 "measured"); rig-auto-measure is handled on its own. */
const MEASURED: Step[] = [
  { id: "rig-duration", change: mul("rig-duration", 0.5) },
  { id: "rig-fs", change: (page, s) => selectOther(page, "rig-fs", s["rig-fs"]) },
  { id: "rig-sensor-noise", change: (page, s) => setNumber(page, "rig-sensor-noise", s["rig-sensor-noise"] === 0 ? 0.01 : round6((s["rig-sensor-noise"] as number) * 10)) },
  { id: "rig-estimator", change: pick("rig-estimator", "mar", "welch") },
  {
    id: "rig-mar-order",
    pre: (page) => setSelect(page, "rig-estimator", "mar"),
    touches: ["rig-estimator"],
    change: numOr("rig-mar-order", 4, 6),
  },
  { id: "rig-seed", change: (page, s) => setNumber(page, "rig-seed", (s["rig-seed"] as number) + 1) },
];
const MEASURED_AUTO = "rig-auto-measure";

/** Probe: scene view hash (VP1 "view"); anim-playing and anim-speed are probed through scene attributes. */
const VIEW: Step[] = [
  { id: "anim-source", change: pick("anim-source", "mode", "harmonic") },
  { id: "anim-freq", pre: (page) => setSelect(page, "anim-source", "harmonic"), touches: ["anim-source"], change: numOr("anim-freq", 20, 30) },
  {
    id: "anim-drive-region",
    pre: (page) => setSelect(page, "anim-source", "harmonic"),
    touches: ["anim-source"],
    change: (page) => setSelect(page, "anim-drive-region", { index: 1 }),
  },
  { id: "anim-mode", pre: (page) => setSelect(page, "anim-source", "mode"), touches: ["anim-source"], change: numOr("anim-mode", 1, 2) },
  { id: "exaggeration", change: numOr("exaggeration", 2, 3) },
  { id: "colour-by", change: pick("colour-by", "stress", "energy") },
  { id: "show-frame", change: flip("show-frame") },
  { id: "show-signal-paths", change: flip("show-signal-paths") },
  { id: "show-labels", change: flip("show-labels") },
];
const VIEW_SCENE_ATTR = ["anim-playing", "anim-speed"];

test.describe("VP1 every control changes the model or the view (V1)", () => {
  test("model controls change data-model-hash", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    const start = await startValues(page);
    for (const step of MODEL) {
      if (step.pre) {
        await step.pre(page, start);
        await waitIdle(page);
      }
      await waitIdle(page);
      const before = await stableRead(() => modelHash(page));
      const knobsBefore = await attr(page, "app", "data-knobs");
      await step.change(page, start);
      await soft.poll(() => modelHash(page), { timeout: 60_000, message: `${step.id} changes data-model-hash` }).not.toBe(before);
      if (step.id === "regions") {
        await soft.poll(() => attr(page, "app", "data-knobs"), { timeout: 60_000, message: "regions changes data-knobs" }).not.toBe(knobsBefore);
      }
      await resetControls(page, [step.id, ...(step.touches ?? [])], start);
    }
  });

  test("rig controls change the measured spectra", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    await openTab(page, "spectra");
    const start = await startValues(page);
    for (const step of MEASURED) {
      if (step.pre) {
        await step.pre(page, start);
        await waitIdle(page);
      }
      const before = await measureNow(page);
      await step.change(page, start);
      await waitIdle(page);
      const after = await measureNow(page);
      soft(after, `${step.id} changes data-measured-hash`).not.toBe(before);
      await resetControls(page, [step.id, ...(step.touches ?? [])], start);
    }
    // rig-auto-measure: on, then rig-seed + 1 changes the measured hash with no click
    await measureNow(page);
    await setToggle(page, MEASURED_AUTO, true);
    await waitIdle(page);
    await waitLabIdle(page);
    const before = await stableRead(() => measuredHash(page));
    await setNumber(page, "rig-seed", (start["rig-seed"] as number) + 1);
    await soft.poll(() => measuredHash(page), { timeout: 60_000, message: "rig-auto-measure measures after a change" }).not.toBe(before);
    await resetControls(page, [MEASURED_AUTO, "rig-seed"], start);
  });

  test("view controls change the 3D view", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    const start = await startValues(page);
    for (const step of VIEW) {
      if (step.pre) {
        await step.pre(page, start);
        await waitIdle(page);
      }
      await waitIdle(page);
      const before = await stableRead(() => viewHash(page));
      await step.change(page, start);
      await soft.poll(() => viewHash(page), { timeout: 60_000, message: `${step.id} changes data-view-hash` }).not.toBe(before);
      if (step.id === "colour-by") {
        await soft.poll(async () => ((await page.getByTestId("legend-title").textContent()) ?? "").toLowerCase(), { timeout: 60_000, message: "legend title names stress" }).toContain("stress");
      }
      await resetControls(page, [step.id, ...(step.touches ?? [])], start);
    }

    // anim-playing off: the scene stops
    await setToggle(page, "anim-playing", false);
    await soft.poll(() => attr(page, "scene", "data-playing"), { message: "anim-playing off sets data-playing false" }).toBe("false");
    const f1 = await attr(page, "scene", "data-frame");
    await page.waitForTimeout(500);
    const f2 = await attr(page, "scene", "data-frame");
    soft(f2, "data-frame stays put while paused").toBe(f1);
    await resetControls(page, ["anim-playing"], start);

    // anim-speed 3
    await setNumber(page, "anim-speed", 3);
    await soft.poll(() => attr(page, "scene", "data-cps"), { message: "anim-speed sets data-cps" }).toBe("3");
    await resetControls(page, ["anim-speed"], start);
  });

  test("spectra panel controls change the visible spectra plot", async ({ page }) => {
    test.setTimeout(300_000);
    await openApp(page);
    await openTab(page, "spectra");
    const probe = async () => {
      for (const id of ["plot-spectra-mag", "plot-spectra-coh"]) {
        const el = page.getByTestId(id);
        if ((await el.count()) > 0 && (await el.isVisible())) {
          return `${id}|${await el.getAttribute("data-hash")}|${await el.getAttribute("data-series")}`;
        }
      }
      return "no visible spectra plot";
    };
    const selValue = (id: string) => page.getByTestId(id).inputValue();
    const steps: { name: string; change: () => Promise<void>; reset: () => Promise<void> }[] = [];
    const q0 = await selValue("spectra-quantity");
    const r0 = await selValue("spectra-row");
    const c0 = await selValue("spectra-col");
    for (const q of ["transfer", "coherence"]) {
      steps.push({ name: `spectra-quantity ${q}`, change: async () => void (await page.getByTestId("spectra-quantity").selectOption(q)), reset: async () => void (await page.getByTestId("spectra-quantity").selectOption(q0)) });
    }
    steps.push({ name: "spectra-row 1", change: async () => void (await page.getByTestId("spectra-row").selectOption({ index: 1 })), reset: async () => void (await page.getByTestId("spectra-row").selectOption(r0)) });
    steps.push({ name: "spectra-col 1", change: async () => void (await page.getByTestId("spectra-col").selectOption({ index: 1 })), reset: async () => void (await page.getByTestId("spectra-col").selectOption(c0)) });
    for (const o of ["overlay-spm", "overlay-pure"]) {
      steps.push({ name: `${o} on`, change: () => setCheckbox(page, o, true), reset: () => setCheckbox(page, o, false) });
    }
    for (const s of steps) {
      await waitIdle(page);
      const before = await stableRead(probe);
      await s.change();
      await soft.poll(probe, { timeout: 60_000, message: `${s.name} changes the visible spectra plot` }).not.toBe(before);
      await s.reset();
    }
  });

  test("the four groups cover every id in CONTROL_IDS exactly once", () => {
    const covered = [...MODEL.map((s) => s.id), ...MEASURED.map((s) => s.id), MEASURED_AUTO, ...VIEW.map((s) => s.id), ...VIEW_SCENE_ATTR];
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort()).toEqual([...CONTROL_IDS].sort());
    expect(CONTROL_IDS.length).toBe(42);
  });
});
