import { describe, expect, it } from "vitest";
import type { Report, Scenario } from "../../contracts";
import { ReportBuilder } from "./builder";
import type { CliApi, CliIo } from "./cliCore";
import { runCli } from "./cliCore";

const SCENARIOS: Scenario[] = [
  { id: "one", title: "One", description: "", cost: "instant" },
  { id: "two", title: "Two", description: "", cost: "seconds" },
  { id: "three", title: "Three", description: "", cost: "minutes" },
];

/** Fake API: scenario `id` passes unless it is in `failing`; `throwing` ids reject. */
function fakeApi(failing: string[] = [], throwing: string[] = []): CliApi & { calls: { id: string; seed?: number; smoke?: boolean }[] } {
  const calls: { id: string; seed?: number; smoke?: boolean }[] = [];
  return {
    scenarios: SCENARIOS,
    calls,
    async run(id, opts): Promise<Report> {
      calls.push({ id, seed: opts?.seed, smoke: opts?.smoke });
      if (throwing.includes(id)) throw new Error(`boom in ${id}`);
      const sc = SCENARIOS.find((s) => s.id === id);
      if (!sc) throw new Error(`unknown ${id}`);
      for (let k = 0; k <= 20; k++) opts?.onProgress?.(k / 20, `step ${k}`);
      return new ReportBuilder(sc, { smoke: opts?.smoke })
        .metric(`${id}.v`, "v", failing.includes(id) ? 1 : 0, "", { op: "<=", value: 0.5 })
        .build(0.01);
    },
  };
}

function memIo(): CliIo & { files: Map<string, string>; dirs: string[]; logs: string[]; errors: string[] } {
  const files = new Map<string, string>();
  const dirs: string[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    files,
    dirs,
    logs,
    errors,
    mkdirp: (d) => void dirs.push(d),
    writeFile: (p, t) => void files.set(p, t),
    log: (l) => void logs.push(l),
    error: (l) => void errors.push(l),
  };
}

describe("runCli", () => {
  it("--list prints every id and exits 0 without running anything", async () => {
    const api = fakeApi();
    const io = memIo();
    expect(await runCli(["--list"], api, io)).toBe(0);
    for (const s of SCENARIOS) expect(io.logs.some((l) => l.startsWith(s.id))).toBe(true);
    expect(api.calls).toEqual([]);
    expect(io.files.size).toBe(0);
  });

  it("one scenario writes <out>/<id>.json and .md, passes seed and smoke, exits 0", async () => {
    const api = fakeApi();
    const io = memIo();
    expect(await runCli(["two", "--seed", "7", "--out", "rep/", "--smoke"], api, io)).toBe(0);
    expect([...io.files.keys()].sort()).toEqual(["rep/two.json", "rep/two.md"]);
    expect(io.dirs).toEqual(["rep/"]);
    expect(api.calls).toEqual([{ id: "two", seed: 7, smoke: true }]);
    const doc = JSON.parse(io.files.get("rep/two.json") as string);
    expect(doc).toMatchObject({ schema: 1, seed: 7, smoke: true, command: "lab two --seed 7 --out rep/ --smoke" });
    expect(doc.reports[0].scenario).toBe("two");
    // one line per progress change of at least 10%: 0, 0.1, ..., 1 → 11 lines, plus one result line
    expect(io.logs.filter((l) => l.startsWith("[two]")).length).toBe(12);
  });

  it("defaults: seed 1, out lab-reports", async () => {
    const api = fakeApi();
    const io = memIo();
    expect(await runCli(["one"], api, io)).toBe(0);
    expect(api.calls[0]).toEqual({ id: "one", seed: 1, smoke: false });
    expect([...io.files.keys()].sort()).toEqual(["lab-reports/one.json", "lab-reports/one.md"]);
  });

  it("all writes 2 * count + 2 files and exits 1 when one report fails", async () => {
    const api = fakeApi(["two"]);
    const io = memIo();
    expect(await runCli(["all", "--out", "o"], api, io)).toBe(1);
    expect(io.files.size).toBe(2 * SCENARIOS.length + 2);
    expect(io.files.has("o/all.json")).toBe(true);
    expect(io.files.has("o/all.md")).toBe(true);
    expect(JSON.parse(io.files.get("o/all.json") as string).reports.map((r: Report) => r.scenario)).toEqual(["one", "two", "three"]);
    expect(api.calls.map((c) => c.id)).toEqual(["one", "two", "three"]);
  });

  it("exits 2 for an unknown id (listing the ids) and for usage errors", async () => {
    const io = memIo();
    expect(await runCli(["nope"], fakeApi(), io)).toBe(2);
    expect(io.errors.join("\n")).toContain("one, two, three");
    for (const argv of [[], ["one", "two"], ["one", "--seed"], ["one", "--seed", "-1"], ["one", "--seed", "1.5"], ["one", "--bogus"], ["one", "--out"], ["--list", "one"]])
      expect(await runCli(argv, fakeApi(), memIo()), argv.join(" ")).toBe(2);
  });

  it("a scenario that throws is reported and gives exit code 1; the others still run", async () => {
    const api = fakeApi([], ["one"]);
    const io = memIo();
    expect(await runCli(["all", "--out", "o"], api, io)).toBe(1);
    expect(io.errors.some((e) => e.includes("boom in one"))).toBe(true);
    expect(io.files.has("o/two.json")).toBe(true);
    expect(io.files.has("o/one.json")).toBe(false);
    expect(JSON.parse(io.files.get("o/all.json") as string).reports.length).toBe(2);
  });
});
