import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON list of threads: callee, from, argument, binders, field, fill and sites */
  readonly plan?: string;
}

const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { plan: params.plan ?? "codemod-thread-parameter.json" };
  for (const [language, include] of [
    ["typescript", "**/*.ts"],
    ["tsx", "**/*.tsx"],
  ] as const) {
    await step(
      `Thread the planned value into each call (${language})`,
      forEachFile({ include: [include], exclude: EXCLUDE, language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
  }
}
