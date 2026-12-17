// Node entry of `npm run lab` (docs/plans/experiment.md, section 3.3): the only file of the category that imports a
// Node built-in. Usage: lab <scenario-id | all> [--seed N] [--out DIR] [--smoke]   and   lab --list
import { mkdirSync, writeFileSync } from "node:fs";
import { experiment } from "./index";
import { runCli } from "./report";
import type { CliIo } from "./report";

const io: CliIo = {
  mkdirp: (dir) => {
    mkdirSync(dir, { recursive: true });
  },
  writeFile: (path, text) => writeFileSync(path, text, "utf8"),
  log: (line) => console.log(line),
  error: (line) => console.error(line),
};

process.exitCode = await runCli(process.argv.slice(2), experiment, io);
