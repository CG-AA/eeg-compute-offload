// Table-to-machine mapping (docs/plans/machine.md 4.13, compileMachine; addendum E4). Never throws.
//
// sanitiseParams -> network (full, or the reduced builder) -> sizeMachine -> applyTolerance -> layoutMachine ->
// buildParts -> buildFrame -> assemble -> node rows -> buildSheet -> static checks -> physicalLoads on CHECK_GRID ->
// parasiticModes (frame mode) -> dynamic checks. The last three run on the first read of `checks` (addendum E2).
// On an error up to and including the assembly, the machine is replaced by a dummy system (one coordinate, zero
// drivers and sensors, so every transfer is zero with the right shape) and a failing `assembly` check carries the
// message; parts and static checks built so far are kept. An error in the dynamic checks keeps the assembled machine
// and adds a failing `assembly` check.
import type { BuildSheet, Contraption, DesignParams, LimitCheck, Part, RequiredDynamics } from "../../../contracts";
import { assemble, pointRows } from "../../mechanics";
import type { Assembly, FrameModel, LinearSystem, Rows, Vec3 } from "../../mechanics";
import { CHECK_GRID, DISPLAY_PER_STICK } from "../constants";
import { sanitiseParams } from "../defaults";
import { beamResonances, staticChecks } from "../design/checks";
import { buildFrame } from "../design/framebuild";
import { layoutMachine } from "../design/layout";
import { fullNetwork } from "../design/network";
import { buildParts, buildSheet } from "../design/parts";
import { sizeMachine } from "../design/sizing";
import { applyTolerance } from "../design/tolerance";
import { materialOf } from "../materials";
import type { FrameBuild, Layout, MachineInternal, NetworkSpec, ReducedBuilder, Sizing } from "../types";
import { dynamicChecks } from "./checks";
import { SCRATCH, parasiticOf } from "./internal";
import { physicalLoads } from "./physical";

function errorText(e: unknown): string {
  return e instanceof Error ? `${e.name}${"code" in e && typeof e.code === "string" ? ` (${e.code})` : ""}: ${e.message}` : String(e);
}

/** Node rows of every Contraption node (count = 3 * nodes): kernel point rows, plus interpolated display nodes in lumped mode. */
export function contraptionNodeRows(asm: Assembly, layout: Layout, parts: readonly Part[], mode: Sizing["mode"]): Rows {
  const base = pointRows(asm);
  if (mode === "frame") return base;
  const n = asm.system.n;
  const nf = asm.system.followers.length;
  const total = 3 * layout.nodes.length;
  const q = new Float64Array(total * n);
  const y = new Float64Array(total * nf);
  const s = 3 * layout.structuralCount;
  q.set(base.q.subarray(0, s * n));
  y.set(base.y.subarray(0, s * nf));
  for (const part of parts) {
    if (part.kind !== "stick") continue;
    const start = part.props.interiorStart;
    const cnt = part.props.interiorCount;
    const [a, b] = part.nodes;
    for (let k = 0; k < cnt; k++) {
      const xi = (k + 1) / (DISPLAY_PER_STICK + 1);
      for (let c = 0; c < 3; c++) {
        const r = 3 * (start + k) + c;
        const ra = 3 * a + c;
        const rb = 3 * b + c;
        for (let i = 0; i < n; i++) q[r * n + i] = (1 - xi) * q[ra * n + i] + xi * q[rb * n + i];
        for (let i = 0; i < nf; i++) y[r * nf + i] = (1 - xi) * y[ra * nf + i] + xi * y[rb * nf + i];
      }
    }
  }
  return { q, y, count: total };
}

function dummyModel(): FrameModel {
  return { nodes: [], beams: [], masses: [], springs: [], dampers: [], ties: [], followers: [], drivers: [], sensors: [], keep: "all" };
}

/** n = 1, M = K = 1, C = 0, no follower, one zero driver column and one zero sensor row per region. */
function dummyAssembly(regions: number): Assembly {
  const system: LinearSystem = {
    n: 1,
    M: Float64Array.of(1),
    C: Float64Array.of(0),
    K: Float64Array.of(1),
    sources: [],
    followers: [],
    drivers: Array.from({ length: regions }, () => new Float64Array(1)),
    sensors: Array.from({ length: regions }, () => new Float64Array(1)),
    coordKind: ["primary"],
  };
  return { model: dummyModel(), system, nFull: 0, Uq: new Float64Array(0), Uy: new Float64Array(0), staticU: new Float64Array(0), beams: [], keptCoords: [], displayPoints: [], internal: null };
}

function emptyNetwork(d: RequiredDynamics): NetworkSpec {
  return { regions: d.regions.length, units: [], links: [], drives: [], readout: [], knobs: d.knobs, delayModel: d.delayModel === "none" || d.delayModel === "pure" ? d.delayModel : "lag" };
}

function emptySizing(params: DesignParams): Sizing {
  return {
    params,
    material: materialOf(params.stick.material),
    G: { intrinsic: Number.NaN, extrinsic: Number.NaN },
    units: [],
    links: [],
    drives: [],
    sensorScale: 1 / params.metresPerVolt,
    dampingRefHz: 1,
    mode: params.idealised ? "lumped" : "frame",
  };
}

function emptyLayout(): Layout {
  return { nodes: [], structuralCount: 0, massNode: [], anchorNode: [], damperMount: [], sensorMount: [], driverMount: [], stageNode: [], stageMount: [], leverNode: [], frameCorners: [] };
}

const EMPTY_SHEET: BuildSheet = { rows: [], totals: { masses: 0, sticks: 0, dampers: 0, followers: 0, sensors: 0, drivers: 0 } };

export function compileMachine(dynamics: RequiredDynamics, params: DesignParams, reduced?: ReducedBuilder): Contraption {
  const sp = sanitiseParams(params);
  const p = sp.params;
  const checks: LimitCheck[] = [...sp.checks];
  const R = dynamics?.regions?.length ?? 0;

  let net: NetworkSpec | undefined;
  let sizing: Sizing | undefined;
  let layout: Layout | undefined;
  let parts: Part[] = [];
  let build: FrameBuild | undefined;
  let sheet: BuildSheet | undefined;
  let asm: Assembly | undefined;
  let nodeRows: Rows | undefined;
  let stage = "network";
  let statics: LimitCheck[] = [];
  try {
    if (p.variant === "reduced") {
      if (reduced) {
        stage = "reduced variant";
        let r: ReturnType<ReducedBuilder>;
        try {
          r = reduced(dynamics, p);
        } catch (e) {
          checks.push({ id: "reduced-variant", ok: false, value: 0, limit: 0, unit: "-", message: `the reduced-variant builder failed (${errorText(e)}); no reduced machine was built.` });
          throw e;
        }
        net = r.net;
        checks.push(...r.checks);
      } else {
        net = fullNetwork(dynamics);
        checks.push({ id: "reduced-variant", ok: false, value: 0, limit: 0, unit: "-", message: "variant \"reduced\" was requested but no reduced-variant builder is available; the full machine was built instead." });
      }
    } else {
      net = fullNetwork(dynamics);
    }
    stage = "sizing";
    const sized = sizeMachine(net, p);
    checks.push(...sized.checks);
    sizing = applyTolerance(sized.sizing);
    stage = "layout";
    layout = layoutMachine(net, sizing);
    stage = "parts";
    parts = buildParts(net, sizing, layout);
    stage = "build sheet";
    sheet = buildSheet(parts, net, sizing);
    stage = "static checks";
    statics = staticChecks(net, sizing, parts);
    stage = "frame model";
    build = buildFrame(net, sizing, layout, parts);
    stage = "assembly";
    asm = assemble(build.model);
    if (sizing.mode === "frame") {
      // Judge stick resonances by the assembled beams too: the gravity axial load lowers them (design/checks.ts).
      stage = "static checks";
      statics = staticChecks(net, sizing, parts, beamResonances(parts, build.beamOfPart, asm.beams));
    }
    stage = "node rows";
    nodeRows = contraptionNodeRows(asm, layout, parts, sizing.mode);
    checks.push(...statics);
  } catch (e) {
    checks.push(...statics);
    checks.push({ id: "assembly", ok: false, value: 0, limit: 0, unit: "-", message: `the machine could not be built at the ${stage} step (${errorText(e)}); every transfer is zero.` });
    asm = undefined;
  }

  const failed = asm === undefined || nodeRows === undefined || build === undefined || net === undefined || sizing === undefined || layout === undefined;
  const lay = layout ?? emptyLayout();
  const nodes = lay.nodes.map((v: Vec3) => [v[0], v[1], v[2]] as const);
  const scratch = new Map<string, unknown>();
  let internal: MachineInternal;
  if (failed) {
    const dAsm = dummyAssembly(R);
    const count = 3 * nodes.length;
    internal = {
      net: net ?? emptyNetwork(dynamics),
      sizing: sizing ?? emptySizing(p),
      layout: lay,
      build: { model: dAsm.model, followerOfLink: new Int32Array(net?.links.length ?? 0).fill(-1), beamOfPart: new Int32Array(parts.length).fill(-1) },
      asm: dAsm,
      nodeRows: { q: new Float64Array(count), y: new Float64Array(0), count },
      prepared: new Map(),
      scratch,
    };
    scratch.set(SCRATCH.failed, checks[checks.length - 1]?.message ?? "failed");
    scratch.set(SCRATCH.driverRegion, Int32Array.from({ length: R }, (_, r) => r));
    scratch.set(SCRATCH.followerLink, new Int32Array(0));
  } else {
    internal = { net: net!, sizing: sizing!, layout: lay, build: build!, asm: asm!, nodeRows: nodeRows!, prepared: new Map(), scratch };
    scratch.set(SCRATCH.driverRegion, Int32Array.from(net!.drives, (d) => d.region));
    const followerLink = new Int32Array(asm!.system.followers.length).fill(-1);
    build!.followerOfLink.forEach((f, l) => {
      if (f >= 0) followerLink[f] = l;
    });
    scratch.set(SCRATCH.followerLink, followerLink);
  }

  const base = { params: p, dynamics, nodes, parts, knobs: dynamics.knobs, buildSheet: sheet ?? EMPTY_SHEET, internal };
  if (failed) return { ...base, checks };

  // Dynamic checks are computed on the first read of `checks` (addendum E2), so that compile -> plant -> csd does not
  // pay for the load integral and the parasitic modes.
  let all: LimitCheck[] | undefined;
  const c: Contraption = { ...base, checks: [] }; // the getter below replaces this placeholder
  Object.defineProperty(c, "checks", {
    enumerable: true,
    get: (): LimitCheck[] => {
      if (all === undefined) {
        all = [...checks];
        try {
          const loads = physicalLoads(c, { driveLevel: 1 }, CHECK_GRID);
          all.push(...dynamicChecks(c, loads, parasiticOf(c)));
        } catch (e) {
          all.push({ id: "assembly", ok: false, value: 0, limit: 0, unit: "-", message: `the dynamic limit checks could not be computed (${errorText(e)}); the machine itself was built.` });
        }
      }
      return all;
    },
  });
  return c;
}
