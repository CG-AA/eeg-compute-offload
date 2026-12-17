// Shared types of the app shell and the dock panels (docs/plans/viewer.md 3.6, verbatim).
import type { Report } from "../../contracts";
import type { SceneView } from "../scene/types";
import type { Store } from "../state/store";
import type { BackendKind } from "../worker/backend";
import type { LabClient, LiveClient } from "../worker/client";
import type {
  AnimView,
  DefaultsView,
  FitView,
  GapView,
  LabInput,
  MachineView,
  MeasuredView,
  ModesView,
  PhysicalView,
  SpectraView,
  SweepView,
  TraceView,
} from "../worker/protocol";
import type { LatencyMeter } from "./latency";

export interface ResultsMap {
  defaults: DefaultsView; spectra: SpectraView; machine: MachineView; anim: AnimView; physical: PhysicalView;
  modes: ModesView; gap: GapView; measured: MeasuredView; fit: FitView; trace: TraceView; sweep: SweepView;
  reports: Record<string, Report>;
}
export interface ResultsStore {
  get<K extends keyof ResultsMap>(key: K): ResultsMap[K] | undefined;
  set<K extends keyof ResultsMap>(key: K, value: ResultsMap[K]): void;
  /** Calls back at once if a value exists, then on every set. */
  on<K extends keyof ResultsMap>(key: K, cb: (value: ResultsMap[K]) => void): () => void;
  /** true from the moment a newer input was submitted until this key is set again. */
  isStale(key: keyof ResultsMap): boolean;
  onStale(cb: (key: keyof ResultsMap, stale: boolean) => void): () => void;
}
export interface AppContext {
  readonly store: Store; readonly results: ResultsStore;
  readonly live: LiveClient; readonly lab: LabClient;
  readonly scene: SceneView; readonly latency: LatencyMeter; readonly backend: BackendKind;
  labInput(): LabInput;                                   // snapshot of table, design, rig
  select(partId: string | null): void;                    // shared selection: 3D view and tables
  toast(kind: "info" | "warn" | "error", text: string): void;
}
export interface PanelHandle { onShow?(): void; onHide?(): void; dispose?(): void }
/** A dock panel. Each src/viewer/panels/<id>/index.ts exports `panel: PanelDef`. */
export interface PanelDef { readonly id: string; readonly title: string; readonly order: number; mount(host: HTMLElement, ctx: AppContext): PanelHandle | void }
