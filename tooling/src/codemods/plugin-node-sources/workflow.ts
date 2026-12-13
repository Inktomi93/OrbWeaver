import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import nodeSchemas, { getSelector as nodeSchemasSelector } from "./scripts/node-schemas.ts";

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Close the source arms in each declaration world: Surface contract and published SDK",
    forEachFile({ include: ["packages/contracts/src/plugin/ui.ts", "packages/plugin-sdk/shared.d.ts"], exclude: [], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Close the source arms in each declaration world: Registration validators",
    forEachFile({ include: ["packages/contracts/src/plugin/ui.ts"], exclude: [], language: "typescript" }, (file) =>
      runTransform(file, nodeSchemas, nodeSchemasSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
}
