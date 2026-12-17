// Parts and build sheet (docs/plans/machine.md 4.11). props are SI machine units; angles in radians.
//
// Part order: per unit [mass, susp 0..7, damper, sensor (if the unit is a link source or read out)];
// per drive [driver]; per link [stick, follower, pstick, lever] (those that exist); per region [frame].
// Stick parts therefore appear in the order of layout.stickOrder, and their display nodes are consecutive.
import type { BuildSheet, PartKind } from "../../../contracts";
import { rodSection } from "../../mechanics";
import { DAMPER_WORDS, DISPLAY_PER_STICK, LAMBDA_LINK, LAMBDA_SUSPENSION, RODS } from "../constants";
import { MATERIAL_WORDS } from "../materials";
import type { Layout, NetworkSpec, Part, Sizing } from "../types";
import { linkAngles, linkHasLever, linkHasStage, moduleGeometry, unitRadius } from "./layout";
import { bodyMass, linkStickStiffness, rodStiffness, vaneMass } from "./sizing";

/** First internal resonance (lambda^2 / (2 pi L^2)) sqrt(E I / (rho A)) [Hz, machine]; Infinity when rho = 0. */
export function stickResonanceHz(lambda: number, E: number, rho: number, diameter: number, length: number): number {
  if (!(rho > 0)) return Infinity;
  const s = rodSection(diameter);
  return ((lambda * lambda) / (2 * Math.PI * length * length)) * Math.sqrt((E * s.I) / (rho * s.A));
}

/** Vane mass of an eddy-current damper over the moving mass: (c/m) rho / (geometry sigma B^2). */
export function damperFraction(c: number, mass: number): number {
  return vaneMass(c) / mass;
}

/** Units that need a displacement sensor: a source of a link with parts, or in the read-out. */
export function sensedUnits(net: NetworkSpec, sizing: Sizing): boolean[] {
  const out = net.units.map(() => false);
  net.links.forEach((l, k) => {
    if (sizing.links[k].kLink > 0) out[l.source] = true;
  });
  for (const r of net.readout) out[r.unit] = true;
  return out;
}

export function buildParts(net: NetworkSpec, sizing: Sizing, layout: Layout): Part[] {
  const p = sizing.params;
  const mat = sizing.material;
  const E = mat.E;
  const rho = mat.rho;
  const parts: Part[] = [];
  let display = layout.structuralCount;
  const nextInterior = (): number => {
    const s = display;
    display += DISPLAY_PER_STICK;
    return s;
  };
  const sensed = sensedUnits(net, sizing);

  net.units.forEach((u, i) => {
    const us = sizing.units[i];
    const mn = layout.massNode[i];
    const common = { population: u.population, region: u.region };
    const r = unitRadius(sizing, i);
    parts.push({
      id: `mass:${u.id}`,
      kind: "mass",
      nodes: [mn],
      ...common,
      props: {
        mass: p.mass,
        lumpedMass: us.built.lumpedMass,
        bodyMass: bodyMass(sizing, i),
        vaneMass: vaneMass(us.damper),
        radius: r,
        length: 2 * r,
        stiffnessTotal: us.kTot,
        naturalFreqHz: us.naturalHz,
        dampingRatio: us.zeta,
      },
    });
    for (let j = 0; j < RODS; j++) {
      const d = us.built.rodDiameter[j];
      const L = us.rodLength;
      parts.push({
        id: `susp:${u.id}:${j}`,
        kind: "stick",
        nodes: [layout.anchorNode[i][j], mn],
        ...common,
        material: mat.name,
        props: {
          diameter: d,
          length: L,
          stiffness: rodStiffness(E, d, L),
          mass: rho * rodSection(d).A * L,
          firstResonanceHz: stickResonanceHz(LAMBDA_SUSPENSION, E, rho, d, L),
          class: 0,
          interiorStart: nextInterior(),
          interiorCount: DISPLAY_PER_STICK,
        },
      });
    }
    parts.push({
      id: `damper:${u.id}`,
      kind: "damper",
      nodes: [mn, layout.damperMount[i]],
      ...common,
      props: { damping: us.built.damper, conductorMassFraction: damperFraction(us.built.damper, p.mass), vaneMass: vaneMass(us.built.damper) },
    });
    if (sensed[i]) {
      parts.push({ id: `sensor:${u.id}`, kind: "sensor", nodes: [mn, layout.sensorMount[i]], ...common, props: { scale: sizing.sensorScale } });
    }
  });

  const driverCount = new Map<number, number>();
  net.drives.forEach((d, k) => {
    const n = driverCount.get(d.region) ?? 0;
    driverCount.set(d.region, n + 1);
    const u = net.units[d.unit];
    parts.push({
      id: n === 0 ? `driver:${regionNameOf(net, d.region)}` : `driver:${regionNameOf(net, d.region)}:${n}`,
      kind: "driver",
      nodes: [layout.massNode[d.unit], layout.driverMount[k]],
      population: u.population,
      region: d.region,
      props: { forcePerUnit: sizing.drives[k].forcePerUnit },
    });
  });

  const angles = linkAngles(net, sizing);
  const tb = p.idealised || !Number.isFinite(p.followerBandwidthHz) ? 0 : 1 / (2 * Math.PI * p.followerBandwidthHz);
  net.links.forEach((l, k) => {
    const ls = sizing.links[k];
    const tgt = net.units[l.target];
    const common = { population: tgt.population, region: tgt.region, ...(l.link === undefined ? {} : { link: l.link }) };
    const cls = l.class === "intrinsic" ? 1 : 2;
    const stickProps = (d: number): Record<string, number> => ({
      diameter: d,
      length: ls.length,
      stiffness: linkStickStiffness(E, d, ls.length),
      mass: rho * rodSection(d).A * ls.length,
      firstResonanceHz: stickResonanceHz(LAMBDA_LINK, E, rho, d, ls.length),
      class: cls,
      angle: angles[k],
      interiorStart: nextInterior(),
      interiorCount: DISPLAY_PER_STICK,
    });
    if (linkHasStage(sizing, k)) {
      parts.push({ id: `stick:L${k}`, kind: "stick", nodes: [layout.stageNode[k], layout.massNode[l.target]], ...common, material: mat.name, props: stickProps(ls.built.poweredDiameter) });
      const fprops: Record<string, number> = { gain: ls.gain0, lag: l.delay * p.timeScale, extraLag: tb, coupling: ls.kc0 };
      if (Number.isFinite(p.followerBandwidthHz) && !p.idealised) fprops.bandwidthHz = p.followerBandwidthHz;
      parts.push({ id: `follower:L${k}`, kind: "follower", nodes: [layout.stageNode[k], layout.stageMount[k], layout.massNode[l.source]], ...common, props: fprops });
    }
    if (linkHasLever(sizing, k)) {
      parts.push({ id: `pstick:L${k}`, kind: "stick", nodes: [layout.leverNode[k], layout.massNode[l.target]], ...common, material: mat.name, props: stickProps(ls.built.passiveDiameter) });
      parts.push({ id: `lever:L${k}`, kind: "lever", nodes: [layout.massNode[l.source], layout.leverNode[k]], ...common, props: { ratio: ls.gain0 } });
    }
  });

  const geo = moduleGeometry(net, sizing);
  for (let g = 0; g < net.regions; g++) {
    parts.push({ id: `frame:${regionNameOf(net, g)}`, kind: "frame", nodes: [...layout.frameCorners[g]], region: g, props: { sizeX: geo.sizeX, sizeY: geo.sizeY, sizeZ: geo.sizeZ } });
  }
  return parts;
}

/** Region name: the prefix of its units' ids before the first ".", else "R<g+1>". */
export function regionNameOf(net: NetworkSpec, g: number): string {
  const u = net.units.find((x) => x.region === g);
  if (u && u.id.includes(".")) return u.id.slice(0, u.id.indexOf("."));
  return `R${g + 1}`;
}

function fmt(x: number, digits = 3): string {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e5) return String(Number(x.toPrecision(digits)));
  return x.toExponential(digits - 1);
}

function mm(x: number): string {
  return `${fmt(x * 1000)} mm`;
}

/** One row per group of identical parts: the eight suspension rods of a unit form one row; every other part is its own row. */
export function buildSheet(parts: readonly Part[], net: NetworkSpec, sizing: Sizing): BuildSheet {
  const p = sizing.params;
  const matWords = MATERIAL_WORDS[sizing.material.name] ?? sizing.material.name;
  // Unit id by mass node, from the mass parts (works for any network, also one without populations).
  const unitByNode = new Map<number, string>();
  for (const q of parts) if (q.kind === "mass") unitByNode.set(q.nodes[0], q.id.slice("mass:".length));
  const unitName = (q: Part): string => unitByNode.get(q.id.startsWith("susp:") ? q.nodes[1] : q.nodes[0]) ?? q.id;
  const linkIndex = (id: string): number => Number(id.slice(id.lastIndexOf(":L") + 2));

  const groups: { key: string; parts: Part[] }[] = [];
  const byKey = new Map<string, { key: string; parts: Part[] }>();
  for (const q of parts) {
    const key = q.id.startsWith("susp:") ? q.id.slice(0, q.id.lastIndexOf(":")) : q.id;
    let g = byKey.get(key);
    if (!g) {
      g = { key, parts: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.parts.push(q);
  }

  const describe = (q: Part, quantity: number): { text: string; fn: string } => {
    const pr = q.props;
    switch (q.kind) {
      case "mass":
        return {
          fn: "population mass",
          text: `Moving mass of ${unitName(q)}: steel body ${mm(2 * pr.radius)} across and ${mm(pr.length)} long of ${fmt(pr.bodyMass * 1000)} g, plus the damper vane of ${fmt(pr.vaneMass * 1000)} g and the stick mass that rides on it, ${fmt(pr.mass * 1000)} g moving in all (${fmt(pr.lumpedMass * 1000)} g lumped at the node); link sticks end in eyelets on the rim of the body; natural frequency ${fmt(pr.naturalFreqHz)} Hz (machine), damping ratio ${fmt(pr.dampingRatio)}`,
        };
      case "stick": {
        if (q.id.startsWith("susp:")) {
          return {
            fn: "suspension",
            text: `Suspension rod of ${unitName(q)} (${matWords}, ${mm(pr.diameter)} x ${mm(pr.length)}): guides the mass along X; the ${quantity} rods supply ${fmt(pr.stiffness * quantity)} N/m together`,
          };
        }
        const k = linkIndex(q.id);
        const l = net.links[k];
        const passive = q.id.startsWith("pstick:");
        return {
          fn: passive ? "passive link stick" : "link stick",
          text: passive
            ? `Passive stick L${k} (${matWords}, ${mm(pr.diameter)} x ${mm(pr.length)} free length): clamped in lever L${k}, eyelet on the rim of the ${net.units[l.target].id} body (no bore), ${fmt(pr.stiffness)} N/m`
            : `Link stick L${k}, ${l.class} (${matWords}, ${mm(pr.diameter)} x ${mm(pr.length)} free length): clamped in follower L${k}, eyelet on the rim of the ${net.units[l.target].id} body (no bore), carries the follower force, ${fmt(pr.stiffness)} N/m`,
        };
      }
      case "damper":
        return {
          fn: "damper",
          text: `Eddy-current damper of ${unitName(q)}: ${DAMPER_WORDS}, ${fmt(pr.damping)} N s/m; the vane of ${fmt(pr.vaneMass * 1000)} g (${fmt(100 * pr.conductorMassFraction)} % of the moving mass) moves with the mass and is counted in it`,
        };
      case "sensor":
        return {
          fn: "displacement sensor",
          text: `Contactless displacement sensor on ${unitName(q)} (capacitive or interferometric): ${fmt(p.metresPerVolt)} m per model volt`,
        };
      case "driver":
        return {
          fn: "drive actuator",
          text: `Force actuator on ${unitName(q)}: ${fmt(pr.forcePerUnit)} N per unit of endogenous drive`,
        };
      case "follower": {
        const k = linkIndex(q.id);
        const l = net.links[k];
        const bw = pr.bandwidthHz === undefined ? "ideal bandwidth" : `${fmt(pr.bandwidthHz)} Hz bandwidth`;
        return {
          fn: "follower stage",
          text: `Follower stage L${k} (piezo, position controlled, ${bw}): copies ${net.units[l.source].id} times ${fmt(pr.gain)} with a ${fmt(pr.lag * 1000)} ms lag (machine) for ${net.units[l.target].id}`,
        };
      }
      case "lever": {
        const k = linkIndex(q.id);
        const l = net.links[k];
        return { fn: "lever", text: `Lever L${k}: moves the passive stick end by ${fmt(pr.ratio)} times ${net.units[l.source].id}` };
      }
      case "frame":
        return { fn: "frame", text: `Frame of region ${q.id.slice("frame:".length)}: box ${mm(pr.sizeX)} x ${mm(pr.sizeY)} x ${mm(pr.sizeZ)}` };
      default:
        return { fn: q.kind, text: q.id };
    }
  };

  const rows = groups.map((g) => {
    const q = g.parts[0];
    const { text, fn } = describe(q, g.parts.length);
    const props: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(q.props)) {
      if (k === "interiorStart" || k === "interiorCount") continue;
      props[k] = v;
    }
    if (q.material !== undefined) props.material = q.material;
    props.function = fn;
    return { partId: q.id, kind: q.kind as PartKind, description: text, quantity: g.parts.length, props };
  });

  const count = (kind: PartKind): number => parts.filter((q) => q.kind === kind).length;
  return {
    rows,
    totals: { masses: count("mass"), sticks: count("stick"), dampers: count("damper"), followers: count("follower"), sensors: count("sensor"), drivers: count("driver") },
  };
}
