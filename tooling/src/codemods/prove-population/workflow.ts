import { parse } from "codemod/ast-grep";
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import transform from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target, of a JSON array of `<path>:<line>:<ordinal>` filter sites left for hand review. */
  readonly skips?: string;
}

const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { skips: params.skips ?? "codemod-prove-population-skips.json" };
  for (const [language, include] of [
    ["typescript", "**/*.ts"],
    ["tsx", "**/*.tsx"],
  ] as const) {
    await step(
      `Prove the population behind every, some, filter and negated optional-chain checks (${language})`,
      forEachFile({ include: [include], exclude: EXCLUDE, language }, async (file) => {
        const result = await transform(parse(file), { params: transformParams, language, targetDir: target });
        if (result !== null && typeof result === "object" && typeof result.edit === "string") {
          file.write(result.edit);
        }
        return result !== null && typeof result === "object" ? result.data : undefined;
      }),
    );
  }
}
