import type { TransformData } from "codemod/ast-grep";
import { createFile } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, step } from "codemod/workflow";
import { clearedFiles, keyedEntries } from "../keyed-plan.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, positionCount, sitedPlanText } from "./scripts/codemod.ts";
import { DEFAULT_PLAN_FILE } from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON \{ rewrites: [\{ literal, expression, binding, from, files, sites? \}] \} plan */
  readonly plan?: string;
  /** Path, relative to the target directory, of the same plan with ESLint's `at` positions: key them into `sites`, write the plan and rewrite nothing */
  readonly positions?: string;
}

const LANGUAGES = [
  ["typescript", "**/*.ts"],
  ["tsx", "**/*.tsx"],
] as const;
const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const plan = params.plan ?? DEFAULT_PLAN_FILE;
  const positions = params.positions;
  const transformParams = { plan, ...(positions === undefined ? {} : { positions }) };
  const given = positions === undefined ? 0 : await step("Read the at positions", () => positionCount(positions));
  const outputs: (TransformData | undefined)[] = [];
  for (const [language, include] of LANGUAGES) {
    const run = await step(
      `${positions === undefined ? "Rewrite string literals to a production binding by plan" : "Key the at positions"} (${language})`,
      forEachFile({ include: [include], exclude: EXCLUDE, language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
    outputs.push(...run.outputs);
  }
  if (positions !== undefined) {
    const keyed = await step("Key the plan", () => sitedPlanText(positions, keyedEntries(given, outputs)));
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
