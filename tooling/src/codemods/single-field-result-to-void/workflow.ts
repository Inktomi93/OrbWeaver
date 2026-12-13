import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON \{ verbs: [\{ verb, field, resultType, verbFile, serviceFile, routerFile \}] \} plan */
  readonly plan?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { plan: params["plan"] ?? "codemod-single-field-result.json" };
  await step(
    "Turn single-field result verbs into void verbs: TypeScript files",
    forEachFile({ include: ["**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
}
