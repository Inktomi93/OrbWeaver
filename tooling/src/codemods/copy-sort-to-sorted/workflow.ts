import type { TransformData } from "codemod/ast-grep";
import { createFile } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, step } from "codemod/workflow";
import { clearedFiles, keyedPlanText } from "../keyed-plan.ts";
import { readPositionList } from "../lib/positions.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import { DEFAULT_SITES_FILE } from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target directory, of the keyed plan */
  readonly sites?: string;
  /** Path, relative to the target directory, of the producer's positions (orb/prefer-to-sorted findings as a JSON array of path:line:column): key them into the plan and rewrite nothing */
  readonly positions?: string;
}

const LANGUAGES = [
  ["typescript", "**/*.ts"],
  ["tsx", "**/*.tsx"],
] as const;
const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const plan = params.sites ?? DEFAULT_SITES_FILE;
  const positions = params.positions;
  const transformParams = { sites: plan, ...(positions === undefined ? {} : { positions }) };
  const given = positions === undefined ? 0 : await step("Read the producer's positions", () => readPositionList(positions).length);
  const outputs: (TransformData | undefined)[] = [];
  for (const [language, include] of LANGUAGES) {
    const run = await step(
      `${positions === undefined ? "Rewrite a copy-then-sort of an array to toSorted" : "Key the positions"} (${language})`,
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
