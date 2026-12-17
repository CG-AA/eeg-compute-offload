// The kernel frame model of the machine (docs/plans/machine.md 4.11, buildFrame).
//
// Frame mode (realistic): mass nodes free in all six dofs; stage and lever nodes free only in dof 0 (the stage is
// prescribed by its follower, the lever is tied to the source mass); every other structural node fixed. Suspension
// rods are beams anchor -> mass with the pinwheel offset at the mass; link sticks are beams stage (or lever) ->
// mass with an offset to the eyelet on the rim of the body (free length = stick length), whose mass end passes
// transverse force only (slide and rotations released). Beams follow the stick-part
// order, so the kernel's display points are the layout's display nodes.
// Lumped mode (idealised): mass nodes free only in dof 0; springs of the exact required stiffness (negative allowed),
// exact dampers, no beam, no gravity, keep = "all".
import type { DofMask, FollowerSpec, FrameModel, FrameNode, MassSpec, SpringSpec, TieSpec, BeamSpec, DamperSpec, DriverSpec, SensorSpec } from "../../mechanics";
import { BAND_TOP_HZ, BEAM_ELEMENTS, G0, KEEP_RATIO } from "../constants";
import type { FrameBuild, Layout, NetworkSpec, Part, Sizing } from "../types";
import { linkHasLever, linkHasStage, linkTipOffset, massInertia, rodOffset, unitRadius } from "./layout";
import { bodyMass } from "./sizing";

const ALL_FIXED: DofMask = [true, true, true, true, true, true];
const ONLY_X_FREE: DofMask = [false, true, true, true, true, true];
const ALL_FREE: DofMask = [false, false, false, false, false, false];
/** Link stick end on the mass: slide along the stick and all rotations free, transverse forces passed. */
const TIP_RELEASE: DofMask = [true, false, false, true, true, true];

export function buildFrame(net: NetworkSpec, sizing: Sizing, layout: Layout, parts: readonly Part[]): FrameBuild {
  const p = sizing.params;
  const frame = sizing.mode === "frame";
  const iota = p.isolation;
  const fixed: DofMask[] = Array.from({ length: layout.structuralCount }, () => ALL_FIXED);
  for (const mn of layout.massNode) fixed[mn] = frame ? ALL_FREE : ONLY_X_FREE;
  for (const s of layout.stageNode) if (s >= 0) fixed[s] = ONLY_X_FREE;
  for (const l of layout.leverNode) if (l >= 0) fixed[l] = ONLY_X_FREE;
  const nodes: FrameNode[] = fixed.map((f, i) => ({ pos: layout.nodes[i], fixed: f }));

  const material = { E: sizing.material.E, rho: sizing.material.rho, lossFactor: sizing.material.lossFactor };
  const radius = net.units.map((_, i) => unitRadius(sizing, i));
  const unitOfNode = new Map<number, number>();
  layout.massNode.forEach((node, i) => unitOfNode.set(node, i));
  const beams: BeamSpec[] = [];
  const beamOfPart = new Int32Array(parts.length).fill(-1);
  const masses: MassSpec[] = [];
  const springs: SpringSpec[] = [];
  const dampers: DamperSpec[] = [];
  const ties: TieSpec[] = [];
  const followers: FollowerSpec[] = [];
  const followerOfLink = new Int32Array(net.links.length).fill(-1);

  if (frame) {
    parts.forEach((q, k) => {
      if (q.kind !== "stick") return;
      const susp = q.id.startsWith("susp:");
      const r = radius[unitOfNode.get(q.nodes[1]) ?? 0] ?? 0;
      const beam: BeamSpec = susp
        ? {
            id: q.id,
            a: q.nodes[0],
            b: q.nodes[1],
            diameter: q.props.diameter,
            material,
            nEl: BEAM_ELEMENTS,
            offsetB: rodOffset(Number(q.id.slice(q.id.lastIndexOf(":") + 1)), r),
          }
        : { id: q.id, a: q.nodes[0], b: q.nodes[1], diameter: q.props.diameter, material, nEl: BEAM_ELEMENTS, releaseB: TIP_RELEASE, offsetB: linkTipOffset(layout.nodes[q.nodes[0]], layout.nodes[q.nodes[1]], r) };
      beamOfPart[k] = beams.length;
      beams.push(beam);
    });
  }

  net.units.forEach((_, i) => {
    const u = sizing.units[i];
    const at = { node: layout.massNode[i], dof: 0 as const };
    if (frame) {
      // Mass at the node: steel body plus damper vane; rotary inertia of the steel body (the vane's is not modelled).
      masses.push({ node: layout.massNode[i], mass: u.built.lumpedMass, inertia: massInertia(bodyMass(sizing, i)) });
      dampers.push({ a: at, c: u.built.damper });
    } else {
      masses.push({ node: layout.massNode[i], mass: p.mass });
      dampers.push({ a: at, c: u.cNeed });
      springs.push({ a: at, k: u.kSusp });
    }
  });

  net.links.forEach((l, k) => {
    const ls = sizing.links[k];
    const target = { node: layout.massNode[l.target], dof: 0 as const };
    const source = { node: layout.massNode[l.source], dof: 0 as const };
    if (linkHasStage(sizing, k)) {
      const stage = { node: layout.stageNode[k], dof: 0 as const };
      followerOfLink[k] = followers.length;
      followers.push({ id: `follower:L${k}`, stage, source, gain: ls.gain0, lags: [...ls.lags] });
      if (!frame) springs.push({ a: stage, b: target, k: iota * ls.kLink });
    }
    if (linkHasLever(sizing, k)) {
      const lever = { node: layout.leverNode[k], dof: 0 as const };
      ties.push({ slave: lever, terms: [{ master: source, coef: ls.gain0 }] });
      if (!frame) springs.push({ a: lever, b: target, k: (1 - iota) * ls.kLink });
    }
  });

  const drivers: DriverSpec[] = net.drives.map((d, k) => ({ at: { node: layout.massNode[d.unit], dof: 0 }, forcePerUnit: sizing.drives[k].forcePerUnit }));
  const sensors: SensorSpec[] = Array.from({ length: net.regions }, (_, g) => ({
    terms: net.readout.filter((ro) => ro.region === g).map((ro) => ({ at: { node: layout.massNode[ro.unit], dof: 0 as const }, coef: ro.weight * sizing.sensorScale })),
  }));

  const model: FrameModel = frame
    ? {
        nodes,
        beams,
        masses,
        springs,
        dampers,
        ties,
        followers,
        drivers,
        sensors,
        keep: layout.massNode.map((node) => ({ node, dof: 0 as const })),
        ...(p.gravity ? { gravity: [0, 0, -G0] as const } : {}),
        dampingRefHz: sizing.dampingRefHz,
        keepModesBelowHz: (KEEP_RATIO * BAND_TOP_HZ) / p.timeScale,
      }
    : { nodes, beams, masses, springs, dampers, ties, followers, drivers, sensors, keep: "all" };
  return { model, followerOfLink, beamOfPart };
}
