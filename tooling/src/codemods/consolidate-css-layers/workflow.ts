import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Consolidate named layers: Authored stylesheets",
    forEachFile(
      { include: ["**/*.css"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**", "**/*.gen.css", "**/theme.css"], language: "css" },
      (file) => runTransform(file, codemod, codemodSelector, { params: transformParams, language: "css", targetDir: target }),
    ),
  );
}
