// State shared by the three mock APIs of one backend instance.
import type { Csd, KnobSpec, Plant } from "../../contracts";

export interface MockContext {
  readonly delayScale: number;
  /** The knob vector that produced each Csd object a mock plant returned (the mock fit's "truth"). */
  readonly csdKnobs: WeakMap<object, Float64Array>;
}

export function remember(ctx: MockContext, csd: Csd, knobs: ArrayLike<number>): Csd {
  ctx.csdKnobs.set(csd, Float64Array.from(knobs));
  return csd;
}

/** Knob storage shared by the mock plants: values are kept as given, never clamped. */
export class KnobBox {
  private values: Float64Array;
  constructor(readonly specs: readonly KnobSpec[], initial?: ArrayLike<number>) {
    this.values = initial ? Float64Array.from(initial) : Float64Array.from(specs, (k) => k.priorMean);
  }
  get(): Float64Array {
    return this.values.slice();
  }
  set(v: ArrayLike<number>): void {
    if (v.length !== this.specs.length) throw new RangeError(`setKnobs: expected ${this.specs.length} values, got ${v.length}.`);
    this.values = Float64Array.from(v);
  }
  peek(): Float64Array {
    return this.values;
  }
}

export type MockPlant = Plant;
