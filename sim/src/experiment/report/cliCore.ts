// Command-line core of `npm run lab`, free of Node built-ins (the file system comes in through CliIo).
// See docs/plans/experiment.md, section 3.3.
import type { Report, Scenario } from "../../contracts";
import { renderJson, renderMarkdown, statusOf } from "./render";

export interface CliIo {
  mkdirp(dir: string): void;
  writeFile(path: string, text: string): void;
  log(line: string): void;
  error(line: string): void;
}

export interface CliApi {
  readonly scenarios: readonly Scenario[];
  run(id: string, opts?: { seed?: number; smoke?: boolean; onProgress?: (fraction: number, note: string) => void }): Promise<Report>;
}

export const USAGE = "usage: lab <scenario-id | all> [--seed N] [--out DIR] [--smoke]\n       lab --list";

interface Parsed {
  list: boolean;
  target?: string;
  seed: number;
  out: string;
  smoke: boolean;
}

class UsageError extends Error {}

function parse(argv: readonly string[]): Parsed {
  const p: Parsed = { list: false, seed: 1, out: "lab-reports", smoke: false };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") p.list = true;
    else if (a === "--smoke") p.smoke = true;
    else if (a === "--seed" || a.startsWith("--seed=")) {
      const v = a === "--seed" ? argv[++i] : a.slice("--seed=".length);
      if (v === undefined || !/^\d+$/.test(v)) throw new UsageError(`--seed needs a non-negative integer, got '${v ?? ""}'`);
      p.seed = Number(v);
      if (!Number.isSafeInteger(p.seed)) throw new UsageError(`--seed is too large: ${v}`);
    } else if (a === "--out" || a.startsWith("--out=")) {
      const v = a === "--out" ? argv[++i] : a.slice("--out=".length);
      if (v === undefined || v.length === 0 || v.startsWith("--")) throw new UsageError("--out needs a directory");
      p.out = v;
    } else if (a.startsWith("-")) throw new UsageError(`unknown option '${a}'`);
    else positional.push(a);
  }
  if (p.list) {
    if (positional.length) throw new UsageError("--list takes no scenario");
    return p;
  }
  if (positional.length !== 1) throw new UsageError(positional.length ? `one scenario id or 'all' expected, got ${positional.length}` : "a scenario id or 'all' is needed");
  p.target = positional[0];
  return p;
}

function join(dir: string, name: string): string {
  const d = dir.replace(/[\\/]+$/, "");
  return d.length ? `${d}/${name}` : name;
}

/**
 * `lab <scenario-id | all> [--seed N] [--out DIR] [--smoke]` and `lab --list`.
 * Resolves to the exit code: 0 if no report has pass === false; 1 if one has (or a scenario threw);
 * 2 for a usage error or an unknown id (the message lists the ids).
 */
export async function runCli(argv: readonly string[], api: CliApi, io: CliIo): Promise<number> {
  let p: Parsed;
  try {
    p = parse(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    io.error(`lab: ${e.message}`);
    io.error(USAGE);
    return 2;
  }
  const ids = api.scenarios.map((s) => s.id);
  if (p.list) {
    for (const s of api.scenarios) io.log(`${s.id}\t${s.cost}\t${s.title}`);
    return 0;
  }
  const targetId = p.target as string;
  if (targetId !== "all" && !ids.includes(targetId)) {
    io.error(`lab: unknown scenario '${targetId}'. Known: ${ids.join(", ")}, all`);
    io.error(USAGE);
    return 2;
  }
  const command = ["lab", ...argv].join(" ");
  const meta = { command, seed: p.seed, smoke: p.smoke };
  const runIds = targetId === "all" ? ids : [targetId];
  io.mkdirp(p.out);

  const reports: Report[] = [];
  let failed = false;
  for (const id of runIds) {
    let last = -Infinity;
    const onProgress = (fraction: number, note: string): void => {
      // 1e-9: 0.3 - 0.2 is 0.09999999999999998 in floating point
      if (Math.abs(fraction - last) >= 0.1 - 1e-9 || (fraction === 1 && last !== 1)) {
        last = fraction;
        io.log(`[${id}] ${Math.round(fraction * 100)}% ${note}`);
      }
    };
    let rep: Report;
    try {
      rep = await api.run(id, { seed: p.seed, smoke: p.smoke, onProgress });
    } catch (e) {
      failed = true;
      io.error(`[${id}] ERROR: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    reports.push(rep);
    io.writeFile(join(p.out, `${id}.json`), renderJson([rep], meta));
    io.writeFile(join(p.out, `${id}.md`), renderMarkdown([rep], meta));
    if (rep.pass === false) failed = true;
    io.log(`[${id}] ${statusOf(rep)} in ${rep.seconds.toFixed(1)} s`);
  }
  if (targetId === "all") {
    io.writeFile(join(p.out, "all.json"), renderJson(reports, meta));
    io.writeFile(join(p.out, "all.md"), renderMarkdown(reports, meta));
  }
  return failed ? 1 : 0;
}
