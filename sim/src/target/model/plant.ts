// The digital reference plant (plan 4.13). Supports every delay model, including "spm".
import type { CTensor, Csd, DcmTable, KnobSpec } from "../../contracts";
import { contractDelayMatrix } from "./delayMatrix";
import { lineariseRates } from "./jacobian";
import { knobsOf, knobValues, withKnobs } from "./knobs";
import { rates } from "./rates";
import { csdFromTransfer, spectralModel } from "./spectra";
import { requireUsable, spmOperator } from "./statespace";
import { cloneTable, validateTable } from "./table";
import { checkFreqs, transferElementwise, transferSpm } from "./transfer";
import type { ReferencePlant } from "./types";

function copyTensor(t: CTensor): CTensor {
  return { shape: [...t.shape], re: t.re.slice(), im: t.im.slice() };
}

function sameArray(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The reference: a deep copy of the table plus the current knob vector, which starts at the table's own
 * knob values. Knob values are used as given, never clamped. The linearisation and SPM's delay operator are
 * cached per knob vector, the last transfer per knob vector and frequency grid.
 */
export function referencePlant(table: DcmTable): ReferencePlant {
  validateTable(table);
  const base = cloneTable(table);
  const model = base.delayModel;
  const knobs: readonly KnobSpec[] = knobsOf(base);
  const K = knobs.length;
  let current = knobValues(base);
  const spectra = spectralModel(base);
  const Dc = model === "spm" ? null : contractDelayMatrix(base);

  let version = 0;
  let stateVersion = -1;
  let state: { transfer: (f: Float64Array) => CTensor } | null = null;
  let last: { version: number; freqs: Float64Array; T: CTensor } | null = null;

  const getState = (): { transfer: (f: Float64Array) => CTensor } => {
    if (state && stateVersion === version) return state;
    const tab = withKnobs(base, current);
    if (model === "spm") {
      const { lin, op } = spmOperator(tab);
      state = {
        transfer: (f) => {
          requireUsable(op);
          return transferSpm(lin, op.Jd, op.Bd, f);
        },
      };
    } else {
      const lin = lineariseRates(tab, rates(tab));
      state = { transfer: (f) => transferElementwise(lin, Dc, model, f) };
    }
    stateVersion = version;
    return state;
  };

  const transferInternal = (freqs: ArrayLike<number>): CTensor => {
    const fz = checkFreqs(freqs);
    if (last && last.version === version && sameArray(last.freqs, fz)) return last.T;
    const T = getState().transfer(fz);
    last = { version, freqs: fz, T };
    return T;
  };

  const plant: ReferencePlant = {
    name: `reference(${model})`,
    knobs,
    outputs: base.L.length,
    getKnobs(): Float64Array {
      return current.slice();
    },
    setKnobs(values: ArrayLike<number>): void {
      if (values === null || typeof values !== "object" || values.length !== K) {
        throw new RangeError(`referencePlant.setKnobs: expected ${K} values, got ${values === null || typeof values !== "object" ? String(values) : values.length}`);
      }
      const next = new Float64Array(K);
      for (let i = 0; i < K; i++) {
        const x = values[i];
        if (typeof x !== "number" || !Number.isFinite(x)) throw new RangeError(`referencePlant.setKnobs: value ${i} is not finite (${String(x)})`);
        next[i] = x;
      }
      if (!sameArray(next, current)) {
        current = next;
        version++;
      }
    },
    transfer(freqs: ArrayLike<number>): CTensor {
      return copyTensor(transferInternal(freqs));
    },
    async csd(freqs: ArrayLike<number>): Promise<Csd> {
      const fz = checkFreqs(freqs);
      return csdFromTransfer(transferInternal(fz), fz, spectra);
    },
    currentTable(): DcmTable {
      return withKnobs(base, current);
    },
  };
  return plant;
}
