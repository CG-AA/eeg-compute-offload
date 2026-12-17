// Tweakpane type shim (docs/plans/viewer.md 3.2, decision K8). Tweakpane 4's own declarations need
// @tweakpane/core, which is not a dependency; these are the members the viewer uses.
import { Pane } from "tweakpane";

export interface TpChange<T> {
  value: T;
  last: boolean;
}
export interface TpBinding<T = unknown> {
  readonly element: HTMLElement;
  disabled: boolean;
  hidden: boolean;
  on(ev: "change", h: (e: TpChange<T>) => void): TpBinding<T>;
  refresh(): void;
  dispose(): void;
}
export interface TpButton {
  readonly element: HTMLElement;
  disabled: boolean;
  on(ev: "click", h: () => void): TpButton;
}
export interface TpFolder {
  readonly element: HTMLElement;
  expanded: boolean;
  hidden: boolean;
  addFolder(p: { title: string; expanded?: boolean }): TpFolder;
  addBinding<O extends object, K extends keyof O>(obj: O, key: K, params?: Record<string, unknown>): TpBinding<O[K]>;
  addButton(p: { title: string; label?: string }): TpButton;
  refresh(): void;
  dispose(): void;
}
/** List bindings also expose their options; slider bindings their range. */
export interface TpListBinding<T = unknown> extends TpBinding<T> {
  options: { text: string; value: unknown }[];
}
export interface TpSliderBinding extends TpBinding<number> {
  min: number;
  max: number;
}

/** `new Pane({ container })` cast to the shim. The runtime object has all these members. */
export function createPane(container: HTMLElement): TpFolder {
  const Ctor = Pane as unknown as new (o: { container: HTMLElement }) => TpFolder;
  return new Ctor({ container });
}
