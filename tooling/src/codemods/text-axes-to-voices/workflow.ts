import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { CLIENT_JSX_SOURCE } from "../../eslint/source-globs.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Adjudicated openings */
  readonly map?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { map: params["map"] ?? "codemod-voice-map.json" };
  await step(
    "Apply adjudicated text voices: Client JSX",
    forEachFile({ include: CLIENT_JSX_SOURCE, exclude: [], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
}
