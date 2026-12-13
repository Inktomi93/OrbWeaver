// Rewrites the aliases a plan lists, visiting only the files it names. Write the plan from the `orb/no-inline-union-alias`
// findings with the repository root as the target: `{ "sites": [{ "alias": "<path>:<Alias>", "tuple"?: "<NAME>" }] }`.

import { files } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { fail, forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, plannedFiles } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the plan of aliases to rewrite */
  readonly plan?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { plan: params.plan ?? "codemod-string-union-to-tuple.json" };
  const named = await step("List the files the plan names", () => (files.exists(transformParams.plan) ? plannedFiles(transformParams.plan) : null));
  if (named === null) {
    fail(`no plan at ${transformParams.plan}: the codemod rewrites only the aliases a plan lists`);
  }
  for (const [language, extension] of [
    ["typescript", ".ts"],
    ["tsx", ".tsx"],
  ] as const) {
    await step(
      `Rewrite the planned string unions into tuples (${language})`,
      forEachFile({ include: named.filter((path) => path.endsWith(extension)), language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
  }
}
