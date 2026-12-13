import { createFile } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, step } from "codemod/workflow";
import { CLIENT_JSX_SOURCE } from "../../floor/shared-facts/source-globs.ts";
import { clearedFiles, keyedPlanText } from "../keyed-plan.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, readVoiceRows } from "./scripts/codemod.ts";
import { DEFAULT_MAP_FILE } from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target directory, of the keyed plan of adjudicated openings */
  readonly map?: string;
  /** Path, relative to the target directory, of the review's rows by file, line and column: key them into the plan and rewrite nothing */
  readonly positions?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const map = params.map ?? DEFAULT_MAP_FILE;
  const positions = params.positions;
  const transformParams = { map, ...(positions === undefined ? {} : { positions }) };
  const given = positions === undefined ? 0 : await step("Read the review's rows", () => readVoiceRows(positions).length);
  const run = await step(
    positions === undefined ? "Apply adjudicated text voices: Client JSX" : "Key the review's rows: Client JSX",
    forEachFile({ include: CLIENT_JSX_SOURCE, exclude: [], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
  if (positions !== undefined) {
    const keyed = await step("Key the plan", () => keyedPlanText(given, run.outputs));
    await step("Clear the old plan", () => {
      commitChanges(clearedFiles([map]));
      return null;
    });
    await step("Write the keyed plan", () => {
      commitChanges([createFile(map, keyed)]);
      return null;
    });
  }
}
