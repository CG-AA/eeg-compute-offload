import type { MachineApi } from "../contracts";
import { createMachineApi } from "./mapping/runtime/api";
import { reducedNetwork } from "./mapping/reduced";

export const machine: MachineApi = createMachineApi({ reducedNetwork });
