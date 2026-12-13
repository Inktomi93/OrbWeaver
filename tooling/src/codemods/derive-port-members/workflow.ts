import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON that pnpm unwired ports writes (one cluster group with --cluster, or one leg with --leg) */
  readonly targets?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { targets: params["targets"] ?? "reports/unwired/port-targets.json" };
  await step(
    "Derive port members from their owners: TypeScript files",
    forEachFile({ include: ["packages/*/src/**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Derive port members from their owners: TSX files",
    forEachFile({ include: ["packages/*/src/**/*.tsx"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
}
