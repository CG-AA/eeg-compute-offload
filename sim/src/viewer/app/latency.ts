// The V2 latency meter (docs/plans/viewer.md 4.15): from a control's DOM event to the spectra drawn with it.
export interface LatencySample {
  rev: number;
  controlId: string;
  ms: number;
}

const MAX_SAMPLES = 50;

export class LatencyMeter {
  private marks: { rev: number; controlId: string; t0: number }[] = [];
  private _last: LatencySample | null = null;
  private _samples: LatencySample[] = [];

  /**
   * Called in the control handler, after the store update. A second mark for a revision that already has an
   * open mark is ignored: the measurement starts at the event that made the change, not at a later one.
   */
  mark(rev: number, controlId: string, t0: number): void {
    if (this.marks.some((m) => m.rev === rev)) return;
    this.marks.push({ rev, controlId, t0 });
  }

  /** Called when spectra of input revision `rev` are on the canvas. */
  drawn(rev: number, t1: number): void {
    let best: { rev: number; controlId: string; t0: number } | null = null;
    // the largest revision wins; within one revision the earliest mark (strict `>`)
    for (const m of this.marks) if (m.rev <= rev && (!best || m.rev > best.rev)) best = m;
    if (!best) return;
    this.marks = this.marks.filter((m) => m.rev > rev);
    const s = { rev: best.rev, controlId: best.controlId, ms: t1 - best.t0 };
    this._last = s;
    this._samples.push(s);
    if (this._samples.length > MAX_SAMPLES) this._samples.splice(0, this._samples.length - MAX_SAMPLES);
  }

  get last(): LatencySample | null {
    return this._last;
  }

  get samples(): LatencySample[] {
    return this._samples;
  }
}
