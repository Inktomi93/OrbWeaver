// The run covers the files `orb/no-native-title` lints, and only those: a title elsewhere, such as a CT story that
// renders one on purpose, is not the rule's finding.
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { REACT_SOURCE } from "../../floor/shared-facts/source-globs.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Move name-repeating native titles to Tip or delete them: TSX files",
    // A native title is JSX, so the rule's `.ts` files hold none.
    forEachFile({ include: REACT_SOURCE, exclude: ["**/node_modules/**", "**/*.ts"], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
}
