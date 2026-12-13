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
  /** Path, relative to the target directory, of the keyed plan of sites the lint rule proved redundant */
  readonly sites?: string;
  /** Path, relative to the target directory, of the rule's findings as a JSON array of path:line:column positions: key them into the plan and rewrite nothing */
  readonly positions?: string;
}

const LANGUAGES = [
  ["typescript", "**/*.ts"],
  ["tsx", "**/*.tsx"],
] as const;
const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const sites = params.sites ?? DEFAULT_SITES_FILE;
  const positions = params.positions;
  const transformParams = { sites, ...(positions === undefined ? {} : { positions }) };
  const given = positions === undefined ? 0 : await step("Read the findings", () => readPositionList(positions).length);
  const outputs: (TransformData | undefined)[] = [];
  for (const [language, include] of LANGUAGES) {
    const run = await step(
      `${positions === undefined ? "Drop proven-redundant castId calls" : "Key the findings"} (${language})`,
      forEachFile({ include: [include], exclude: EXCLUDE, language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
    outputs.push(...run.outputs);
  }
  if (positions !== undefined) {
    const keyed = await step("Key the plan", () => keyedPlanText(given, outputs));
    await step("Clear the old plan", () => {
      commitChanges(clearedFiles([sites]));
      return null;
    });
    await step("Write the keyed plan", () => {
      commitChanges([createFile(sites, keyed)]);
      return null;
    });
  }
}
