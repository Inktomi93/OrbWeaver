import type { TransformData } from "codemod/ast-grep";
import { parse } from "codemod/ast-grep";
import { createFile } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, step } from "codemod/workflow";
import { clearedFiles, keyedPlanText } from "../keyed-plan.ts";
import transform, { readSkipPositions } from "./scripts/codemod.ts";
import { DEFAULT_SKIPS_FILE } from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target, of the keyed plan of filter sites left for hand review. */
  readonly skips?: string;
  /** Path, relative to the target, of a JSON array of `<path>:<line>:<ordinal>` filter sites: key them into the skips plan and rewrite nothing. */
  readonly positions?: string;
}

const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const skips = params.skips ?? DEFAULT_SKIPS_FILE;
  const positions = params.positions;
  const transformParams = { skips, ...(positions === undefined ? {} : { positions }) };
  const given = positions === undefined ? 0 : await step("Read the filter sites", () => readSkipPositions(positions).length);
  const outputs: (TransformData | undefined)[] = [];
  for (const [language, include] of [
    ["typescript", "**/*.ts"],
    ["tsx", "**/*.tsx"],
  ] as const) {
    const run = await step(
      `${positions === undefined ? "Prove the population behind every, some, filter and negated optional-chain checks" : "Key the filter sites"} (${language})`,
      forEachFile({ include: [include], exclude: EXCLUDE, language }, async (file) => {
        const result = await transform(parse(file), { params: transformParams, language, targetDir: target });
        if (result !== null && typeof result === "object" && typeof result.edit === "string") {
          file.write(result.edit);
        }
        return result !== null && typeof result === "object" ? result.data : undefined;
      }),
    );
    outputs.push(...run.outputs);
  }
  if (positions !== undefined) {
    const keyed = await step("Key the plan", () => keyedPlanText(given, outputs));
    await step("Clear the old plan", () => {
      commitChanges(clearedFiles([skips]));
      return null;
    });
    await step("Write the keyed plan", () => {
      commitChanges([createFile(skips, keyed)]);
      return null;
    });
  }
}
