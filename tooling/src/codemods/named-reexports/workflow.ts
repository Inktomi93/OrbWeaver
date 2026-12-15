// Replaces every package front door's `export * from` with named re-exports from a checker-built plan.
//
// The plan step runs `scripts/plan.ts` over the target with the TypeScript checker and writes the plan file; a target
// that already carries a plan file (a fixture or a hand-run plan) uses it as is. A dry run over a target without a plan
// file has nothing to preview. A real run deletes the plan file it created after the rewrites.

import { deleteFile, files } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, shell, step } from "codemod/workflow";
import { join } from "path";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the plan file to read or write */
  readonly plan?: string;
}

const DEFAULT_PLAN_FILE = "codemod-named-reexports.json";
const LANGUAGES = [
  ["typescript", ".ts"],
  ["tsx", ".tsx"],
] as const;

// The door paths a plan file names, checked only enough for the workflow to pick the files it edits; the transform
// validates the full plan before reading any export list.
function plannedDoors(text: string): readonly string[] {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || !("doors" in parsed) || !Array.isArray(parsed.doors)) {
    throw new Error("named-reexports plan: doors must be a list");
  }
  return parsed.doors.map((door: unknown) => {
    if (typeof door !== "object" || door === null || !("file" in door) || typeof door.file !== "string") {
      throw new Error("named-reexports plan: every door must name a file");
    }
    return door.file;
  });
}

export default async function main({ params, target, dryRun }: WorkflowContext<Params>): Promise<void> {
  const planFile = params.plan ?? DEFAULT_PLAN_FILE;
  const exists = await step("Check for an export plan", () => files.exists(planFile));
  if (!exists) {
    if (dryRun) {
      return;
    }
    const script = join(import.meta.dirname, "scripts/plan.ts");
    await step("Plan named re-exports", shell`node ${script} --root=${target} --out=${join(target, planFile)}`);
  }
  const doors = await step("Read the export plan", () => plannedDoors(files.read(planFile)));
  for (const [language, extension] of LANGUAGES) {
    const include = doors.filter((file) => file.endsWith(extension));
    if (include.length === 0) {
      continue;
    }
    await step(
      `Rewrite star exports with named re-exports (${language})`,
      forEachFile({ include, language }, (file) => runTransform(file, codemod, codemodSelector, { params: { plan: planFile }, language, targetDir: target })),
    );
  }
  if (!(dryRun || exists)) {
    await step("Remove the export plan", () => {
      commitChanges([deleteFile(planFile)]);
      return null;
    });
  }
}
