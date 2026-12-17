// The text above the mode list (docs/FINAL_REVIEW.md, section 4, item 6). The machine marks a mode "population" when
// it is a pole of the operating machine (masses, powered links and follower stages together) and "parasitic" when it
// is a stick or frame mode (src/machine/mapping/runtime/modes.ts). The first kind is not one per population: the
// default 4-region design has 16 populations and 35 such modes. Pure: tested in Node.
import { formatNum } from "../../kit/format";

export function modeNoteText(rows: readonly { kind: "population" | "parasitic" }[], populations: number | null, timeScale: number): string {
  const nPar = rows.filter((r) => r.kind === "parasitic").length;
  const nOp = rows.length - nPar;
  const pops = populations === null ? "" : ` The table has ${populations} populations; one population with its links and follower stage can give more than one mode, so the two counts differ.`;
  return (
    `${rows.length} modes: ${nOp} of the operating machine (masses, powered links and follower stages together; kind "population"), ${nPar} parasitic (stick or frame).${pops} ` +
    `Band top ${formatNum(45 / timeScale)} Hz on the machine. Stick resonances are listed here even when they lie above the limit up to which the machine keeps modes in its transfer.`
  );
}
