// Session files and the local-storage copy (docs/plans/viewer.md 3.1 and 4.12).
// Infinity (an ideal follower) is written as the string "Infinity" and read back.
import type { AppState } from "./types";
import { defaultView } from "./defaults";
import { validateTable } from "./tableOps";

export const SESSION_KEY = "stick-sim/session/v1";

function replacer(_key: string, v: unknown): unknown {
  if (typeof v === "number" && !Number.isFinite(v)) return Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity";
  return v;
}

/** Revives "Infinity" only for object properties, never for list entries (region names stay strings). */
function reviver(this: unknown, key: string, v: unknown): unknown {
  if (typeof v === "string" && !Array.isArray(this) && /\D/.test(key)) {
    if (v === "Infinity") return Infinity;
    if (v === "-Infinity") return -Infinity;
  }
  return v;
}

export function exportSession(state: AppState): string {
  return JSON.stringify({ format: "stick-sim/session", version: 1, state }, replacer, 2);
}

function isObject(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

export function importSession(text: string): { ok: true; state: AppState } | { ok: false; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text, reviver);
  } catch (e) {
    return { ok: false, errors: [`The file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (!isObject(parsed) || parsed.format !== "stick-sim/session") return { ok: false, errors: ["Not a stick-sim session file."] };
  if (parsed.version !== 1) return { ok: false, errors: [`Unsupported session version ${String(parsed.version)}.`] };
  const s = parsed.state;
  if (!isObject(s) || s.schema !== 1) return { ok: false, errors: ["The session has no state of schema 1."] };
  const errors: string[] = [];
  const t = validateTable(s.table);
  if (!t.ok) errors.push(...t.errors.map((m) => `table: ${m}`));
  for (const k of ["tableMeta", "design", "rig", "view"]) if (!isObject(s[k])) errors.push(`${k} is missing.`);
  if (errors.length) return { ok: false, errors };
  const view = { ...defaultView(), ...(s.view as object) } as AppState["view"];
  const state: AppState = { ...(s as unknown as AppState), view };
  return { ok: true, state };
}
