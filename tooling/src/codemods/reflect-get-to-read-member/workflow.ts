import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import { SCOPE } from "./scripts/scope.ts";

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Read object members as unknown: TypeScript files",
    forEachFile(
      {
        include: SCOPE.map((prefix) => `${prefix}**/*.ts`),
        exclude: ["**/node_modules/**", "**/*.d.ts", "**/codemods/**", "**/devtools-frontend/**"],
        language: "typescript",
      },
      (file) => runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Read object members as unknown: TSX files",
    forEachFile(
      { include: SCOPE.map((prefix) => `${prefix}**/*.tsx`), exclude: ["**/node_modules/**", "**/codemods/**", "**/devtools-frontend/**"], language: "tsx" },
      (file) => runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
}
