// The machine API (docs/plans/machine.md 4.13, createMachineApi).
import type { MachineApi } from "../../../contracts";
import { defaultParams } from "../defaults";
import { MATERIALS } from "../materials";
import type { ReducedBuilder } from "../types";
import { compileMachine } from "./compile";
import { harmonicResponse } from "./harmonic";
import { machineModes } from "./modes";
import { physicalLoads } from "./physical";
import { makePlant } from "./plant";
import { simulateMachine } from "./simulate";

export function createMachineApi(deps?: { reducedNetwork?: ReducedBuilder }): MachineApi {
  return {
    materials: MATERIALS,
    defaultParams,
    compile: (d, p) => compileMachine(d, p, deps?.reducedNetwork),
    plant: makePlant,
    modes: machineModes,
    simulate: simulateMachine,
    harmonic: harmonicResponse,
    physical: (c, o) => physicalLoads(c, o),
  };
}
