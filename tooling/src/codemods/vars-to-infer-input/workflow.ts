import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON \{ sites: [\{ file, type \}], skip: [\{ type, reason \}] \} plan */
  readonly plan?: string;
  /** rewrite replaces the type arguments; assert appends a type-level equality check per site so a typecheck proves the plan first */
  readonly mode?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { plan: params["plan"] ?? "codemod-vars-to-infer-input.json", mode: params["mode"] ?? "rewrite" };
  await step(
    "Rewrite named input type arguments to inferInput: TypeScript files",
    forEachFile({ include: ["**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Rewrite named input type arguments to inferInput: TSX files",
    forEachFile({ include: ["**/*.tsx"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
}
