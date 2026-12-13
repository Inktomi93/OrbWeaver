import type { TransformData } from "codemod/ast-grep";
import { createFile } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, step } from "codemod/workflow";
import { clearedFiles, keyedEntries } from "../keyed-plan.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, editedCount, keyedTargetsText } from "./scripts/codemod.ts";
import { DEFAULT_TARGETS_FILE } from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target directory, of the keyed port plan */
  readonly targets?: string;
  /** Path, relative to the target directory, of the JSON that pnpm unwired ports writes, reports/unwired/port-targets.json (one cluster group with --cluster, or one leg with --leg): key it into the plan and rewrite nothing */
  readonly positions?: string;
}

const LANGUAGES = [
  ["typescript", "packages/*/src/**/*.ts"],
  ["tsx", "packages/*/src/**/*.tsx"],
] as const;
const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const targets = params.targets ?? DEFAULT_TARGETS_FILE;
  const positions = params.positions;
  const transformParams = { targets, ...(positions === undefined ? {} : { positions }) };
  const given = positions === undefined ? 0 : await step("Read the producer's targets", () => editedCount(positions));
  const outputs: (TransformData | undefined)[] = [];
  for (const [language, include] of LANGUAGES) {
    const run = await step(
      `${positions === undefined ? "Derive port members from their owners" : "Key the producer's targets"} (${language})`,
      forEachFile({ include: [include], exclude: EXCLUDE, language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
    outputs.push(...run.outputs);
  }
  if (positions !== undefined) {
    const keyed = await step("Key the plan", () => keyedTargetsText(positions, keyedEntries(given, outputs)));
    await step("Clear the old plan", () => {
      commitChanges(clearedFiles([targets]));
      return null;
    });
    await step("Write the keyed plan", () => {
      commitChanges([createFile(targets, keyed)]);
      return null;
    });
  }
}
