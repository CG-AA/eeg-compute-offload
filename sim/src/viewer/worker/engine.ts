// The compute engine (docs/plans/viewer.md 3.4 and 4.7). Runs inside a worker, or in Node for tests.
// It decides what to recompute by comparing cache keys; the page always sends the whole input.
import type { Contraption, CTensor, Csd, DcmTable, DesignParams, FitOptions, Mode, Plant, RequiredDynamics } from "../../contracts";
import { PAPER_FREQS_HZ } from "../../contracts";
import { applyGainPreset, machineDelayModel, parseKnobId } from "../state/tableOps";
import type { Backend, GeomKey } from "./backend";
import { BUILDABLE, allZero, buildBlockOf } from "./buildBlock";
import { makeDrive } from "./drive";
import { fitNoiseFor } from "./fitNoise";
import { relFrobenius, stableKey, toCArr } from "./numeric";
import type {
  AnimView,
  DefaultsView,
  FitSpec,
  FitView,
  FromWorker,
  GapView,
  JobResult,
  LabInput,
  LiveInput,
  LivePipeline,
  MachineView,
  MeasuredView,
  ModesView,
  PartView,
  PhysicalView,
  SpectraSet,
  SpectraView,
  SpmView,
  StageName,
  StagePayloads,
  SweepSpec,
  SweepView,
  ToWorker,
  TraceSpec,
  TraceView,
} from "./protocol";

export interface EngineOptions {
  now?: () => number;
  yieldFn?: () => Promise<void>;
  /**
   * Grace period [ms] after posting new spectra, before the first secondary stage starts (default 0). The
   * secondary stages cannot be interrupted, so an input that the page sends on receiving the spectra (the newest
   * slider position of a drag) would otherwise wait for them. A newer live input ends the wait at once.
   */
  graceMs?: number;
  /**
   * Which live stages this engine runs (default "all"). The page may split the live pipeline over two workers:
   * "spectra" runs steps 1 to 3 and settles right after the spectra, so a new slider position never waits for the
   * secondary stages; "secondary" runs steps 1 and 2 and then the stages machine to gap, without posting spectra.
   */
  pipeline?: LivePipeline;
}

/** The grace period the worker script uses (V2: keeps the post-spectra stages out of a drag's way). */
export const LIVE_GRACE_MS = 50;

const FREQS = Float64Array.from(PAPER_FREQS_HZ);
/** A recovered knob this close to its min or max counts as stopped by the bound. */
const BOUND_TOL = 1e-6;
const GEOM_KEYS: readonly GeomKey[] = ["diameter", "length", "mass", "stiffness", "damping", "gain"];

/** A MessageChannel round trip: lets queued messages arrive without the 4 ms timer clamp. */
function defaultYield(): Promise<void> {
  if (typeof MessageChannel === "undefined") return new Promise((r) => setTimeout(r, 0));
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      ch.port2.close();
      resolve();
    };
    ch.port2.postMessage(null);
  });
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Every distinct ArrayBuffer under `x` (payloads built here hold only fresh copies). */
function transferables(x: unknown, out = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (x === null || typeof x !== "object") return [...out];
  if (ArrayBuffer.isView(x)) {
    if (x.buffer instanceof ArrayBuffer) out.add(x.buffer);
    return [...out];
  }
  if (Array.isArray(x)) for (const v of x) transferables(v, out);
  else for (const v of Object.values(x)) transferables(v, out);
  return [...out];
}

function f32(a: ArrayLike<number>): Float32Array {
  return Float32Array.from(a);
}

interface RefEntry {
  key: string;
  plant: Plant;
  kv: Float64Array;
  T: CTensor | null;
  S: Csd | null;
}
interface DynEntry {
  key: string; // stableKey(machineTable)
  dyn: RequiredDynamics;
  reduced: string;
}
interface CompEntry {
  key: string;
  c: Contraption;
  plant: Plant;
  /** The machine could not be assembled: its plant is the zero stand-in (every transfer zero). */
  zero: boolean;
}
interface MachEntry {
  key: string;
  T: CTensor | null;
  S: Csd;
}

type Stage = { [S in StageName]: { stage: S; payload: StagePayloads[S] } }[StageName];

export class Engine {
  private readonly now: () => number;
  private readonly yieldFn: () => Promise<void>;
  private queue: ToWorker[] = [];
  private running = false;
  private idleWaiters: (() => void)[] = [];

  private ref: RefEntry | null = null;
  private dyn: DynEntry | null = null;
  private comp: CompEntry | null = null;
  private mach: MachEntry | null = null;
  private modesCache: { key: string; modes: Mode[] } | null = null;
  private posted: Partial<Record<StageName, string>> = {};
  private readonly graceMs: number;
  private readonly pipeline: LivePipeline;
  private graceWake: (() => void) | null = null;

  constructor(
    private readonly backend: Backend,
    private readonly post: (msg: FromWorker, transfer?: Transferable[]) => void,
    opts?: EngineOptions,
  ) {
    this.now = opts?.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this.yieldFn = opts?.yieldFn ?? defaultYield;
    this.graceMs = Math.max(0, opts?.graceMs ?? 0);
    this.pipeline = opts?.pipeline ?? "all";
  }

  /** Never throws. Every failure leaves as { t: "error" }. */
  handle(msg: ToWorker): void {
    try {
      if (msg.t === "init") return;
      if (msg.t === "live") {
        // an older live input that has not started is dropped: only the newest runs
        const old = this.queue.filter((m) => m.t === "live");
        this.queue = this.queue.filter((m) => m.t !== "live");
        for (const m of old) this.send({ t: "settled", id: m.id, outcome: "superseded", totalMs: 0 });
      }
      this.queue.push(msg);
      if (msg.t === "live") this.graceWake?.();
      void this.pump();
    } catch (e) {
      if ("id" in msg) this.send({ t: "error", id: msg.id, message: message(e) });
    }
  }

  /** Resolves when nothing is running or queued. For tests. */
  idle(): Promise<void> {
    if (!this.running && this.queue.length === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private send(msg: FromWorker, transfer?: Transferable[]): void {
    try {
      this.post(msg, transfer);
    } catch (e) {
      // a payload that cannot be cloned: report it instead of dying
      if ("id" in msg && typeof msg.id === "number" && msg.t !== "error") this.post({ t: "error", id: msg.id, message: `could not send ${msg.t}: ${message(e)}` });
    }
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const msg = this.queue.shift() as Exclude<ToWorker, { t: "init" }>;
        try {
          await this.run(msg);
        } catch (e) {
          this.send({ t: "error", id: msg.id, message: message(e) });
          if (msg.t === "live") this.send({ t: "settled", id: msg.id, outcome: "complete", totalMs: 0 });
        }
      }
    } finally {
      this.running = false;
      const w = this.idleWaiters;
      this.idleWaiters = [];
      for (const r of w) r();
    }
  }

  private result(id: number, result: JobResult, transfer = true): void {
    this.send({ t: "result", id, result }, transfer ? transferables(result.payload) : undefined);
  }

  private async run(msg: Exclude<ToWorker, { t: "init" }>): Promise<void> {
    const { target, machine, experiment } = this.backend;
    switch (msg.t) {
      case "defaults": {
        const payload: DefaultsView = {
          backend: this.backend.kind,
          table: target.defaultTable(),
          design: machine.defaultParams(),
          rig: experiment.defaultRig(),
          materials: structuredClone({ ...machine.materials }),
          scenarios: experiment.scenarios.map((s) => ({ id: s.id, title: s.title, description: s.description, cost: s.cost })),
          freqs: FREQS.slice(),
        };
        this.result(msg.id, { kind: "defaults", payload });
        return;
      }
      case "defaultTable":
        this.result(msg.id, { kind: "table", payload: target.defaultTable({ regions: msg.regions, preset: msg.preset, delayModel: msg.delayModel }) }, false);
        return;
      case "loadSpm": {
        const fit = target.loadSpmMat(msg.bytes);
        const view: SpmView = { table: structuredClone(fit.table) };
        if (fit.observed) view.observed = { freqs: Float64Array.from(fit.observed.freqs), csd: toCArr(fit.observed.data) };
        if (fit.fitted) view.fitted = { freqs: Float64Array.from(fit.fitted.freqs), csd: toCArr(fit.fitted.data) };
        if (fit.freeEnergy !== undefined) view.freeEnergy = fit.freeEnergy;
        this.result(msg.id, { kind: "spm", payload: view });
        return;
      }
      case "live":
        await this.runLive(msg.id, msg.input);
        return;
      case "measure":
        this.result(msg.id, { kind: "measure", payload: await this.measure(msg.input) });
        return;
      case "fit":
        this.result(msg.id, { kind: "fit", payload: await this.fit(msg.id, msg.input, msg.spec) });
        return;
      case "scenario": {
        let last: { fraction: number; note: string } | null = null;
        let lastPosted = -Infinity;
        let sentLast = true;
        const report = await experiment.run(msg.scenarioId, {
          seed: msg.seed,
          onProgress: (fraction, note) => {
            last = { fraction, note };
            sentLast = false;
            const t = this.now();
            if (t - lastPosted >= 100) {
              lastPosted = t;
              sentLast = true;
              this.send({ t: "progress", id: msg.id, fraction, note });
            }
          },
        });
        const l = last as { fraction: number; note: string } | null;
        if (l && !sentLast) this.send({ t: "progress", id: msg.id, fraction: l.fraction, note: l.note });
        this.result(msg.id, { kind: "scenario", payload: report }, false);
        return;
      }
      case "trace":
        this.result(msg.id, { kind: "trace", payload: this.trace(msg.input, msg.spec) });
        return;
      case "sweep":
        this.result(msg.id, { kind: "sweep", payload: this.sweep(msg.input, msg.spec) });
        return;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Shared steps 1 to 3

  private ensureRef(table: DcmTable, id?: number): { entry: RefEntry; ran: boolean } {
    const key = stableKey(table);
    if (this.ref && this.ref.key === key) return { entry: this.ref, ran: false };
    const plant = this.backend.target.referencePlant(table);
    const kv = Float64Array.from(plant.getKnobs());
    const T = plant.transfer ? plant.transfer(FREQS) : null;
    this.ref = { key, plant, kv, T, S: null };
    if (this.pipeline !== "secondary") this.knobCheck(table, plant, kv, id);
    return { entry: this.ref, ran: true };
  }

  private knobCheck(table: DcmTable, plant: Plant, kv: Float64Array, id?: number): void {
    const bad: string[] = [];
    plant.knobs.forEach((k, i) => {
      const cell = parseKnobId(k.id);
      if (!cell) return;
      const v = table.A[cell.cls]?.[cell.target]?.[cell.source];
      if (v === undefined || Math.abs(kv[i] - v) > 1e-12) bad.push(`${k.id}: plant ${kv[i]}, table ${String(v)}`);
    });
    if (bad.length) {
      this.send({
        t: "warning",
        id,
        code: "knob-convention",
        message: `The reference plant does not report the table's gains as its knobs (${bad.slice(0, 3).join("; ")}${bad.length > 3 ? "; ..." : ""}).`,
      });
    }
  }

  private ensureCompile(table: DcmTable, design: DesignParams, kvLength: number, id?: number): { entry: CompEntry; ran: boolean } {
    const machineTable: DcmTable = { ...table, delayModel: machineDelayModel(table.delayModel) };
    const mtKey = stableKey(machineTable);
    if (!this.dyn || this.dyn.key !== mtKey) {
      const dyn = this.backend.target.requiredDynamics(machineTable);
      const reduced = stableKey({
        regions: dyn.regions,
        populations: dyn.populations,
        links: dyn.links,
        drives: dyn.drives,
        readout: dyn.readout,
        leadfield: dyn.leadfield,
        knobs: dyn.knobs,
        delayModel: dyn.delayModel,
      });
      this.dyn = { key: mtKey, dyn, reduced };
    }
    const key = `${this.dyn.reduced}|${stableKey({ a: table.a, b: table.b, c: table.c })}|${stableKey(design)}`;
    if (this.comp && this.comp.key === key) return { entry: this.comp, ran: false };
    const c = this.backend.machine.compile(this.dyn.dyn, design);
    const plant = this.backend.machine.plant(c);
    this.comp = { key, c, plant, zero: this.zeroPlant(plant) };
    this.mach = null;
    this.modesCache = null;
    if (plant.knobs.length !== kvLength && this.pipeline !== "secondary") {
      this.send({ t: "warning", id, code: "knob-count", message: `The machine has ${plant.knobs.length} knobs, the reference ${kvLength}.` });
    }
    return { entry: this.comp, ran: true };
  }

  /**
   * A machine that could not be assembled is replaced by a stand-in whose transfer is zero at every frequency and
   * every knob setting. Its checks are then a plain list (no slow dynamic checks), so the reasons are cheap.
   */
  private zeroPlant(plant: Plant): boolean {
    if (!plant.transfer) return false;
    try {
      const T = plant.transfer(FREQS);
      return allZero(T.re, T.im);
    } catch {
      return false;
    }
  }

  private modesFor(knobKey: string, c: Contraption, kv: Float64Array): Mode[] {
    if (this.modesCache && this.modesCache.key === knobKey) return this.modesCache.modes;
    const modes = this.backend.machine.modes(c, kv);
    this.modesCache = { key: knobKey, modes };
    return modes;
  }

  // -------------------------------------------------------------------------------------------
  // Live pipeline (4.7)

  private postStage(id: number, s: Stage, ms: number): void {
    this.send({ t: "stage", id, stage: s.stage, payload: s.payload, ms } as FromWorker, transferables(s.payload));
  }

  private newerLive(): boolean {
    return this.queue.some((m) => m.t === "live");
  }

  /** Waits up to graceMs, or until a newer live input arrives. */
  private grace(): Promise<void> {
    if (this.graceMs <= 0 || this.newerLive()) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.graceWake = null;
        resolve();
      };
      const timer = setTimeout(done, this.graceMs);
      this.graceWake = done;
    });
  }

  private async runLive(id: number, x: LiveInput): Promise<void> {
    const t0 = this.now();
    const timing = { referenceMs: 0, compileMs: 0, spectraMs: 0 };
    let stageName: string = "reference";
    let spectraPosted = false;
    try {
      // 1. reference
      let ta = this.now();
      const { entry: ref } = this.ensureRef(x.table, id);
      const secondaryOnly = this.pipeline === "secondary";
      if (!ref.S && !secondaryOnly) ref.S = await ref.plant.csd(FREQS);
      const refS = ref.S;
      timing.referenceMs = this.now() - ta;
      // 2. compile
      stageName = "compile";
      ta = this.now();
      const { entry: comp, ran: recompiled } = this.ensureCompile(x.table, x.design, ref.kv.length, id);
      timing.compileMs = this.now() - ta;
      // 3. spectra
      stageName = "spectra";
      ta = this.now();
      const kv = ref.kv;
      const knobKey = `${comp.key}|${stableKey(Array.from(kv))}`;
      if (!secondaryOnly && (!this.mach || this.mach.key !== knobKey)) {
        comp.plant.setKnobs(kv);
        const T = comp.plant.transfer ? comp.plant.transfer(FREQS) : null;
        const S = await comp.plant.csd(FREQS);
        this.mach = { key: knobKey, T, S };
      }
      const mach = this.mach;
      timing.spectraMs = this.now() - ta;
      const spectraKey = `${ref.key}#${knobKey}`;
      const machineModel = machineDelayModel(x.table.delayModel);
      if (!secondaryOnly && mach && refS && this.posted.spectra !== spectraKey) {
        const set = (T: CTensor | null, S: Csd): SpectraSet => ({ csd: toCArr(S.data), transfer: T ? toCArr(T) : null });
        const payload: SpectraView = {
          rev: x.rev,
          freqs: FREQS.slice(),
          outputs: ref.plant.outputs,
          inputs: x.table.regions.length,
          regions: x.table.regions.slice(),
          knobs: ref.plant.knobs.map((k) => ({ ...k })),
          knobValues: kv.slice(),
          referenceModel: x.table.delayModel,
          machineModel,
          reference: set(ref.T, refS),
          machine: set(mach.T, mach.S),
          error: { transfer: ref.T && mach.T ? relFrobenius(mach.T, ref.T) : null, csd: relFrobenius(mach.S.data, refS.data) },
          recompiled,
          timing,
          // only a zero machine has its checks at hand without the slow dynamic checks (machine compile, E2)
          block: comp.zero ? buildBlockOf(comp.c.checks, true) : { ...BUILDABLE, reasons: [] },
        };
        this.posted.spectra = spectraKey;
        this.postStage(id, { stage: "spectra", payload }, this.now() - t0);
        spectraPosted = true;
      }
      if (this.pipeline === "spectra") {
        this.send({ t: "settled", id, outcome: "complete", totalMs: this.now() - t0 });
        return;
      }

      const c = comp.c;
      const anim = x.anim;
      const animKey =
        anim.source === "harmonic"
          ? `${knobKey}|h|${anim.freqHz}|${anim.driveRegion}`
          : anim.source === "mode"
            ? `${knobKey}|m|${anim.modeIndex}`
            : null;
      const physKey = `${knobKey}|${x.driveLevel}`;
      const gapKey = stableKey({ ...x.table, delayModel: machineModel });

      const stages: { name: StageName; key: string | null; build: () => Promise<Stage> | Stage }[] = [
        { name: "machine", key: comp.key, build: () => ({ stage: "machine", payload: this.machineView(c, comp.zero) }) },
        { name: "anim", key: animKey, build: () => ({ stage: "anim", payload: this.animView(c, knobKey, kv, x) }) },
        {
          name: "physical",
          key: physKey,
          build: () => ({
            stage: "physical",
            payload: { loads: this.backend.machine.physical(c, { driveLevel: x.driveLevel, knobs: kv }).map((l) => ({ ...l })), driveLevel: x.driveLevel } as PhysicalView,
          }),
        },
        { name: "modes", key: knobKey, build: () => ({ stage: "modes", payload: this.modesView(c, knobKey, kv) }) },
        { name: "gap", key: gapKey, build: async () => ({ stage: "gap", payload: await this.gapView(x.table, machineModel) }) },
      ];
      let graceDue = spectraPosted;
      for (const s of stages) {
        if (s.key === null || this.posted[s.name] === s.key) continue;
        if (graceDue) {
          graceDue = false;
          await this.grace();
        }
        await this.yieldFn();
        if (this.newerLive()) {
          this.send({ t: "settled", id, outcome: "superseded", totalMs: this.now() - t0 });
          return;
        }
        const ts = this.now();
        try {
          const st = await s.build();
          this.posted[s.name] = s.key;
          this.postStage(id, st, this.now() - ts);
        } catch (e) {
          this.send({ t: "error", id, stage: s.name, message: message(e) });
        }
      }
      this.send({ t: "settled", id, outcome: "complete", totalMs: this.now() - t0 });
    } catch (e) {
      this.send({ t: "error", id, stage: stageName, message: message(e) });
      this.send({ t: "settled", id, outcome: "complete", totalMs: this.now() - t0 });
    }
  }

  private machineView(c: Contraption, zero: boolean): MachineView {
    const checks = c.checks; // one read: the machine computes its dynamic checks on the first read
    const aliases = this.backend.hints?.propAliases ?? {};
    const nodes = new Float32Array(c.nodes.length * 3);
    c.nodes.forEach((n, i) => {
      nodes[3 * i] = n[0];
      nodes[3 * i + 1] = n[1];
      nodes[3 * i + 2] = n[2];
    });
    const parts: PartView[] = c.parts.map((p) => {
      const geom: Partial<Record<GeomKey, number>> = {};
      for (const k of GEOM_KEYS) {
        for (const name of aliases[k] ?? [k]) {
          const v = p.props[name];
          if (typeof v === "number") {
            geom[k] = v;
            break;
          }
        }
      }
      const pv: PartView = {
        id: p.id,
        kind: p.kind,
        nodes: [...p.nodes],
        props: { ...p.props },
        geom,
        ...(p.population !== undefined ? { population: p.population } : {}),
        ...(p.link !== undefined ? { link: p.link } : {}),
        ...(p.region !== undefined ? { region: p.region } : {}),
        ...(p.material !== undefined ? { material: p.material } : {}),
      };
      if (p.kind === "stick") {
        const lk = p.link !== undefined ? c.dynamics.links[p.link]?.kind : undefined;
        pv.stickClass = p.link === undefined ? "suspension" : lk === "extrinsic" ? "extrinsic" : "intrinsic";
      }
      return pv;
    });
    return {
      nodes,
      parts,
      regions: c.dynamics.regions.slice(),
      populations: c.dynamics.populations.map((q) => ({ id: q.id, region: q.region, kind: q.kind, tau: q.tau })),
      links: c.dynamics.links.map((l) => {
        const o: MachineView["links"][number] = { target: l.target, source: l.source, kind: l.kind, rate0: l.rate0, delay: l.delay };
        if (l.knob !== undefined) o.knob = l.knob;
        return o;
      }),
      checks: structuredClone([...checks]),
      buildSheet: structuredClone(c.buildSheet),
      params: structuredClone(c.params),
      block: buildBlockOf(checks, zero),
    };
  }

  private animView(c: Contraption, knobKey: string, kv: Float64Array, x: LiveInput): AnimView {
    const ts = c.params.timeScale;
    if (x.anim.source === "harmonic") {
      const t = this.backend.machine.harmonic(c, x.anim.freqHz, x.anim.driveRegion, kv);
      return {
        source: "harmonic",
        label: `harmonic: steady shaking at ${x.anim.freqHz} Hz (model), region ${x.anim.driveRegion + 1} driven`,
        re: f32(t.re),
        im: f32(t.im),
        freqHzModel: x.anim.freqHz,
        freqHzMachine: x.anim.freqHz / ts,
        driveRegion: x.anim.driveRegion,
      };
    }
    const modes = this.modesFor(knobKey, c, kv);
    if (modes.length === 0) throw new Error("The machine reports no modes.");
    const i = Math.max(0, Math.min(modes.length - 1, Math.round(x.anim.modeIndex)));
    const m = modes[i];
    return {
      source: "mode",
      label: `mode ${i}: ${m.freqHz.toPrecision(4)} Hz (machine), ${m.kind}`,
      re: f32(m.shape.re),
      im: f32(m.shape.im),
      freqHzMachine: m.freqHz,
      freqHzModel: m.freqHz * ts,
      modeIndex: i,
    };
  }

  private modesView(c: Contraption, knobKey: string, kv: Float64Array): ModesView {
    const ts = c.params.timeScale;
    return {
      modes: this.modesFor(knobKey, c, kv).map((m, index) => ({ index, freqHz: m.freqHz, freqHzModel: m.freqHz * ts, zeta: m.zeta, kind: m.kind })),
    };
  }

  private async gapView(table: DcmTable, machineModel: "none" | "lag"): Promise<GapView> {
    const target = this.backend.target;
    const out: GapView = { machineModel, vsSpmTransfer: null, vsSpmCsd: null, vsPureTransfer: null, spm: null, pure: null };
    const errors: string[] = [];
    const base = target.referencePlant({ ...table, delayModel: machineModel });
    const baseT = base.transfer ? base.transfer(FREQS) : null;
    const baseS = await base.csd(FREQS);
    try {
      const spm = target.referencePlant({ ...table, delayModel: "spm" });
      const T = spm.transfer ? spm.transfer(FREQS) : null;
      const S = await spm.csd(FREQS);
      out.spm = { csd: toCArr(S.data), transfer: T ? toCArr(T) : null };
      out.vsSpmTransfer = T && baseT ? relFrobenius(baseT, T) : null;
      out.vsSpmCsd = relFrobenius(baseS.data, S.data);
    } catch (e) {
      errors.push(`spm: ${message(e)}`);
    }
    try {
      const pure = target.referencePlant({ ...table, delayModel: "pure" });
      const T = pure.transfer ? pure.transfer(FREQS) : null;
      const S = await pure.csd(FREQS);
      out.pure = { csd: toCArr(S.data), transfer: T ? toCArr(T) : null };
      out.vsPureTransfer = T && baseT ? relFrobenius(baseT, T) : null;
    } catch (e) {
      errors.push(`pure: ${message(e)}`);
    }
    if (errors.length) out.error = errors.join("; ");
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Lab jobs

  private prepare(input: LabInput): { ref: RefEntry; comp: CompEntry } {
    const { entry: ref } = this.ensureRef(input.table);
    const { entry: comp } = this.ensureCompile(input.table, input.design, ref.kv.length);
    return { ref, comp };
  }

  private async measure(input: LabInput): Promise<MeasuredView> {
    const t0 = this.now();
    const { ref, comp } = this.prepare(input);
    const rp = this.backend.experiment.rigPlant(comp.c, input.rig);
    rp.setKnobs(ref.kv);
    const S = await rp.csd(FREQS);
    return { freqs: Float64Array.from(S.freqs), csd: toCArr(S.data), rig: structuredClone(input.rig), plantName: rp.name, ms: this.now() - t0 };
  }

  private async fit(id: number, input: LabInput, spec: FitSpec): Promise<FitView> {
    const t0 = this.now();
    const { target, machine, experiment } = this.backend;
    const truthTable = input.table;
    const prior = applyGainPreset(truthTable, "spm-default");
    const priorMachine: DcmTable = { ...prior, delayModel: machineDelayModel(prior.delayModel) };
    const truthRef = target.referencePlant(truthTable);
    const truth = Float64Array.from(truthRef.getKnobs());
    let data: Csd;
    if (spec.data === "reference") data = await truthRef.csd(FREQS);
    else {
      const c = machine.compile(target.requiredDynamics({ ...truthTable, delayModel: machineDelayModel(truthTable.delayModel) }), input.design);
      const rp = experiment.rigPlant(c, input.rig);
      rp.setKnobs(truth);
      data = await rp.csd(FREQS);
    }
    const extras = (experiment as unknown as { extras?: { calibrate?: (p: Plant, ref: Csd) => Promise<Plant>; constants?: { FIT_RIG?: Partial<FitOptions>; FIT_ANALYTIC?: Partial<FitOptions> } } }).extras;
    let plant: Plant;
    let base: Partial<FitOptions> = {};
    if (spec.plant === "reference") plant = target.referencePlant(prior);
    else {
      const c = machine.compile(target.requiredDynamics(priorMachine), input.design);
      if (spec.plant === "machine") plant = machine.plant(c);
      else {
        const rig = experiment.rigPlant(c, { ...input.rig, drive: "multisine" });
        if (extras?.calibrate) {
          const refAtDefault = await target.referencePlant(prior).csd(FREQS);
          plant = await extras.calibrate(rig, refAtDefault);
        } else plant = rig;
        if (extras?.constants?.FIT_RIG) base = { ...extras.constants.FIT_RIG };
      }
    }
    const start = Float64Array.from(plant.getKnobs());
    const opts: Partial<FitOptions> = { ...base };
    if (spec.options?.maxIterations !== undefined) opts.maxIterations = spec.options.maxIterations;
    if (spec.options?.fdStep !== undefined) opts.fdStep = spec.options.fdStep;
    // noise level: rig targets carry estimation noise far above the analytic default (fitNoise.ts)
    const noiseChoice = fitNoiseFor(spec.data, input.rig, spec.options?.noise);
    if (noiseChoice.noise !== undefined) opts.noise = noiseChoice.noise;
    opts.onIteration = (it) => this.send({ t: "fitIteration", id, iteration: it.iteration, cost: it.cost, knobs: Float64Array.from(it.knobs) });
    const res = await experiment.fit(plant, data, opts);
    const K = res.knobs.length;
    const recovered = Float64Array.from(res.knobs);
    const sd = Float64Array.from({ length: K }, (_v, i) => Math.sqrt(Math.max(0, res.covariance[i * K + i])));
    let maxAbsError = 0;
    for (let i = 0; i < K; i++) maxAbsError = Math.max(maxAbsError, Math.abs(recovered[i] - (truth[i] ?? NaN)));
    // a knob at its min or max was stopped by the bound, not by the data
    const atBound = plant.knobs.filter((k, i) => Math.abs(recovered[i] - k.min) <= BOUND_TOL || Math.abs(recovered[i] - k.max) <= BOUND_TOL).map((k) => k.id);
    return {
      spec: structuredClone(spec),
      ids: plant.knobs.map((k) => k.id),
      labels: plant.knobs.map((k) => k.label),
      truth: truth.slice(),
      start,
      recovered,
      sd,
      maxAbsError,
      residual: res.residual,
      iterations: res.iterations,
      converged: res.converged,
      evaluations: res.evaluations,
      logEvidence: res.logEvidence,
      trace: res.trace.map((t) => ({ iteration: t.iteration, cost: t.cost, knobs: Float64Array.from(t.knobs) })),
      ms: this.now() - t0,
      atBound,
      noise: opts.noise ?? extras?.constants?.FIT_ANALYTIC?.noise ?? Number.NaN,
      noiseNote: noiseChoice.note,
    };
  }

  private trace(input: LabInput, spec: TraceSpec): TraceView {
    const t0 = this.now();
    const { ref, comp } = this.prepare(input);
    const n = input.table.regions.length;
    const drive = makeDrive(spec, n);
    const steps = drive[0].length;
    const dt = 1 / spec.fs;
    const tr = this.backend.machine.simulate(comp.c, { dt, steps, drive, knobs: ref.kv, recordNodes: spec.recordNodes });
    const view: TraceView = {
      spec: structuredClone(spec),
      dt,
      steps: tr.steps,
      timeScale: input.design.timeScale,
      metresPerVolt: input.design.metresPerVolt,
      readout: tr.readout.map(f32),
      drive: f32(drive[Math.max(0, Math.min(n - 1, Math.round(spec.region)))]),
      ms: 0,
    };
    if (tr.nodeDisp) {
      const N3 = comp.c.nodes.length * 3;
      const stride = Math.max(1, Math.ceil(tr.steps / 400));
      const count = Math.ceil(tr.steps / stride);
      const data = new Float32Array(count * N3);
      for (let i = 0; i < count; i++) data.set(tr.nodeDisp.subarray(i * stride * N3, (i * stride + 1) * N3), i * N3);
      view.frames = { data, count, stride };
    }
    view.ms = this.now() - t0;
    return view;
  }

  private sweep(input: LabInput, spec: SweepSpec): SweepView {
    const t0 = this.now();
    const { ref, comp } = this.prepare(input);
    const P = Math.max(2, Math.min(400, Math.round(spec.points)));
    const ratio = spec.fMax / spec.fMin;
    const freqs = Float64Array.from({ length: P }, (_v, i) => (i === P - 1 ? spec.fMax : spec.fMin * Math.pow(ratio, i / (P - 1))));
    comp.plant.setKnobs(ref.kv);
    const mT = comp.plant.transfer ? comp.plant.transfer(freqs) : null;
    const rT = ref.plant.transfer ? ref.plant.transfer(freqs) : null;
    return {
      freqs,
      freqsMachine: freqs.map((f) => f / input.design.timeScale),
      machine: mT ? toCArr(mT) : null,
      reference: rT ? toCArr(rT) : null,
      ms: this.now() - t0,
    };
  }
}
