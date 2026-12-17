// MachineView to the scene's generic input (docs/plans/viewer.md 3.6, addendum G2/C5).
// A stick's nodes are its two ends; interior display nodes props.interiorStart .. + interiorCount - 1 make a polyline.
import type { SceneInput, ScenePart } from "../scene/types";
import type { MachineView } from "../worker/protocol";

export function toSceneInput(m: MachineView): SceneInput {
  const parts: ScenePart[] = m.parts.map((p) => {
    let nodes = [...p.nodes];
    if (p.kind === "stick" && nodes.length === 2) {
      const count = p.props.interiorCount ?? 0;
      const start = p.props.interiorStart ?? 0;
      if (count > 0) nodes = [p.nodes[0], ...Array.from({ length: count }, (_v, i) => start + i), p.nodes[1]];
    }
    const sp: ScenePart = { id: p.id, kind: p.kind, nodes };
    if (p.population !== undefined) sp.population = p.population;
    if (p.link !== undefined) sp.link = p.link;
    if (p.region !== undefined) sp.region = p.region;
    if (p.stickClass !== undefined) sp.stickClass = p.stickClass;
    if (p.geom.diameter !== undefined) sp.diameter = p.geom.diameter;
    if (p.geom.length !== undefined) sp.length = p.geom.length;
    if (p.geom.mass !== undefined) sp.mass = p.geom.mass;
    return sp;
  });
  const links = m.links
    .map((l, index) => ({ l, index }))
    .filter(({ l }) => l.kind !== "self")
    .map(({ l, index }) => ({ index, sourcePop: l.source, targetPop: l.target, kind: l.kind, sign: (l.rate0 < 0 ? -1 : 1) as 1 | -1 }));
  return {
    nodes: m.nodes.slice(),
    parts,
    regions: m.regions.slice(),
    populations: m.populations.map((q) => ({ id: q.id, region: q.region, kind: q.kind })),
    links,
  };
}
