// Geometry of the machine (docs/plans/machine.md 4.10). X = motion axis (horizontal), Y horizontal, Z up.
import type { Vec3 } from "../../mechanics";
import {
  AXIS_MARGIN,
  CELL_MARGIN,
  DAMPER_MOUNT_OFFSET,
  DISPLAY_PER_STICK,
  DRIVER_MOUNT_OFFSET,
  LEVER_ANGLE_OFFSET,
  MASS_DENSITY,
  MODULE_MARGIN,
  MODULE_SPACING,
  PITCH_X,
  RODS,
  SENSOR_MOUNT_OFFSET,
  STAGE_MOUNT_OFFSET,
} from "../constants";
import type { Layout, NetworkSpec, Sizing } from "../types";
import { bodyMass } from "./sizing";

/** Radius of a steel mass body of the given steel mass (a cylinder of length 2 r along X). */
export function massRadius(mass: number): number {
  return Math.cbrt(mass / (2 * Math.PI * MASS_DENSITY));
}

/** Radius of the steel body of unit i, sized from its steel mass (the moving mass less riding sticks and damper vane). */
export function unitRadius(sizing: Sizing, i: number): number {
  return massRadius(bodyMass(sizing, i));
}

/**
 * Offset from the mass node to the eyelet of a link stick on the rim of the body: radius r towards the stick's
 * clamped end (stage or lever), in the Y-Z plane. The stick runs from its clamped end to this point, so its free
 * length is stick.length and it never enters the body.
 */
export function linkTipOffset(clampedEnd: Vec3, massPos: Vec3, r: number): Vec3 {
  const dy = clampedEnd[1] - massPos[1];
  const dz = clampedEnd[2] - massPos[2];
  const h = Math.hypot(dy, dz);
  return h > 0 ? [0, (r * dy) / h, (r * dz) / h] : [0, 0, 0];
}

/** Rotary inertia of the mass body about X, Y, Z: (m r^2/2, m (3 r^2 + 4 r^2)/12, same). */
export function massInertia(mass: number): Vec3 {
  const r = massRadius(mass);
  const t = (mass * 7 * r * r) / 12;
  return [(mass * r * r) / 2, t, t];
}

/** Rod j (0..7): face sign sx, direction from the attachment point to the anchor, and the tangent of the pinwheel offset. */
export function rodGeometry(j: number): { sx: number; direction: Vec3; tangent: Vec3 } {
  const sx = j < 4 ? 1 : -1;
  const pairs: readonly [Vec3, Vec3][] = [
    [[0, 1, 0], [0, 0, 1]],
    [[0, -1, 0], [0, 0, -1]],
    [[0, 0, 1], [0, -1, 0]],
    [[0, 0, -1], [0, 1, 0]],
  ];
  const [direction, tangent] = pairs[j % 4];
  return { sx, direction, tangent };
}

/** Attachment offset of rod j from the mass node: (sx r, 0, 0) + r * tangent. */
export function rodOffset(j: number, r: number): Vec3 {
  const g = rodGeometry(j);
  return [g.sx * r + r * g.tangent[0], r * g.tangent[1], r * g.tangent[2]];
}

/** Angle [rad] in the Y-Z plane of the j-th incoming link stick of a unit: 45 + 90 j (4), 22.5 + 45 j (8), ... degrees. */
export function slotAngle(j: number): number {
  let level = 0;
  let start = 0;
  while (j >= start + 4 * 2 ** level) {
    start += 4 * 2 ** level;
    level++;
  }
  const step = 90 / 2 ** level;
  return ((step / 2 + step * (j - start)) * Math.PI) / 180;
}

/** true when the link has stick parts (its coupling is not zero). */
export function linkHasParts(sizing: Sizing, l: number): boolean {
  return sizing.links[l].kLink > 0;
}
export function linkHasStage(sizing: Sizing, l: number): boolean {
  return linkHasParts(sizing, l) && sizing.links[l].poweredDiameter > 0;
}
export function linkHasLever(sizing: Sizing, l: number): boolean {
  return linkHasParts(sizing, l) && sizing.links[l].passiveDiameter > 0;
}

/** Slot angle [rad] of every link (NaN for a link without parts), slots taken per target unit in link order. */
export function linkAngles(net: NetworkSpec, sizing: Sizing): Float64Array {
  const used = new Int32Array(net.units.length);
  const out = new Float64Array(net.links.length).fill(Number.NaN);
  net.links.forEach((l, k) => {
    if (!linkHasParts(sizing, k)) return;
    out[k] = slotAngle(used[l.target]++);
  });
  return out;
}

/** One stick part. Stick parts come in this order: suspension rods of every unit (unit order, rod 0..7), then per link the powered and the passive stick. */
export type StickEntry =
  | { readonly kind: "susp"; readonly unit: number; readonly rod: number }
  | { readonly kind: "stick" | "pstick"; readonly link: number };

export function stickOrder(net: NetworkSpec, sizing: Sizing): StickEntry[] {
  const out: StickEntry[] = [];
  net.units.forEach((_, i) => {
    for (let j = 0; j < RODS; j++) out.push({ kind: "susp", unit: i, rod: j });
  });
  net.links.forEach((_, k) => {
    if (linkHasStage(sizing, k)) out.push({ kind: "stick", link: k });
    if (linkHasLever(sizing, k)) out.push({ kind: "pstick", link: k });
  });
  return out;
}

/** Hub region: the most distinct regions joined to it by extrinsic links (either direction); ties to the lowest index. */
export function hubRegion(net: NetworkSpec): number {
  const partners = Array.from({ length: net.regions }, () => new Set<number>());
  for (const l of net.links) {
    if (l.class !== "extrinsic") continue;
    const rt = net.units[l.target].region;
    const rs = net.units[l.source].region;
    if (rt === rs) continue;
    partners[rt].add(rs);
    partners[rs].add(rt);
  }
  let hub = 0;
  for (let r = 1; r < net.regions; r++) if (partners[r].size > partners[hub].size) hub = r;
  return hub;
}

/** Module size and the centre of each region module. The radius of a body of the whole moving mass bounds every body. */
export function moduleGeometry(net: NetworkSpec, sizing: Sizing): { sizeX: number; sizeY: number; sizeZ: number; H: number; centres: [number, number][]; layers: number; hub: number } {
  const r = massRadius(sizing.params.mass);
  let maxL = 0;
  for (const u of sizing.units) maxL = Math.max(maxL, u.rodLength);
  const cellHalf = Math.max(maxL, sizing.params.stick.length) + r + CELL_MARGIN;
  const counts = new Int32Array(Math.max(net.regions, 1));
  for (const u of net.units) counts[u.region]++;
  const layers = Math.max(1, ...counts);
  const sizeX = layers * PITCH_X;
  const sizeY = 2 * cellHalf + MODULE_MARGIN;
  const sizeZ = sizeY;
  const H = cellHalf + AXIS_MARGIN;
  const N = net.regions;
  const hub = hubRegion(net);
  const D = Math.hypot(sizeX, sizeY);
  const R = MODULE_SPACING * Math.max(D, D / (2 * Math.sin(Math.PI / Math.max(N - 1, 2))));
  const centres: [number, number][] = [];
  let j = 0;
  for (let g = 0; g < N; g++) {
    if (g === hub) {
      centres.push([0, 0]);
      continue;
    }
    const phi = Math.PI / 2 + (2 * Math.PI * j) / (N - 1);
    centres.push([R * Math.cos(phi), R * Math.sin(phi)]);
    j++;
  }
  return { sizeX, sizeY, sizeZ, H, centres, layers, hub };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
}

/**
 * Node order: mass nodes; per unit 8 anchors, damper mount, sensor mount; driver mounts; per link stage node,
 * stage mount, lever node (those that exist); frame corners (per region, corner i = 4 ix + 2 iy + iz); then three
 * display nodes per stick part (stickOrder) at 1/4, 1/2, 3/4 from end A to end B. A suspension rod runs from its
 * anchor to its attachment point on the mass rim (mass + offset), a link stick from its stage or lever to its eyelet
 * on the rim of the target body (mass + linkTipOffset).
 *
 * Deviation from plan 4.10 (review finding, machine-mapping round 1): the plan put the stage at mass + stick.length,
 * so the last r of every link stick lay inside the solid body and all incoming sticks crossed at the mass centre.
 * Stages and levers now sit at mass + (stick.length + r)(0, cos, sin) and the stick ends on the body rim, so its
 * free length is stick.length and the eyelet is on the surface. Each body has its own radius (unitRadius).
 */
export function layoutMachine(net: NetworkSpec, sizing: Sizing): Layout {
  const p = sizing.params;
  const radius = net.units.map((_, i) => unitRadius(sizing, i));
  const geo = moduleGeometry(net, sizing);
  const nodes: Vec3[] = [];
  const push = (v: Vec3): number => {
    nodes.push(v);
    return nodes.length - 1;
  };

  // Mass nodes.
  const layerOf = new Int32Array(net.units.length);
  const seen = new Int32Array(Math.max(net.regions, 1));
  net.units.forEach((u, i) => (layerOf[i] = seen[u.region]++));
  const massPos: Vec3[] = net.units.map((u, i) => {
    const [cx, cy] = geo.centres[u.region];
    return [cx + (layerOf[i] - (geo.layers - 1) / 2) * PITCH_X, cy, geo.H];
  });
  const massNode = massPos.map((v) => push(v));

  // Anchors and mounts per unit.
  const anchorNode: number[][] = [];
  const damperMount: number[] = [];
  const sensorMount: number[] = [];
  net.units.forEach((_, i) => {
    const L = sizing.units[i].rodLength;
    const a: number[] = [];
    for (let j = 0; j < RODS; j++) {
      const g = rodGeometry(j);
      const o = rodOffset(j, radius[i]);
      a.push(push(add(add(massPos[i], o), [L * g.direction[0], L * g.direction[1], L * g.direction[2]])));
    }
    anchorNode.push(a);
    damperMount.push(push(add(massPos[i], DAMPER_MOUNT_OFFSET)));
    sensorMount.push(push(add(massPos[i], SENSOR_MOUNT_OFFSET)));
  });

  const driverMount = net.drives.map((d) => push(add(massPos[d.unit], DRIVER_MOUNT_OFFSET)));

  // Stages and levers.
  const angles = linkAngles(net, sizing);
  const Ls = p.stick.length;
  const stageNode: number[] = [];
  const stageMount: number[] = [];
  const leverNode: number[] = [];
  net.links.forEach((l, k) => {
    const c = massPos[l.target];
    const reach = Ls + radius[l.target];
    if (linkHasStage(sizing, k)) {
      const s = add(c, [0, reach * Math.cos(angles[k]), reach * Math.sin(angles[k])]);
      stageNode.push(push(s));
      stageMount.push(push(add(s, STAGE_MOUNT_OFFSET)));
    } else {
      stageNode.push(-1);
      stageMount.push(-1);
    }
    if (linkHasLever(sizing, k)) {
      const a = angles[k] + LEVER_ANGLE_OFFSET;
      leverNode.push(push(add(c, [0, reach * Math.cos(a), reach * Math.sin(a)])));
    } else {
      leverNode.push(-1);
    }
  });

  // Frame corners.
  const frameCorners: number[][] = [];
  for (let g = 0; g < net.regions; g++) {
    const [cx, cy] = geo.centres[g];
    const corners: number[] = [];
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          corners[4 * ix + 2 * iy + iz] = push([cx + (ix - 0.5) * geo.sizeX, cy + (iy - 0.5) * geo.sizeY, geo.H + (iz - 0.5) * geo.sizeZ]);
        }
      }
    }
    frameCorners.push(corners);
  }

  const structuralCount = nodes.length;

  // Display nodes.
  for (const s of stickOrder(net, sizing)) {
    let a: Vec3;
    let b: Vec3;
    if (s.kind === "susp") {
      a = nodes[anchorNode[s.unit][s.rod]];
      b = add(massPos[s.unit], rodOffset(s.rod, radius[s.unit]));
    } else {
      const l = net.links[s.link];
      a = nodes[s.kind === "stick" ? stageNode[s.link] : leverNode[s.link]];
      b = add(massPos[l.target], linkTipOffset(a, massPos[l.target], radius[l.target]));
    }
    for (let q = 1; q <= DISPLAY_PER_STICK; q++) push(lerp(a, b, q / (DISPLAY_PER_STICK + 1)));
  }

  return { nodes, structuralCount, massNode, anchorNode, damperMount, sensorMount, driverMount, stageNode, stageMount, leverNode, frameCorners };
}
