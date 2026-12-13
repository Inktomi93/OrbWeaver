// The run covers the files `orb/no-hand-spelled-cluster` lints (REACT_SOURCE), and only those.
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { REACT_SOURCE } from "../../floor/shared-facts/source-globs.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON object with `from`, `clusters` (name, classes, file) and `skip` */
  readonly map?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { map: params["map"] ?? "codemod-cluster-map.json" };
  // One extension per step: a `tsx` selector also takes `.ts` files.
  await step(
    "Replace class-token runs with their shared constant by map: TypeScript files",
    forEachFile({ include: REACT_SOURCE.map((glob) => glob.replace("{ts,tsx}", "ts")), exclude: ["**/node_modules/**"], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Replace class-token runs with their shared constant by map: TSX files",
    forEachFile({ include: REACT_SOURCE.map((glob) => glob.replace("{ts,tsx}", "tsx")), exclude: ["**/node_modules/**"], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
}
