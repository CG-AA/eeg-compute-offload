// Number formatting with units (docs/plans/viewer.md 3.7).
// formatQty(0.0025, "m") === "2.50 mm"; formatPct(0.00445) === "0.445 %".

/** Units that take an SI prefix. "kg" is written in grams with a prefix. Anything else is printed as given. */
const PREFIXABLE = new Set(["m", "g", "N", "Pa", "Hz", "W", "J", "N/m", "N s/m", "V", "s", "A"]);

const PREFIX: Record<number, string> = {
  [-12]: "p",
  [-9]: "n",
  [-6]: "µ",
  [-3]: "m",
  0: "",
  3: "k",
  6: "M",
  9: "G",
  12: "T",
};

function special(value: number): string | null {
  if (Number.isNaN(value)) return "–";
  if (value === Infinity) return "∞";
  if (value === -Infinity) return "-∞";
  return null;
}

/** `sig` significant figures; integers above 10^sig are printed whole; very small or large values in e-notation. */
export function formatNum(value: number, sig = 3): string {
  const s = special(value);
  if (s !== null) return s;
  if (value === 0) return "0";
  const a = Math.abs(value);
  if (a >= 1e6 || a < 1e-3) return value.toExponential(Math.max(0, sig - 1));
  if (a >= 10 ** sig) return String(Math.round(value));
  return value.toPrecision(sig);
}

/** A fraction as a percentage: formatPct(0.00445) === "0.445 %". */
export function formatPct(fraction: number, sig = 3): string {
  return `${formatNum(fraction * 100, sig)} %`;
}

/** A quantity with an SI-prefixed unit: formatQty(2667, "N/m") === "2.67 kN/m". */
export function formatQty(value: number, unit: string, sig = 3): string {
  let v = value;
  let u = unit;
  if (u === "kg") {
    v = value * 1000;
    u = "g";
  }
  const s = special(v);
  if (s !== null) return u ? `${s} ${u}` : s;
  if (!PREFIXABLE.has(u)) return u ? `${formatNum(v, sig)} ${u}` : formatNum(v, sig);
  if (v === 0) return `0 ${u}`;
  let e3 = Math.floor(Math.log10(Math.abs(v)) / 3) * 3;
  e3 = Math.min(12, Math.max(-12, e3));
  let scaled = v / 10 ** e3;
  let text = scaled.toPrecision(sig);
  // Rounding can carry into the next prefix (999.7 -> "1.00e+3").
  if (Math.abs(Number(text)) >= 1000 && e3 < 12) {
    e3 += 3;
    scaled = v / 10 ** e3;
    text = scaled.toPrecision(sig);
  }
  if (Math.abs(scaled) >= 1e4 || Math.abs(scaled) < 1e-3) text = formatNum(scaled, sig);
  return `${text} ${PREFIX[e3]}${u}`;
}
