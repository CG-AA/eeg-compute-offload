// SPM's fixed values. Citations are file:line in github.com/spm/spm at commit
// 8ea577ddb2e635f05a03521953cd34da3339da61 (toolbox/dcm_meeg/ for the spm_*_cmc, spm_csd_* files).

/** Extrinsic rates E for the classes forward sp->ss, forward sp->dp, backward dp->sp, backward dp->ii [1/s]. spm_fx_cmc.m:46 */
export const E_EXTRINSIC: readonly number[] = [200, 100, 200, 100];

/**
 * Intrinsic rates G1..G10 [1/s]. spm_fx_cmc.m:47 ([4 4 8 4 4 2 4 4 2 1]*200).
 * The comment block spm_fx_cmc.m:125-134 lists G(:,3) as 4; the code uses 8 and is followed.
 */
export const G_INTRINSIC: readonly number[] = [800, 800, 1600, 800, 800, 400, 800, 800, 400, 200];

/** Synaptic time constants for ss, sp, ii, dp [s]. spm_fx_cmc.m:48 ([2 2 16 28]) and :113 (/1000). */
export const TAU0: readonly number[] = [0.002, 0.002, 0.016, 0.028];

/**
 * 0-based columns of G scaled by the free parameters P.G(:, i), i = 0..3:
 * j = [7 2 3 4 ...] (1-based), spm_fx_cmc.m:150-153.
 */
export const G_FREE_COLUMNS: readonly number[] = [6, 1, 2, 3];

/** Sigmoid slope parameter R before exp(P.S); bias 0. spm_fx_cmc.m:89-93. */
export const SIGMOID_R0 = 2 / 3;

/** Finite-difference step of spm_diff. spm_diff.m:39 (dx = exp(-8)), forward difference :171. */
export const SPM_DIFF_DX = Math.exp(-8);

/** Endogenous input scale, U = u * 512. spm_fx_cmc.m:101. */
export const ENDOGENOUS_INPUT_SCALE = 512;

/** Intrinsic and extrinsic delays [s] (di = 1 ms, de = 8 ms). spm_dcm_delay.m:58-64, scaled by exp(P.D) at :68-72. */
export const DELAY_INTRINSIC = 0.001;
export const DELAY_EXTRINSIC = 0.008;

/** Lateral (reciprocal) connections: both directions above exp(-8) are divided by 1 + 4. spm_fx_cmc.m:78-81. */
export const LATERAL_THRESHOLD = Math.exp(-8);
export const LATERAL_DIVISOR = 5;

/** Order of the delay series, Robbins-Monro constant and relative tolerance. spm_dcm_delay.m:35, :136, :137. */
export const SPM_DELAY_ORDER = 256;
export const RM_STEP = 1 / 4;
export const RM_TOL = 1e-6;

/** Regulariser of the final inverse: spm_inv(J, exp(-16)). spm_dcm_delay.m:175, spm_inv.m:29. */
export const SPM_INV_REG = Math.exp(-16);

/** Noise amplitude offset exp(. - 2). spm_csd_mtf_gu.m:72, :77. */
export const NOISE_OFFSET = 2;

/** Prior variance of the extrinsic log-gains. spm_cmc_priors.m:81 (V.A = A/16). */
export const PRIOR_VAR_A = 1 / 16;

/** Value of an extrinsic log-gain outside the mask. spm_cmc_priors.m:80 (E.A = A*32 - 32). */
export const MASKED_LOG_GAIN = -32;

/** Knob bounds for the fit and sliders: 8 prior standard deviations (plan D6). */
export const KNOB_MIN = -2;
export const KNOB_MAX = 2;

/** Default lead-field scale (plan D5). */
export const DEFAULT_LEADFIELD_SCALE = 10 as const;

/** Population kinds in SPM order: state pairs 1-2, 3-4, 5-6, 7-8 of spm_fx_cmc.m:7-14. */
export const KINDS = ["ss", "sp", "ii", "dp"] as const;
export const SS = 0;
export const SP = 1;
export const II = 2;
export const DP = 3;

/** The paper's region names for the 4-region H1 model. */
export const PAPER_REGIONS: readonly string[] = ["Occipital", "Auditory/insula", "Medial temporal", "Precuneus/PCC"];
