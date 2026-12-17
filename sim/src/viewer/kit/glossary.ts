// One line of plain words for every signal-processing term the viewer shows (docs/plans/viewer.md 3.10).

export type GlossaryKey =
  | "csd"
  | "transfer"
  | "coherence"
  | "phase"
  | "density"
  | "welch"
  | "mar"
  | "logGain"
  | "leadField"
  | "mode"
  | "dampingRatio"
  | "innovation"
  | "relError"
  | "fitBack"
  | "identifiability"
  | "modelTime";

export const GLOSSARY: Readonly<Record<GlossaryKey, string>> = Object.freeze({
  csd: "Cross-spectrum: for each frequency, how strongly two channels move together and with what time shift. The diagonal is each channel's own power.",
  transfer: "Transfer function: how much output you get per unit of drive at each frequency, and how late it arrives.",
  coherence:
    "Coherence: 0 to 1. The share of two channels' motion at one frequency that is common to both. 1 = rigidly linked, 0 = unrelated.",
  phase: "Phase: the time shift between two signals at one frequency, as an angle. 360 degrees is one full cycle.",
  density:
    "Density per Hz, two-sided: power is spread over positive and negative frequencies, as SPM does. Halve-and-double conventions do not change any comparison here.",
  welch: "Welch estimate: cut the record into pieces, take each piece's spectrum, average. More pieces give a smoother but blunter result.",
  mar: "MAR estimate: fit a model that predicts each sample from the last few, then read the spectrum off that model. This is what the paper's pipeline does (order 8).",
  logGain: "Log-gain: a link strength as a natural-log factor on its default. 0 = default, +0.69 = twice, -0.69 = half.",
  leadField: "Lead field: the mix that turns region signals into measured channels. Here it is applied in software after the sensors.",
  mode: "Mode: a shape in which the whole machine vibrates at one frequency if left alone.",
  dampingRatio: "Damping ratio: 1 = returns to rest as fast as possible without overshoot; below 1 it rings.",
  innovation: "Drive spectrum: the random shaking each region receives. The model assumes it gets weaker with frequency.",
  relError:
    "Error: the size of the difference between two sets of spectra divided by the size of the reference, over 4 to 45 Hz. 0 % = identical.",
  fitBack: "Fit back: turn the machine's gain knobs until its spectra match a target, then read the knobs.",
  identifiability: "Identifiability: how clearly each knob shows up in the spectra. A tiny value means the data cannot pin that knob down.",
  modelTime:
    'Model time: the brain model\'s own clock. Machine time = time scale x model time. Frequencies here are in model Hz unless marked "machine".',
});

/** `<p class="sm-help" data-glossary="key">text</p>`. Browser only. */
export function helpLine(key: GlossaryKey): HTMLElement {
  const p = document.createElement("p");
  p.className = "sm-help";
  p.dataset.glossary = key;
  p.textContent = GLOSSARY[key];
  return p;
}
