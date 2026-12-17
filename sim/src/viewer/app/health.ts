// What the header and the panels may call healthy (docs/FINAL_REVIEW.md, section 4, items 1 and 4). Pure: no DOM,
// tested in Node.
// - The reduced variant (one resonator per region) does not carry the links between regions. Its two checks are
//   report-only (always ok), so "0 failed" must not read as "all met" for it. The between-region error is taken
//   from the machine's own check `reduced-fit-error-offdiag`, never typed in here.
// - A design that assembles but fails limit checks is not "ready": the status says how many checks failed.
import type { LimitCheck } from "../../contracts";
import { formatPct } from "../kit/format";

/** Ids of the reduced variant's report-only checks (src/machine/mapping/reduced/index.ts). */
export const REDUCED_CHECK_OVERALL = "reduced-fit-error";
export const REDUCED_CHECK_BETWEEN = "reduced-fit-error-offdiag";

export interface VariantInfo {
  /** The reduced variant is selected. */
  reduced: boolean;
  /** Relative transfer error on the between-region entries, from the machine's check; null until it is known. */
  betweenRegions: number | null;
  /** Relative transfer error over all entries, from the machine's check; null until it is known. */
  overall: number | null;
}

type MachineLike = { params: { variant: string }; checks: readonly LimitCheck[] };

/**
 * `variant` is the selected one (the state's, known at once); `machine` is the newest machine view, which may still
 * be the previous design's while it is recomputed: its figures are used only when it is a reduced machine too.
 */
export function variantInfo(variant: string, machine?: MachineLike): VariantInfo {
  if (variant !== "reduced") return { reduced: false, betweenRegions: null, overall: null };
  const fromMachine = machine && machine.params.variant === "reduced" ? machine.checks : [];
  const value = (id: string) => {
    const c = fromMachine.find((k) => k.id === id);
    return c && Number.isFinite(c.value) ? c.value : null;
  };
  return { reduced: true, betweenRegions: value(REDUCED_CHECK_BETWEEN), overall: value(REDUCED_CHECK_OVERALL) };
}

/** The between-region figure as text, or why it is missing. */
export function betweenText(info: VariantInfo): string {
  return info.betweenRegions === null ? "not reported yet" : formatPct(info.betweenRegions);
}

/** The lead of the reduced-variant statement. */
export const REDUCED_HEAD = "Reduced variant (one resonator per region): it does not carry the links between regions.";

/** What follows the lead: the live between-region figure and what the other figures do not say; "" for the full variant. */
export function reducedDetail(info: VariantInfo): string {
  if (!info.reduced) return "";
  const between =
    info.betweenRegions === null
      ? "The machine has not reported its between-region error yet."
      : `Error on the between-region paths: ${formatPct(info.betweenRegions)} (the machine's own check "${REDUCED_CHECK_BETWEEN}").`;
  return `${between} The overall error mostly reflects each region's own response, and the variant's checks are report-only, so "0 failed" does not mean it works.`;
}

/** The whole statement for the header and the spectra panel; "" for the full variant. */
export function reducedSentence(info: VariantInfo): string {
  return info.reduced ? `${REDUCED_HEAD} ${reducedDetail(info)}` : "";
}

export interface LimitsKpi {
  text: string;
  state: "ok" | "warn" | "fail";
  title: string;
}

/** The header's "Limits" read-out. "all met" only for the full variant with no failed check. */
export function limitsKpi(checks: readonly LimitCheck[], info: VariantInfo): LimitsKpi {
  const failed = checks.filter((c) => !c.ok);
  if (failed.length > 0) return { text: `${failed.length} failed`, state: "fail", title: failed.map((c) => c.message).join("\n") };
  if (info.reduced) {
    return {
      text: "0 failed, not judged",
      state: "warn",
      title: `No limit check failed, but the reduced variant's error checks are report-only. ${reducedSentence(info)}`,
    };
  }
  return { text: "0 failed, all met", state: "ok", title: `All ${checks.length} limit checks pass. Click for details.` };
}

export interface ReadyStatus {
  /** "ready" only when nothing qualifies the result; "warn" otherwise. */
  state: "ready" | "warn";
  text: string;
  title: string;
}

/** The header status once the page is idle and the design can be built. */
export function readyStatus(checks: readonly LimitCheck[], info: VariantInfo): ReadyStatus {
  const failed = checks.filter((c) => !c.ok).length;
  const parts: string[] = [];
  const titles: string[] = [];
  if (failed > 0) {
    parts.push(`Limits failed: ${failed} of ${checks.length} checks`);
    titles.push(`${failed} of ${checks.length} limit checks failed. The machine assembles, but it breaks a limit; see Physical data, Overview.`);
  }
  if (info.reduced) {
    parts.push(`Reduced variant: no links between regions (error ${betweenText(info)})`);
    titles.push(reducedSentence(info));
  }
  if (parts.length === 0) return { state: "ready", text: "ready", title: "ready" };
  return { state: "warn", text: parts.join("; "), title: titles.join(" ") };
}
