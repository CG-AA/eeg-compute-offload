// JSON and Markdown renderings of lab reports. See docs/plans/experiment.md, section 3.3.
import type { Metric, Report } from "../../contracts";
import { DISCLAIMER } from "./builder";

export interface LabMeta {
  command: string;
  seed: number;
  smoke: boolean;
}

export function renderJson(reports: readonly Report[], meta: LabMeta): string {
  return JSON.stringify(
    { schema: 1, generator: "stick-machine-sim lab", command: meta.command, seed: meta.seed, smoke: meta.smoke, disclaimer: DISCLAIMER, reports },
    null,
    2,
  );
}

/** A number rounded to 4 significant digits, without trailing zeros; integers below 1e6 in full. */
export function formatValue(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (Number.isInteger(v) && Math.abs(v) < 1e6) return String(v);
  return String(Number(v.toPrecision(4)));
}

/** Text safe inside a Markdown table cell. */
function cell(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function statusOf(r: Report): "PASS" | "FAIL" | "report only" {
  return r.pass === true ? "PASS" : r.pass === false ? "FAIL" : "report only";
}

function metricRow(m: Metric): string {
  const thr = m.threshold ? `${m.threshold.op} ${formatValue(m.threshold.value)}` : "";
  const pass = m.pass === undefined ? "" : m.pass ? "yes" : "no";
  return `| ${cell(m.id)} | ${cell(m.label)} | ${formatValue(m.value)} | ${cell(m.unit)} | ${thr} | ${pass} |`;
}

/**
 * `# Lab report`, the disclaimer as a block quote, a summary table (scenario id, title, PASS / FAIL /
 * report only, seconds), then one `## <title>` section per report with its metric table, its notes and
 * the ids and lengths of its series.
 */
export function renderMarkdown(reports: readonly Report[], meta: LabMeta): string {
  const out: string[] = [];
  out.push("# Lab report", "");
  out.push(`> ${DISCLAIMER}`, "");
  out.push(`Command: \`${meta.command}\` · seed ${meta.seed}${meta.smoke ? " · smoke run (not judged)" : ""}`, "");
  out.push("| Scenario | Title | Result | Seconds |", "|---|---|---|---|");
  for (const r of reports) out.push(`| ${cell(r.scenario)} | ${cell(r.title)} | ${statusOf(r)} | ${r.seconds.toFixed(1)} |`);
  out.push("");
  for (const r of reports) {
    out.push(`## ${r.title}`, "");
    out.push(`Scenario \`${r.scenario}\`: **${statusOf(r)}** in ${r.seconds.toFixed(1)} s.`, "");
    if (r.metrics.length) {
      out.push("| Metric | Label | Value | Unit | Threshold | Pass |", "|---|---|---|---|---|---|");
      for (const m of r.metrics) out.push(metricRow(m));
      out.push("");
    } else out.push("No metrics.", "");
    if (r.notes.length) {
      out.push("Notes:", "");
      for (const n of r.notes) out.push(`- ${n.replace(/\r?\n/g, " ")}`);
      out.push("");
    }
    if (r.series.length) {
      out.push("Series:", "");
      for (const s of r.series) out.push(`- \`${s.id}\` (${s.x.length} points)`);
      out.push("");
    }
  }
  return out.join("\n");
}
