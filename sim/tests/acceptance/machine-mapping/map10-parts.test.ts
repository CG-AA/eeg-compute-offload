// MAP-10 (extra): parts, nodes and build sheet of the default machine.
// Also the part conventions of addendum E3 (now in the contract comment of Part.nodes).
import { beforeAll, describe, expect, it } from "vitest";
import type { Contraption } from "../../../src/contracts";
import { MACHINE, TARGET, dyn } from "./helpers";

let c: Contraption;

beforeAll(() => {
  c = MACHINE.compile(dyn(TARGET.defaultTable()), MACHINE.defaultParams());
}, 120_000);

describe("MAP-10: parts and build sheet of the default H1 machine", () => {
  it("build-sheet totals", () => {
    expect(c.buildSheet.totals).toEqual({ masses: 16, sticks: 164, dampers: 16, followers: 36, sensors: 16, drivers: 4 });
  });

  it("every part id is unique", () => {
    const ids = c.parts.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every node is finite and every Part.nodes index is inside c.nodes", () => {
    for (const n of c.nodes) {
      expect(n.length).toBe(3);
      for (const x of n) expect(Number.isFinite(x)).toBe(true);
    }
    for (const q of c.parts) {
      expect(q.nodes.length, q.id).toBeGreaterThan(0);
      for (const i of q.nodes) {
        expect(Number.isInteger(i), q.id).toBe(true);
        expect(i, q.id).toBeGreaterThanOrEqual(0);
        expect(i, q.id).toBeLessThan(c.nodes.length);
      }
    }
  });

  it("every stick has two end nodes and three interior display nodes inside c.nodes", () => {
    const sticks = c.parts.filter((q) => q.kind === "stick");
    expect(sticks.length).toBe(164);
    for (const q of sticks) {
      expect(q.nodes.length, q.id).toBe(2);
      expect(q.props.interiorCount, q.id).toBe(3);
      const s = q.props.interiorStart;
      expect(Number.isInteger(s), q.id).toBe(true);
      expect(s, q.id).toBeGreaterThanOrEqual(0);
      expect(s + 3, q.id).toBeLessThanOrEqual(c.nodes.length);
    }
  });

  it("addendum E3: followers list [stage, stage mount, source mass]; frames have 8 corner nodes", () => {
    const massNodes = new Set(c.parts.filter((q) => q.kind === "mass").map((q) => q.nodes[0]));
    const followers = c.parts.filter((q) => q.kind === "follower");
    expect(followers.length).toBe(36);
    for (const q of followers) {
      expect(q.nodes.length, q.id).toBe(3);
      expect(massNodes.has(q.nodes[2]), `${q.id} third node is a mass node`).toBe(true);
    }
    const frames = c.parts.filter((q) => q.kind === "frame");
    expect(frames.length).toBeGreaterThan(0);
    for (const q of frames) expect(q.nodes.length, q.id).toBe(8);
  });

  it("every build-sheet row has a non-empty description", () => {
    expect(c.buildSheet.rows.length).toBeGreaterThan(0);
    for (const row of c.buildSheet.rows) {
      expect(typeof row.description, row.partId).toBe("string");
      expect(row.description.trim().length, row.partId).toBeGreaterThan(0);
    }
  });

  it("all props are finite", () => {
    for (const q of c.parts) {
      for (const [key, v] of Object.entries(q.props)) expect(Number.isFinite(v), `${q.id}.${key} = ${v}`).toBe(true);
    }
    for (const row of c.buildSheet.rows) {
      for (const [key, v] of Object.entries(row.props)) {
        if (typeof v === "number") expect(Number.isFinite(v), `row ${row.partId}.${key} = ${v}`).toBe(true);
      }
      expect(Number.isFinite(row.quantity), row.partId).toBe(true);
    }
  });
});
