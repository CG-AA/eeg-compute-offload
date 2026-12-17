// Legend of the 3D view: part-kind swatches, or the colour field's title, unit, gradient and range.
import { clear, el } from "../kit/dom";
import { formatNum } from "../kit/format";
import { rampGradient, theme } from "../theme/theme";
import type { ColourField } from "./types";

const POP_NAMES: [keyof typeof theme.popKind, string][] = [
  ["ss", "ss, spiny stellate"],
  ["sp", "sp, superficial pyramidal"],
  ["ii", "ii, inhibitory interneurons"],
  ["dp", "dp, deep pyramidal"],
];

function item(colour: string, label: string, line?: "solid" | "dashed"): HTMLElement {
  const sw = line
    ? el("span", { class: `sm-swatch sm-swatch-line${line === "dashed" ? " dashed" : ""}`, style: `color:${colour}` })
    : el("span", { class: "sm-swatch", style: `background:${colour}` });
  return el("span", { class: "sm-legend-item" }, [sw, label]);
}

function group(name: string, items: HTMLElement[]): HTMLElement {
  return el("div", { class: "sm-legend-group" }, [el("span", { class: "sm-legend-group-name", text: name }), ...items]);
}

export function createLegend(container: HTMLElement): { set(field: ColourField | null): void } {
  const root = el("div", { class: "sm-legend", testid: "legend", role: "group", "aria-label": "Colour legend" });
  container.append(root);

  function set(field: ColourField | null): void {
    clear(root);
    if (!field) {
      root.dataset.mode = "kind";
      root.append(
        el("p", { class: "sm-legend-title", testid: "legend-title", text: "Colour by part kind" }),
        el("div", { class: "sm-legend-groups" }, [
          group(
            "Masses, by population",
            POP_NAMES.map(([k, label]) => item(theme.popKind[k], label)),
          ),
          group("Sticks", [
            item(theme.stickClass.suspension, "suspension"),
            item(theme.stickClass.intrinsic, "inside a region"),
            item(theme.stickClass.extrinsic, "between regions"),
          ]),
          group("Followers and signal paths", [item(theme.linkSign.excitatory, "excitatory", "solid"), item(theme.linkSign.inhibitory, "inhibitory", "dashed")]),
          group("Other parts", [
            item(theme.partKind.frame, "frame"),
            item(theme.partKind.damper, "damper"),
            item(theme.partKind.sensor, "sensor"),
            item(theme.partKind.driver, "driver"),
            item(theme.partKind.lever, "lever"),
          ]),
        ]),
        el("span", { testid: "legend-min", hidden: true }),
        el("span", { testid: "legend-max", hidden: true }),
      );
      return;
    }
    root.dataset.mode = "field";
    const unit = field.unit ? ` ${field.unit}` : "";
    const extras: HTMLElement[] = [item(theme.noData, "no data")];
    if (field.alarmAbove !== undefined && Number.isFinite(field.alarmAbove)) extras.push(item(theme.alarm, `above ${formatNum(field.alarmAbove)}${unit} (limit)`));
    root.append(
      el("p", { class: "sm-legend-title", testid: "legend-title", text: `${field.label} (${field.unit}${field.scale === "log" ? ", log scale" : ""})` }),
      el("div", { class: "sm-legend-bar", style: `background:${rampGradient(theme.rampSequential)}` }),
      el("div", { class: "sm-legend-range" }, [
        el("span", { testid: "legend-min", text: `${formatNum(field.min)}${unit}` }),
        el("span", { testid: "legend-max", text: `${formatNum(field.max)}${unit}` }),
      ]),
      el("div", { class: "sm-legend-extra" }, extras),
    );
  }

  set(null);
  return { set };
}
