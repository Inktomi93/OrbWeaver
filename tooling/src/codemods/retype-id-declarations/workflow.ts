import type { TransformData } from "codemod/ast-grep";
import { createFile } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, step } from "codemod/workflow";
import { clearedFiles, keyedPlanText } from "../keyed-plan.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, readBrandFlowRows } from "./scripts/codemod.ts";
import { DEFAULT_ROWS_FILE } from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target directory, of the keyed plan */
  readonly rows?: string;
  /** Path, relative to the target directory, of the producer's positions (the brand-flow lens's rows by file, line and name): key them into the plan and rewrite nothing */
  readonly positions?: string;
}

const LANGUAGES = [
  ["typescript", "**/*.ts"],
  ["tsx", "**/*.tsx"],
] as const;
const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const plan = params.rows ?? DEFAULT_ROWS_FILE;
  const positions = params.positions;
  const transformParams = { rows: plan, ...(positions === undefined ? {} : { positions }) };
  const given = positions === undefined ? 0 : await step("Read the producer's positions", () => readBrandFlowRows(positions).length);
  const outputs: (TransformData | undefined)[] = [];
  for (const [language, include] of LANGUAGES) {
    const run = await step(
      `${positions === undefined ? "Retype id-named string declarations as their brand" : "Key the positions"} (${language})`,
      forEachFile({ include: [include], exclude: EXCLUDE, language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
    outputs.push(...run.outputs);
  }
  if (positions !== undefined) {
    const keyed = await step("Key the plan", () => keyedPlanText(given, outputs));
    await step("Clear the old plan", () => {
      commitChanges(clearedFiles([plan]));
      return null;
    });
    await step("Write the keyed plan", () => {
      commitChanges([createFile(plan, keyed)]);
      return null;
    });
  }
}
