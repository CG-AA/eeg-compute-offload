// DCM struct, as spm_dcm_csd saves it, to a DCM table plus the extras SPM's prediction needs
// (plan docs/plans/target.md, section 4.16). SPM source: github.com/spm/spm at commit
// 8ea577ddb2e635f05a03521953cd34da3339da61; citations are file:line in that commit.
import type { Csd, DcmTable } from "../../contracts";
import { cellItem, describe, field, toDense, toMatrix, toText } from "./access";
import { MatError } from "./types";
import type { MatValue, SpmExtras, SpmFitDetailed } from "./types";

/** Said in every result: the loaded table alone does not carry SPM's spectral extras (addendum B). */
export const NOTE_EXTRAS_NOT_IN_TABLE =
  "A loaded table played through a plant does not include SPM's structured innovations (P.d) or its filter (P.f); " +
  "only target.extras.spmPredict applies them, using fit.extras.";

/** Log-scaling given to entries outside the mask (spm_cmc_priors.m:80). */
const MASKED_LOG_GAIN = -32;

function missing(path: string): MatError {
  return new MatError("spm-missing-field", `The DCM has no field ${path}; it is required to build the table.`);
}

function unsupported(message: string): MatError {
  return new MatError("spm-unsupported", message);
}

/** Run `fn`; a MatError it throws is rethrown with `path` in front of its message. */
function at<T>(path: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof MatError) throw new MatError(e.code, `${path}: ${e.message}`);
    throw e;
  }
}

function matrix(v: MatValue, path: string): number[][] {
  return at(path, () => toMatrix(v));
}

/** All elements, column-major, of a real numeric or sparse array. */
function vector(v: MatValue, path: string): number[] {
  return at(path, () => {
    const d = toDense(v);
    if (d.im && d.im.some((x) => x !== 0)) throw unsupported(`expected a real array, found ${describe(v)}.`);
    return Array.from(d.re);
  });
}

function scalar(v: MatValue, path: string): number {
  const x = vector(v, path);
  if (x.length !== 1) throw unsupported(`${path}: expected one number, found ${describe(v)}.`);
  return x[0];
}

function text(v: MatValue, path: string): string {
  return at(path, () => toText(v)).trim();
}

function shapeOf(m: number[][]): string {
  return `${m.length}x${m.length ? m[0].length : 0}`;
}

function requireShape(m: number[][], rows: number, cols: number, path: string): void {
  if (m.length !== rows || (rows > 0 && m[0].length !== cols)) {
    throw unsupported(`${path}: expected a ${rows}x${cols} array, found ${shapeOf(m)}.`);
  }
}

/** Pad the columns of `m` with zeros to `cols`; extra columns must be all zero. */
function padColumns(m: number[][], cols: number, path: string): number[][] {
  return m.map((row) => {
    if (row.slice(cols).some((x) => x !== 0)) {
      throw unsupported(`${path}: has ${row.length} columns with non-zero entries beyond column ${cols}; a CMC model has ${cols}.`);
    }
    return Array.from({ length: cols }, (_, j) => (j < row.length ? row[j] : 0));
  });
}

/** Columns of an [rows][k] matrix spread over n regions: k = n as it is, k = 1 repeated. */
function perRegionColumns(m: number[][], n: number, path: string): number[][] {
  const k = m.length ? m[0].length : 0;
  if (k !== n && k !== 1) throw unsupported(`${path}: expected 1 or ${n} columns, found ${shapeOf(m)}.`);
  return m.map((row) => Array.from({ length: n }, (_, r) => row[k === 1 ? 0 : r]));
}

function transpose(m: number[][], cols: number): number[][] {
  return Array.from({ length: cols }, (_, j) => m.map((row) => row[j]));
}

function matMul(a: number[][], b: number[][]): number[][] {
  const inner = b.length;
  const cols = inner ? b[0].length : 0;
  return a.map((row) => {
    const out = new Array<number>(cols).fill(0);
    for (let k = 0; k < inner; k++) {
      const x = row[k];
      if (x === 0) continue;
      for (let j = 0; j < cols; j++) out[j] += x * b[k][j];
    }
    return out;
  });
}

/** The DCM variable: "DCM", else the only struct variable with a field M. */
function findDcm(vars: Record<string, MatValue>): { name: string; dcm: MatValue } {
  const names = Object.keys(vars);
  if (Object.prototype.hasOwnProperty.call(vars, "DCM")) {
    const v = vars.DCM;
    if (v.kind !== "struct" || v.items.length === 0) throw new MatError("mat-no-dcm", `The variable DCM is a ${describe(v)}, not a DCM struct.`);
    return { name: "DCM", dcm: v };
  }
  const candidates = names.filter((n) => {
    const v = vars[n];
    return v.kind === "struct" && v.items.length > 0 && v.fields.includes("M");
  });
  if (candidates.length === 1) return { name: candidates[0], dcm: vars[candidates[0]] };
  const listed = names.length ? names.join(", ") : "none";
  const why = candidates.length > 1 ? `several struct variables have a field M (${candidates.join(", ")})` : "no struct variable has a field M";
  throw new MatError("mat-no-dcm", `No variable named DCM in the file, and ${why}. Variables: ${listed}.`);
}

/** A complex nf x M x M array from the file (column-major) as a row-major CSD [nf, M, M]. */
function csdOf(v: MatValue, hz: readonly number[], path: string): Csd {
  const item = v.kind === "cell" ? at(path, () => cellItem(v, 0)) : v;
  const d = at(path, () => toDense(item));
  const nf = hz.length;
  const total = d.re.length;
  const m = Math.round(Math.sqrt(nf > 0 ? total / nf : 0));
  if (nf === 0 || d.dims[0] !== nf || m * m * nf !== total) {
    throw unsupported(`${path}: expected an array of ${nf} x M x M for ${nf} frequencies, found ${describe(item)}.`);
  }
  const re = new Float64Array(total);
  const im = new Float64Array(total);
  for (let f = 0; f < nf; f++) {
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        const src = f + nf * (i + m * j);
        const dst = (f * m + i) * m + j;
        re[dst] = d.re[src];
        im[dst] = d.im ? d.im[src] : 0;
      }
    }
  }
  return { freqs: Float64Array.from(hz), data: { shape: [nf, m, m], re, im } };
}

/**
 * Map the variables of a saved spectral DCM (CMC model, IMG or LFP spatial model) to a DCM table
 * with delay model "spm", plus SPM's spectral extras, observed and fitted CSD and free energy.
 */
export function dcmToFit(vars: Record<string, MatValue>): SpmFitDetailed {
  const { name: root, dcm } = findDcm(vars);
  const warnings: string[] = [NOTE_EXTRAS_NOT_IN_TABLE];
  if (dcm.kind === "struct" && dcm.items.length > 1) warnings.push(`${root} is a struct array of ${dcm.items.length}; element 1 was read.`);

  const get = (path: string): MatValue | undefined => field(dcm, path);
  const need = (path: string): MatValue => {
    const v = get(path);
    if (v === undefined) throw missing(`${root}.${path}`);
    return v;
  };
  const p = (path: string): string => `${root}.${path}`;

  // 1-2. Model and spatial model (spm_dcm_csd.m:56-65).
  const modelPath = get("options.model") !== undefined ? "options.model" : get("M.dipfit.model") !== undefined ? "M.dipfit.model" : "options.model";
  const model = text(need(modelPath), p(modelPath)).toUpperCase();
  if (model !== "CMC") throw unsupported(`${p(modelPath)} is "${model}"; only the canonical microcircuit (CMC) is supported.`);
  const spatialPath = get("options.spatial") !== undefined ? "options.spatial" : get("M.dipfit.type") !== undefined ? "M.dipfit.type" : "options.spatial";
  const spatialText = text(need(spatialPath), p(spatialPath)).toUpperCase();
  if (spatialText === "ECD") {
    throw unsupported(`${p(spatialPath)} is ECD: the equivalent-current-dipole spatial model needs the head model, which is not available here. Use IMG or LFP.`);
  }
  if (spatialText !== "IMG" && spatialText !== "LFP") throw unsupported(`${p(spatialPath)} is "${spatialText}"; only IMG and LFP are supported.`);
  const spatial: "IMG" | "LFP" = spatialText;

  // 3. Things the table cannot express.
  const X = get("xU.X");
  if (X !== undefined && vector(X, p("xU.X")).some((x) => x !== 0)) {
    throw unsupported(`${p("xU.X")} is not empty: trial-specific effects (B, N) are not supported.`);
  }
  let logDi = 0;
  let logDe = 0;
  const pF = get("M.pF");
  if (pF !== undefined) {
    for (const f of ["E", "G", "T", "R"]) {
      if (field(pF, f) !== undefined) throw unsupported(`${p("M.pF." + f)} is set: custom fixed rates of spm_fx_cmc are not supported.`);
    }
    const pfD = field(pF, "D");
    if (pfD !== undefined) {
      // spm_dcm_delay.m:58-64: di = M.pF.D(1), de = M.pF.D(2) in ms; if either is missing both stay 1 and 8.
      const dd = vector(pfD, p("M.pF.D"));
      if (dd.length >= 2) {
        const [di, de] = dd;
        if (!(di > 0 && de > 0 && Number.isFinite(di) && Number.isFinite(de))) {
          throw unsupported(`${p("M.pF.D")} = [${di}, ${de}] ms: delays must be positive.`);
        }
        logDi = Math.log(di / 1);
        logDe = Math.log(de / 8);
        if (logDi !== 0 || logDe !== 0) warnings.push(`${p("M.pF.D")} = [${di}, ${de}] ms was folded into the table's D.`);
      }
    }
  }
  const nodelay = get("M.nodelay");
  if (nodelay !== undefined && scalar(nodelay, p("M.nodelay")) !== 1) {
    throw unsupported(`${p("M.nodelay")} is not 1: only SPM's default treatment of delays is supported (spm_dcm_delay.m:112-117).`);
  }

  // 4. Parameters: posterior means, else prior means.
  const source: "Ep" | "pE" = get("Ep") !== undefined ? "Ep" : "pE";
  const pPath = source === "Ep" ? "Ep" : "M.pE";
  const P = get(pPath);
  if (P === undefined) throw missing(`${root}.Ep (or ${root}.M.pE)`);
  if (P.kind !== "struct") throw unsupported(`${p(pPath)} is a ${describe(P)}, not a parameter struct.`);
  if (source === "pE") warnings.push(`${root}.Ep is absent: the table holds the prior means ${p("M.pE")}, not a fitted model.`);
  const par = (name: string): MatValue => {
    const v = field(P, name);
    if (v === undefined) throw missing(`${p(pPath)}.${name}`);
    return v;
  };
  const parPath = (name: string): string => `${p(pPath)}.${name}`;

  // 5. Masks from the adjacency matrices DCM.A{1} (forward) and DCM.A{2} (backward)
  //    (spm_cmc_priors.m:63-66).
  const adj = need("A");
  const fwd = matrix(at(p("A"), () => cellItem(adj, 0)), p("A{1}"));
  const n = fwd.length;
  if (n === 0) throw unsupported(`${p("A{1}")} is empty: the model has no regions.`);
  requireShape(fwd, n, n, p("A{1}"));
  const bwd = matrix(at(p("A"), () => cellItem(adj, 1)), p("A{2}"));
  requireShape(bwd, n, n, p("A{2}"));
  const forward = fwd.map((row, t) => row.map((x, s) => t !== s && x !== 0));
  const backward = bwd.map((row, t) => row.map((x, s) => t !== s && x !== 0));

  // 6. Extrinsic log-gains, four classes; entries outside the mask are -32 (spm_cmc_priors.m:80).
  const PA = par("A");
  const A = [0, 1, 2, 3].map((c) => {
    const m = matrix(at(parPath("A"), () => cellItem(PA, c)), `${parPath("A")}{${c + 1}}`);
    requireShape(m, n, n, `${parPath("A")}{${c + 1}}`);
    const mask = c < 2 ? forward : backward;
    return m.map((row, t) => row.map((x, s) => (mask[t][s] ? x : MASKED_LOG_GAIN)));
  }) as unknown as [number[][], number[][], number[][], number[][]];

  // 7. Intrinsic, time-constant, slope and delay log-scalings (spm_cmc_priors.m:121-124).
  const G = padColumns(matrix(par("G"), parPath("G")), 4, parPath("G"));
  if (G.length !== n) throw unsupported(`${parPath("G")}: expected ${n} rows (one per region), found ${G.length}.`);
  const Tm = padColumns(matrix(par("T"), parPath("T")), 4, parPath("T"));
  if (Tm.length !== 1 && Tm.length !== n) throw unsupported(`${parPath("T")}: expected 1 or ${n} rows, found ${Tm.length}.`);
  if (Tm.some((row) => row.some((x, j) => x !== Tm[0][j]))) {
    throw unsupported(`${parPath("T")}: region-specific time constants are not supported (the table has one row of 4).`);
  }
  const T = Tm[0].slice();
  const S = scalar(par("S"), parPath("S"));
  const D = matrix(par("D"), parPath("D"));
  requireShape(D, n, n, parPath("D"));
  // Fold custom base delays: 0.001 * di * exp(D) = 0.001 * exp(D + ln di) (spm_dcm_delay.m:68-72).
  const Dt = D.map((row, t) => row.map((x, s) => x + (t === s ? logDi : logDe)));

  // 8. Innovation and common-noise spectra (spm_csd_mtf_gu.m:45-49, :72).
  const aM = matrix(par("a"), parPath("a"));
  if (aM.length !== 2) throw unsupported(`${parPath("a")}: expected 2 rows (log amplitude, log exponent), found ${shapeOf(aM)}.`);
  const aR = perRegionColumns(aM, n, parPath("a"));
  const a = Array.from({ length: n }, (_, r) => [aR[0][r], aR[1][r]] as [number, number]);
  const bV = vector(par("b"), parPath("b"));
  if (bV.length < 2) throw unsupported(`${parPath("b")}: expected 2 numbers, found ${bV.length}.`);
  const b: [number, number] = [bV[0], bV[1]];

  // 9. Contributing states J (spm_L_priors.m:112, :191-196; spm_lx_erp.m:32-42).
  const PJ = par("J");
  let J: number[][];
  if (PJ.kind === "cell") {
    if (PJ.items.length !== n) throw unsupported(`${parPath("J")}: a cell of ${PJ.items.length} items for ${n} regions.`);
    J = PJ.items.map((item, r) => {
      const row = vector(item, `${parPath("J")}{${r + 1}}`);
      if (row.length !== 8) throw unsupported(`${parPath("J")}{${r + 1}}: expected 8 state weights, found ${row.length}.`);
      return row;
    });
  } else {
    const row = vector(PJ, parPath("J"));
    if (row.length !== 8) throw unsupported(`${parPath("J")}: expected 8 state weights, found ${describe(PJ)}.`);
    J = Array.from({ length: n }, () => row.slice());
  }

  // 10. Lead field [channel][region] (spm_erp_L.m:81-118), then spatial modes (spm_gx_erp.m:22-24).
  if (field(P, "LG") !== undefined) throw unsupported(`${parPath("LG")} is set: an explicit gain matrix is not supported.`);
  let L: number[][];
  if (spatial === "IMG") {
    // L(:, i) = dipfit.G{i} * P.L(:, i)   (spm_erp_L.m:85, :95)
    const PL = matrix(par("L"), parPath("L"));
    const k = PL.length;
    if (k === 0 || PL[0].length !== n) throw unsupported(`${parPath("L")}: expected modes x ${n}, found ${shapeOf(PL)}.`);
    const Gc = need("M.dipfit.G");
    let channels = -1;
    const columns = Array.from({ length: n }, (_, r) => {
      const gPath = `${p("M.dipfit.G")}{${r + 1}}`;
      const Gr = matrix(at(p("M.dipfit.G"), () => cellItem(Gc, r)), gPath);
      if (Gr.length === 0 || Gr[0].length !== k) throw unsupported(`${gPath}: expected channels x ${k}, found ${shapeOf(Gr)}.`);
      if (channels >= 0 && Gr.length !== channels) throw unsupported(`${gPath}: ${Gr.length} channels where earlier sources have ${channels}.`);
      channels = Gr.length;
      return Gr.map((row) => row.reduce((acc, g, q) => acc + g * PL[q][r], 0));
    });
    L = Array.from({ length: channels }, (_, ch) => columns.map((col) => col[ch]));
  } else {
    // L = sparse(1:m, 1:n, P.L, m, n), m = length(P.L), n = dipfit.Ns   (spm_erp_L.m:106-112)
    if (get("M.dipfit.common_source") !== undefined) {
      throw unsupported(`${p("M.dipfit.common_source")} is set: common sources in the LFP model are not supported.`);
    }
    const gains = vector(par("L"), parPath("L"));
    const Ns = get("M.dipfit.Ns");
    if (Ns !== undefined && scalar(Ns, p("M.dipfit.Ns")) !== gains.length) {
      throw unsupported(`${p("M.dipfit.Ns")} differs from the number of LFP gains ${parPath("L")} (${gains.length}).`);
    }
    if (gains.length !== n) throw unsupported(`${parPath("L")}: ${gains.length} LFP gains for ${n} regions.`);
    L = gains.map((g, i) => Array.from({ length: n }, (_, r) => (r === i ? g : 0)));
  }
  const Uv = get("M.U");
  if (Uv !== undefined) {
    const U = matrix(Uv, p("M.U"));
    if (U.length === 1 && U[0].length === 1) {
      L = L.map((row) => row.map((x) => U[0][0] * x));
    } else {
      if (U.length !== L.length) throw unsupported(`${p("M.U")}: ${U.length} rows for a lead field of ${L.length} channels.`);
      L = matMul(transpose(U, U[0].length), L);
    }
  }
  const modes = L.length;
  if (modes === 0) throw unsupported("The lead field has no output modes.");

  // 11. Channel noise: amplitude per mode (column 1 if fewer columns), exponent of column 1
  //     (spm_csd_mtf_gu.m:76-77, spm_csd_mtf.m:128-132).
  const cM = matrix(par("c"), parPath("c"));
  if (cM.length !== 2 || cM[0].length === 0) throw unsupported(`${parPath("c")}: expected 2 rows, found ${shapeOf(cM)}.`);
  const c = Array.from({ length: modes }, (_, m) => [cM[0][m < cM[0].length ? m : 0], cM[1][0]] as [number, number]);

  // 12. Structured innovations and filter (spm_csd_mtf_gu.m:54-57, spm_csd_mtf.m:164-174).
  let d: number[][] = [];
  const Pd = field(P, "d");
  if (Pd !== undefined) {
    const dM = matrix(Pd, parPath("d"));
    d = dM.length === 0 ? [] : perRegionColumns(dM, n, parPath("d"));
  }
  let f: [number, number] = [0, 0];
  const Pf = field(P, "f");
  if (Pf !== undefined) {
    const fV = vector(Pf, parPath("f"));
    if (fV.length < 2) throw unsupported(`${parPath("f")}: expected 2 numbers, found ${fV.length}.`);
    f = [fV[0], fV[1]];
  }
  const gridHz = vector(need("xY.Hz"), p("xY.Hz"));
  if (gridHz.length === 0) throw unsupported(`${p("xY.Hz")} is empty.`);

  // 13. Observed and fitted spectra, free energy (spm_dcm_csd.m:205, :237, :241).
  const yV = get("xY.y");
  const observed = yV !== undefined ? csdOf(yV, gridHz, p("xY.y{1}")) : undefined;
  const hcV = get("Hc");
  const fitted = hcV !== undefined ? csdOf(hcV, gridHz, p("Hc{1}")) : undefined;
  for (const [label, csd] of [["xY.y{1}", observed], ["Hc{1}", fitted]] as const) {
    if (csd && csd.data.shape[1] !== modes) {
      warnings.push(`${p(label)} has ${csd.data.shape[1]} channels but the lead field has ${modes} modes.`);
    }
  }
  const Fv = get("F");
  const freeEnergy = Fv !== undefined ? scalar(Fv, p("F")) : undefined;

  // 14. Region names.
  let regions = Array.from({ length: n }, (_, r) => `R${r + 1}`);
  const sname = get("Sname");
  if (sname !== undefined) {
    let names: string[] | undefined;
    if (sname.kind === "cell") names = sname.items.map((item, r) => text(item, `${p("Sname")}{${r + 1}}`));
    else if (sname.kind === "char") names = sname.rows.map((row) => row.trim());
    if (names && names.length === n) regions = names;
    else warnings.push(`${p("Sname")} does not hold ${n} names; regions are called R1..R${n}.`);
  }

  const table: DcmTable = {
    regions,
    mask: { forward, backward },
    A,
    G,
    T,
    S,
    D: Dt,
    a,
    b,
    c,
    J,
    L,
    delayModel: "spm",
  };
  const extras: SpmExtras = { d, f, gridHz, source, spatial, warnings };
  return { table, observed, fitted, freeEnergy, extras };
}
