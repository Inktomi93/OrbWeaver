// Renames one declared identifier at every site a `pnpm unwired graph-sites` report plans for it.
//
// 1. Key each planned file's name nodes, editing nothing, and refuse the run when a planned site is not reached: a key
//    the transform cannot meet is a reference the rename would leave on the old name.
// 2. Rename the planned sites in the TypeScript files, then the TSX files.
//
// The report's `doc` sites are listed for `rename-in-comments`, which rewrites comment text.

import { parse } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector, readRename, renameEdits } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON `{ "sites": <graph-sites report path>, "to": <new name> }` */
  readonly config?: string;
}

const LANGUAGES = [
  { language: "typescript", extension: ".ts" },
  { language: "tsx", extension: ".tsx" },
] as const;

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  // Only the params the run was given: the transform reads its default config file otherwise.
  const given = Object.fromEntries(Object.entries(params).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])));
  const plan = await step("Read the config and its sites report", () => readRename(given));
  const planned = Object.keys(plan.sites);
  const reached = new Set<string>();
  for (const { language, extension } of LANGUAGES) {
    const include = planned.filter((path) => path.endsWith(extension));
    if (include.length > 0) {
      const keyed = await step(
        `Key the planned sites of the ${language} files`,
        forEachFile({ include, language }, (file) => renameEdits(parse<TS>(file), plan).reached),
      );
      for (const key of keyed.outputs.flat()) {
        reached.add(key);
      }
    }
  }
  const missed = Object.values(plan.sites)
    .flatMap((keys) => Object.keys(keys))
    .filter((key) => !reached.has(key));
  if (missed.length > 0) {
    throw new Error(`the rename reaches no name node at the planned site(s) ${missed.join(", ")}, so nothing was written`);
  }
  for (const { language, extension } of LANGUAGES) {
    const include = planned.filter((path) => path.endsWith(extension));
    if (include.length > 0) {
      await step(
        `Rename the planned sites of the ${language} files`,
        forEachFile({ include, language }, (file) => runTransform(file, codemod, getSelector, { params: given, language, targetDir: target })),
      );
    }
  }
  if (plan.docs.length > 0) {
    await step("List the doc sites rename-in-comments rewrites", () => plan.docs);
  }
}
