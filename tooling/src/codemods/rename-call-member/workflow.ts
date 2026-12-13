import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import { DEFAULT_PLAN_FILE } from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON plan: `{ "from", "to", "files" }` */
  readonly plan?: string;
}

const LANGUAGES = [
  ["typescript", "**/*.ts"],
  ["tsx", "**/*.tsx"],
] as const;

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { plan: params.plan ?? DEFAULT_PLAN_FILE };
  for (const [language, include] of LANGUAGES) {
    await step(
      `Call the planned member in the planned files (${language})`,
      forEachFile({ include: [include], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
  }
}
