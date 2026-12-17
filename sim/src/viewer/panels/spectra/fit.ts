// Spectra plot height from the dock's free height, so that a plot with its title, x-axis labels and legend fits
// the dock at the default desktop size without scrolling inside it. Pure; tested in Node.

/** Smallest and largest canvas height [px] of a spectra plot. */
export const PLOT_HEIGHT = { min: 120, max: 320, initial: 220 } as const;

/**
 * Canvas height for the free height of the dock panel below the plots' top edge (`free`) and the plot's own chrome
 * above and below the canvas (`chrome`: title, axis-label line, legend). Clamped to [min, max]; whole pixels.
 */
export function fitPlotHeight(free: number, chrome: number, min: number = PLOT_HEIGHT.min, max: number = PLOT_HEIGHT.max): number {
  if (!Number.isFinite(free) || !Number.isFinite(chrome)) return PLOT_HEIGHT.initial;
  return Math.round(Math.min(max, Math.max(min, free - chrome)));
}
