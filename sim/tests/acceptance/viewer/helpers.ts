// Helpers for the Playwright acceptance specs of review unit "viewer" (docs/plans/viewer.md section 6).
// The specs drive the app only through data-testid attributes and window.__viewer.
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

/** What the specs use of window.__viewer (section 3.11). Kept structural on purpose. */
export interface ViewerDebugLike {
  backend: string;
  getState(): {
    table: { A: number[][][]; delayModel: string; regions: string[] };
    view: { anim: { modeIndex: number; source: string } };
  } & Record<string, unknown>;
  setControl(id: string, shown: number | string | boolean): void;
  results(key: string): unknown;
  latency: { last: { rev: number; controlId: string; ms: number } | null; samples: { rev: number; controlId: string; ms: number }[] };
  scene(): Record<string, unknown>;
  idle(): Promise<void>;
}

export const APP = '[data-testid="app"]';

export function sel(testid: string): string {
  return `[data-testid="${testid}"]`;
}

/**
 * Go to `/?reset&` + query and wait until the app is ready and idle (90 s).
 * Returns the console errors and page errors collected from before navigation on.
 */
export async function openApp(page: Page, query = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`/?reset&${query}`);
  await page.waitForSelector(`${APP}[data-ready="true"][data-busy="false"]`, { timeout: 90_000 });
  return errors;
}

export async function waitIdle(page: Page, timeout = 120_000): Promise<void> {
  await page.waitForSelector(`${APP}[data-busy="false"]`, { timeout });
}

export async function waitLabIdle(page: Page, timeout = 300_000): Promise<void> {
  await page.waitForSelector(`${APP}[data-lab-busy="false"]`, { timeout });
}

/**
 * Expand every collapsed control folder that holds `testid` (the Tolerance and Rig folders start collapsed,
 * section 3.8, and Tweakpane hides a collapsed folder's rows with display: none). Changes no model value.
 */
export async function reveal(page: Page, testid: string): Promise<void> {
  const el = page.getByTestId(testid);
  await el.waitFor({ state: "attached" });
  await el.evaluate((node) => {
    const folders: Element[] = [];
    for (let e: Element | null = node.parentElement; e; e = e.parentElement) {
      if (e.classList.contains("tp-fldv") && !e.classList.contains("tp-fldv-expanded")) folders.push(e);
    }
    for (const f of folders.reverse()) {
      const button = Array.from(f.children).find((c) => c.classList.contains("tp-fldv_b"));
      if (button instanceof HTMLElement) button.click();
    }
  });
  await el.scrollIntoViewIfNeeded();
}

export async function setNumber(page: Page, id: string, shown: number): Promise<void> {
  const el = page.getByTestId(`ctl-${id}`);
  await reveal(page, `ctl-${id}`);
  await el.fill(String(shown));
  await el.dispatchEvent("change");
}

export async function setSelect(page: Page, id: string, value: string | { index: number }): Promise<void> {
  const el = page.getByTestId(`ctl-${id}`);
  await reveal(page, `ctl-${id}`);
  await el.selectOption(value);
}

export async function setToggle(page: Page, id: string, on: boolean): Promise<void> {
  await page.getByTestId(`ctl-${id}`).evaluate((el, want) => {
    const input = el as HTMLInputElement;
    if (input.checked !== want) input.click();
  }, on);
}

/** Sets any checkbox by test id (not only controls) the same way as setToggle. */
export async function setCheckbox(page: Page, testid: string, on: boolean): Promise<void> {
  await page.getByTestId(testid).evaluate((el, want) => {
    const input = el as HTMLInputElement;
    if (input.checked !== want) input.click();
  }, on);
}

/** Mouse down at 30 % (or 70 % if the target is within 5 % of 30 %), move to `fraction` in 8 steps, mouse up. */
export async function dragSlider(page: Page, id: string, fraction: number): Promise<void> {
  const slider = page.getByTestId(`ctl-${id}-slider`);
  await reveal(page, `ctl-${id}-slider`);
  const box = await slider.boundingBox();
  if (!box) throw new Error(`ctl-${id}-slider has no box`);
  const start = Math.abs(fraction - 0.3) <= 0.05 ? 0.7 : 0.3;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + start * box.width, y);
  await page.mouse.down();
  await page.mouse.move(box.x + fraction * box.width, y, { steps: 8 });
  await page.mouse.up();
}

export async function attr(page: Page, testid: string, name: string): Promise<string | null> {
  return page.getByTestId(testid).getAttribute(name);
}

export async function modelHash(page: Page): Promise<string | null> {
  return attr(page, "app", "data-model-hash");
}

export async function viewHash(page: Page): Promise<string | null> {
  return attr(page, "scene", "data-view-hash");
}

export async function measuredHash(page: Page): Promise<string | null> {
  return attr(page, "app", "data-measured-hash");
}

/** Read, act, then poll the reading until it differs from the first value (60 s). */
export async function expectChanged<T>(read: () => Promise<T>, action: () => Promise<void>, message?: string, timeout = 60_000): Promise<void> {
  const before = await read();
  await action();
  await expect.poll(read, { timeout, message }).not.toEqual(before);
}

/** Read until two readings 500 ms apart agree (at most 30 s); returns that reading. */
export async function stableRead<T>(read: () => Promise<T>, timeout = 30_000): Promise<T> {
  const t0 = Date.now();
  let prev = await read();
  for (;;) {
    await new Promise((r) => setTimeout(r, 500));
    const cur = await read();
    if (JSON.stringify(cur) === JSON.stringify(prev) || Date.now() - t0 > timeout) return cur;
    prev = cur;
  }
}

export async function viewerState(page: Page): Promise<ReturnType<ViewerDebugLike["getState"]>> {
  return page.evaluate(() => (window as unknown as { __viewer: ViewerDebugLike }).__viewer.getState());
}

export async function viewerResult<T>(page: Page, key: string): Promise<T | undefined> {
  return page.evaluate((k) => (window as unknown as { __viewer: ViewerDebugLike }).__viewer.results(k), key) as Promise<T | undefined>;
}

export async function latencyLast(page: Page): Promise<{ rev: number; controlId: string; ms: number } | null> {
  return page.evaluate(() => (window as unknown as { __viewer: ViewerDebugLike }).__viewer.latency.last);
}

/**
 * Click btn-measure and wait until that measurement has run (measure-status went to "running" and came back
 * to "done") and the lab worker is idle; returns data-measured-hash. A MutationObserver records every
 * status value, so a fast measurement cannot be missed.
 */
export async function measureNow(page: Page, timeout = 240_000): Promise<string | null> {
  await waitLabIdle(page, timeout);
  await page.evaluate(() => {
    const w = window as unknown as { __accMeasureSeen?: string[]; __accMeasureObs?: MutationObserver };
    w.__accMeasureObs?.disconnect();
    const seen: string[] = [];
    w.__accMeasureSeen = seen;
    const status = document.querySelector('[data-testid="measure-status"]');
    if (!status) throw new Error("measure-status is missing");
    const obs = new MutationObserver(() => seen.push(status.getAttribute("data-status") ?? ""));
    obs.observe(status, { attributes: true, attributeFilter: ["data-status"] });
    w.__accMeasureObs = obs;
  });
  await page.getByTestId("btn-measure").click();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const w = window as unknown as { __accMeasureSeen?: string[] };
          const seen = w.__accMeasureSeen ?? [];
          const now = document.querySelector('[data-testid="measure-status"]')?.getAttribute("data-status");
          return seen.includes("running") && (now === "done" || now === "error") ? now : "pending";
        }),
      { timeout, message: "the measurement ran and finished" },
    )
    .toBe("done");
  await waitLabIdle(page, timeout);
  await expect.poll(() => measuredHash(page), { message: "data-measured-hash is set" }).toBeTruthy();
  return measuredHash(page);
}

/** The first number in a text, or NaN. */
export function firstNumber(text: string | null): number {
  const m = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i.exec(text ?? "");
  return m ? Number(m[0]) : NaN;
}

/** Ids of the dock tabs present (`tab-<id>`). */
export async function dockTabs(page: Page): Promise<string[]> {
  const ids = await page.locator('[data-testid^="tab-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid") ?? ""));
  return ids.map((t) => t.slice("tab-".length)).filter((t) => t.length > 0);
}

export async function openTab(page: Page, id: string): Promise<void> {
  await page.getByTestId(`tab-${id}`).click();
  await expect(page.getByTestId(`panel-${id}`)).toBeVisible();
}
