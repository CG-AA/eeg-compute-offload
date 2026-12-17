// Report writer and command-line core (work package exp-spectral). See docs/plans/experiment.md, section 3.3.
export { DISCLAIMER, ReportBuilder } from "./builder";
export type { SeriesEx } from "./builder";
export { renderJson, renderMarkdown } from "./render";
export type { LabMeta } from "./render";
export { runCli } from "./cliCore";
export type { CliApi, CliIo } from "./cliCore";
