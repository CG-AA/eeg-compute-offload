// Entry point (docs/plans/viewer.md 3.6). `?demo` opens the component sheet; otherwise the app.
import type { BackendKind } from "./worker/backend";

const DEMO = import.meta.glob<{ startDemo?: (root: HTMLElement) => void }>("./demo/demo.ts");

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const root = document.getElementById("app");
  if (!root) throw new Error("index.html has no #app element.");
  if (params.has("demo")) {
    const load = DEMO["./demo/demo.ts"];
    const mod = load ? await load() : null;
    if (mod?.startDemo) {
      mod.startDemo(root);
      return;
    }
    root.textContent = "The component sheet is not part of this build.";
    return;
  }
  const b = params.get("backend");
  const backend: BackendKind | "auto" = b === "mock" || b === "real" ? b : "auto";
  const { startApp } = await import("./app/app");
  await startApp(root, { backend });
}

void main().catch((e: unknown) => {
  const root = document.getElementById("app");
  if (root) {
    root.setAttribute("data-error", e instanceof Error ? e.message : String(e));
    root.textContent = `The viewer failed to start: ${e instanceof Error ? e.message : String(e)}`;
  }
  console.error(e);
});
