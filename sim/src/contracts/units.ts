/**
 * Unit conventions. Every boundary between categories uses these; nothing else is allowed
 * to cross a boundary.
 *
 * 1. SI everywhere (m, kg, s, N, Pa). Angles in radians.
 * 2. Frequencies cross boundaries in Hz. rad/s only inside a module.
 * 3. MODEL TIME. The DCM runs in model time. The machine may run slower or faster:
 *      machine time = timeScale * model time        (timeScale = 1 is real time)
 *    Every boundary speaks model time and model frequency. Only the machine category converts,
 *    and it reports physical values (stiffness, stress, Hz of a stick resonance) in machine
 *    units, labelled as such.
 * 4. MODEL UNITS. A population's state v is dimensionless "model volts". On the machine
 *      displacement [m] = metresPerVolt * v
 *    `metresPerVolt` is a design parameter. Transfers and spectra that cross a boundary are
 *    always in model units, so the reference and the machine are directly comparable.
 * 5. TRANSFER. T(f) has shape [F, M, U]: output mode m per unit input u, both in model units,
 *    for inputs u_r (one endogenous drive per region, entering as 512 * u_r in spm_fx_cmc).
 * 6. CROSS-SPECTRUM. Two-sided density per Hz of model frequency:
 *      S(f) = T(f) diag(Gu(f)) T(f)^H + Gn(f) * ones + diag(Gs(f))
 *    exactly as spm_csd_mtf builds it. First index is the unconjugated channel. An estimator
 *    (Welch, AR) must be scaled so that white noise of variance s^2 sampled at fs gives
 *    s^2 / fs per Hz.
 * 7. LOG-GAINS. Knob values are natural-log scalings, as in SPM: effective = prior * exp(knob).
 */

/** Input scaling of endogenous drive in spm_fx_cmc (U = u * 512). */
export const SPM_ENDOGENOUS_INPUT_SCALE = 512;

/** Relative Frobenius error over all entries: |a - b| / |b|. The one error metric of the project. */
export type RelativeError = number;
