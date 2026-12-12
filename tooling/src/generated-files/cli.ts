// generated-files — the commit hook door for ./table.ts: `pre-commit` regenerates and stages what the staged sources
// reach or refuses with the next step; `post-commit` resets outputs a pathspec commit left stale in the real index.
// The hook runs on every commit, so the first git read imports only the table and the glob matcher; the tool runner,
// the git door and the generators load only when a row applies. That one read spawns git directly instead of through
// tooling/src/floor/git/git.ts: it must see the index the hook names (`GIT_INDEX_FILE`), which the door drops unless a
// caller passes it back, and the door's import graph is the cost this split avoids.
//
// Exit: 0 current · 1 refused · 2 the tool broke · 3 misuse.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { EXIT } from "../floor/cli/exit-contract.ts";
import { matching, nulList, pathspecs, STAGED_PATHS_ARGS } from "./match.ts";
import { GENERATED_FILES } from "./table.ts";

const USAGE = "usage: node tooling/src/generated-files/cli.ts <pre-commit|post-commit>";
const LABEL = "generated-files";
const HOOKS = ["pre-commit", "post-commit"] as const;
type Hook = (typeof HOOKS)[number];
const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const OUTPUTS = GENERATED_FILES.flatMap((row) => row.outputs);

// The paths the hook's own index holds that decide whether any row applies.
const FAST_READS: Readonly<Record<Hook, readonly string[]>> = {
  "pre-commit": STAGED_PATHS_ARGS,
  "post-commit": ["diff", "--cached", "--name-only", "-z", "--", ...pathspecs(OUTPUTS)],
};

function rowsApply(hook: Hook): boolean {
  const paths = nulList(execFileSync("git", FAST_READS[hook], { cwd: REPO_ROOT, encoding: "utf8" }));
  return hook === "post-commit" ? paths.length > 0 : GENERATED_FILES.some((row) => matching(paths, [...row.sources, ...row.outputs]).length > 0);
}

async function fullRun(hook: Hook): Promise<number> {
  const [{ processEnvValue }, { restageCommittedOutputs, syncStagedGenerated }] = await Promise.all([
    import("../floor/process/process-env.ts"),
    import("./index.ts"),
  ]);
  const indexFile = processEnvValue("GIT_INDEX_FILE");
  const index = indexFile === undefined ? {} : { indexFile };
  if (hook === "post-commit") {
    for (const file of restageCommittedOutputs(REPO_ROOT, GENERATED_FILES, index)) {
      process.stdout.write(`${LABEL}: reset ${file} in the index to the committed copy\n`);
    }
    return EXIT.clean;
  }
  const { regenerated, drift, refusals } = syncStagedGenerated(REPO_ROOT, GENERATED_FILES, index);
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

const [named, ...extra] = process.argv.slice(2);
const requested = HOOKS.find((name) => name === named);
if (requested === undefined || extra.length > 0) {
  process.stderr.write(`ARG ERROR    ${USAGE}\n`);
  process.exitCode = EXIT.misuse;
} else {
  let applies: boolean;
  try {
    applies = rowsApply(requested);
  } catch (error) {
    process.stderr.write(`TOOL ERROR (${LABEL}): ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = EXIT.toolError;
    applies = false;
  }
  if (applies) {
    const { runTool } = await import("../floor/cli/run-tool.ts");
    await runTool(() => fullRun(requested));
  }
}
