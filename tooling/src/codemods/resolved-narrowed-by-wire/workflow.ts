import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import armConnection, { getSelector as armConnectionSelector } from "./scripts/arm-connection.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import retask, { getSelector as retaskSelector } from "./scripts/retask.ts";

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Requests read the protocol from their connection: Chat request literals drop the api",
    forEachFile({ include: ["tests/**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Requests read the protocol from their connection: Re-tasked connections go through the resolver's narrowing",
    forEachFile({ include: ["tests/**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, retask, retaskSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Requests read the protocol from their connection: Chat request literals narrow their connection to their arm",
    forEachFile({ include: ["tests/**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) =>
      runTransform(file, armConnection, armConnectionSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
}
