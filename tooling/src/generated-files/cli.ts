// generated-files — the commit hook door for ./table.ts: `pre-commit` regenerates and stages what the staged sources
// reach or refuses with the next step; `post-commit` resets outputs a pathspec commit left stale in the real index.
// lefthook.yml passes the paths the hook's index lists, so a commit no row applies to costs one node start: the tool
// runner and its heap floor load only when a row applies, and the pass then reads the index itself.
//
// Exit: 0 current · 1 refused · 2 the tool broke · 3 misuse.
import { resolve } from "node:path";
import process from "node:process";
import { EXIT } from "../floor/cli/exit-contract.ts";
import { processEnvValue } from "../floor/process/process-env.ts";
import type { GeneratedFileHook } from "./index.ts";
import { GENERATED_FILE_HOOKS, restageCommittedOutputs, rowsApply, syncStagedGenerated } from "./index.ts";

const USAGE = "usage: node tooling/src/generated-files/cli.ts <pre-commit|post-commit> [path...]";
const LABEL = "generated-files";
const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

function main(hook: GeneratedFileHook): number {
  const indexFile = processEnvValue("GIT_INDEX_FILE");
  const index = indexFile === undefined ? {} : { indexFile };
  if (hook === "post-commit") {
    for (const file of restageCommittedOutputs(REPO_ROOT, index)) {
      process.stdout.write(`${LABEL}: reset ${file} in the index to the committed copy\n`);
    }
    return EXIT.clean;
  }
  const { regenerated, drift, refusals } = syncStagedGenerated(REPO_ROOT, index);
  for (const { row, files } of regenerated) {
    process.stdout.write(`${LABEL}: regenerated and staged ${row}: ${files.join(", ")}\n`);
  }
  if (drift.length > 0) {
    process.stderr.write(`${LABEL}: warning: the regeneration also rewrote lines no staged doc names (drift already on this branch):\n`);
    process.stderr.write(`${drift.map((line) => `  ${line}`).join("\n")}\n`);
  }
  if (refusals.length > 0) {
    process.stderr.write(`${LABEL}: commit refused; a generated file would be stale:\n${refusals.map((reason) => `- ${reason}`).join("\n")}\n`);
    return EXIT.violations;
  }
  return EXIT.clean;
}

const [named, ...paths] = process.argv.slice(2);
const requested = GENERATED_FILE_HOOKS.find((name) => name === named);
if (requested === undefined) {
  process.stderr.write(`ARG ERROR    ${USAGE}\n`);
  process.exitCode = EXIT.misuse;
} else if (rowsApply(requested, paths)) {
  const { runTool } = await import("../floor/cli/run-tool.ts");
  await runTool(() => main(requested));
}
