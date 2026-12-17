// Build sheet panel (docs/plans/viewer.md 5.4, 4.13): the build-sheet table, totals, CSV and JSON download, print style.
import "./build.css";
import { buildState } from "../../app/buildable";
import type { AppContext, PanelDef, PanelHandle } from "../../app/panelApi";
import { download } from "../../app/files";
import { el } from "../../kit/index";
import type { MachineView } from "../../worker/protocol";
import { BUILD_NOTE, buildSheetJson, buildSheetShopCsv, propColumns, SHEET_CAPTION, shopSheet, totalsText } from "./csv";

/** A number as written in the CSV, rounded to 6 significant digits for the screen. */
function plain(v: number): string {
  return Number.isFinite(v) ? String(Number(v.toPrecision(6))) : String(v);
}

export function mountBuild(host: HTMLElement, ctx: AppContext): PanelHandle {
  const { results, store } = ctx;
  const btnCsv = el("button", { type: "button", class: "sm-btn sm-btn-primary", testid: "btn-build-csv", text: "Download CSV", disabled: true, title: "One line per part group, for a spreadsheet, in the units of the table below (mm, g, ms, N/m)." });
  const btnJson = el("button", { type: "button", class: "sm-btn", testid: "btn-build-json", text: "Download JSON", disabled: true, title: "The build sheet with the design, the table and every limit check, in SI units as the machine reports them (m, kg, s)." });
  const btnPrint = el("button", { type: "button", class: "sm-btn", testid: "btn-build-print", text: "Print", title: "Print the build sheet only." });
  const totals = el("p", { class: "sm-bs-totals", testid: "build-totals", text: "Waiting for the machine ..." });
  const checks = el("p", { class: "sm-bs-checks" });
  const head = el("tr");
  const bodyRows = el("tbody");
  const table = el("table", { class: "sm-bs-table", testid: "build-table" }, [el("caption", { testid: "build-caption", text: SHEET_CAPTION }), el("thead", {}, [head]), bodyRows]);
  const wrap = el("div", { class: "sm-bs" }, [
    el("div", { class: "sm-bs-bar" }, [el("h2", { class: "sm-bs-title", text: "Build sheet" }), el("span", { class: "sm-bs-actions" }, [btnCsv, btnJson, btnPrint])]),
    el("p", { class: "sm-bs-note", text: BUILD_NOTE }),
    totals,
    checks,
    el("div", { class: "sm-bs-scroll" }, [table]),
  ]);
  host.append(wrap);
  host.classList.add("sm-bs-host");

  let current: MachineView | undefined;
  const render = (m: MachineView) => {
    current = m;
    const sheet = shopSheet(m.buildSheet);
    const cols = propColumns(sheet);
    head.replaceChildren(...["Part", "Kind", "Description", "Quantity", ...cols].map((t, i) => el("th", { scope: "col", class: i === 3 || i > 3 ? "sm-bs-num" : "", text: t })));
    bodyRows.replaceChildren(
      ...sheet.rows.map((r) => {
        const tr = el("tr", { "data-part": r.partId, class: "sm-bs-click", tabindex: 0, title: `Show ${r.partId} in 3D` }, [
          el("td", { text: r.partId }),
          el("td", { text: r.kind }),
          el("td", { class: "sm-bs-desc", text: r.description }),
          el("td", { class: "sm-bs-num", text: String(r.quantity) }),
          ...cols.map((k) => {
            const v = r.props[k];
            return el("td", { class: typeof v === "number" ? "sm-bs-num" : "", text: v === undefined ? "" : typeof v === "number" ? plain(v) : v });
          }),
        ]);
        tr.addEventListener("click", () => ctx.select(r.partId));
        tr.addEventListener("keydown", (e) => {
          if (e.key === "Enter") ctx.select(r.partId);
        });
        return tr;
      }),
    );
    totals.textContent = `${sheet.rows.length} line items. Totals: ${totalsText(sheet.totals)}.`;
    const failed = m.checks.filter((c) => !c.ok);
    const limitsText = failed.length === 0 ? `All ${m.checks.length} limit checks pass.` : `${failed.length} of ${m.checks.length} limit checks fail: ${[...new Set(failed.map((c) => c.id))].join(", ")}. See Physical data.`;
    const b = buildState(undefined, m);
    checks.textContent = b.buildable ? limitsText : `${b.summary} ${limitsText}`;
    checks.dataset.state = failed.length ? "fail" : "ok";
    btnCsv.disabled = false;
    btnJson.disabled = false;
  };

  btnCsv.addEventListener("click", () => {
    if (current) download("build-sheet.csv", buildSheetShopCsv(current.buildSheet), "text/csv");
  });
  btnJson.addEventListener("click", () => {
    if (current) download("build-sheet.json", buildSheetJson(current.params, store.get().table, current.buildSheet, current.checks), "application/json");
  });
  btnPrint.addEventListener("click", () => window.print());

  const offs = [
    results.on("machine", render),
    results.onStale((k, stale) => {
      if (k === "machine") wrap.classList.toggle("sm-stale", stale);
    }),
  ];
  return {
    dispose() {
      for (const o of offs) o();
    },
  };
}

export const panel: PanelDef = { id: "build", title: "Build sheet", order: 50, mount: mountBuild };
