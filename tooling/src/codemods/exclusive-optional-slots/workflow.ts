// Splits the props interfaces a plan lists into one arm per render mode, visiting only the files the plan names. Write
// the plan from the reviewed groups with the repository root as the target; the header of
// `tooling/src/codemods/exclusive-optional-slots/scripts/codemod.ts` gives its shape.

import { files } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { fail, forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, plannedFiles } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the plan of interfaces to split */
  readonly plan?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { plan: params.plan ?? "codemod-exclusive-optional-slots.json" };
  const named = await step("List the files the plan names", () => (files.exists(transformParams.plan) ? plannedFiles(transformParams.plan) : null));
  if (named === null) {
    fail(`no plan at ${transformParams.plan}: the codemod splits only the interfaces a plan lists`);
  }
  for (const [language, extension] of [
    ["typescript", ".ts"],
    ["tsx", ".tsx"],
  ] as const) {
    await step(
      `Close the planned modes of alternative props (${language})`,
      forEachFile({ include: named.filter((path) => path.endsWith(extension)), language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
  }
}
