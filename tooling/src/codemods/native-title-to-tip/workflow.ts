// The run covers the files `orb/no-native-title` lints, and only those: a title elsewhere, such as a CT story that
// renders one on purpose, is not the rule's finding.
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

const RULE_FILES = ["packages/client/src/**/*.tsx", "packages/ui/src/**/*.tsx"];

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Move name-repeating native titles to Tip or delete them: TSX files",
    forEachFile({ include: RULE_FILES, exclude: ["**/node_modules/**"], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
}
