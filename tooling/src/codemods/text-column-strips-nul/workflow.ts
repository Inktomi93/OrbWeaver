// The run covers the files whose plain-text-column ban lives in the `DB_SCHEMA_SOURCES` block of `eslint.config.ts`:
// every database's schema.
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { DB_SCHEMA_SOURCES } from "../../floor/shared-facts/source-globs.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Move plain drizzle text columns onto nulFreeText: Schema files",
    forEachFile({ include: DB_SCHEMA_SOURCES, exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
}
