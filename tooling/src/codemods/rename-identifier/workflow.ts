import { parse } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, step } from "codemod/workflow";
import { renameEdits } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the file that declares the identifier */
  readonly file?: string;
  /** Current name */
  readonly from?: string;
  /** New name */
  readonly to?: string;
}

export default async function main({ params }: WorkflowContext<Params>): Promise<void> {
  // Only the params the run was given: the transform takes a given param over its config file, so an empty default would
  // override the file.
  const renameParams = Object.fromEntries(Object.entries(params).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])));
  // The declaring file is TypeScript; its references reach `.tsx` files through the lookup, so one step covers both.
  await step(
    "Rename the identifier and its references",
    forEachFile({ include: ["**/*.ts"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "typescript" }, (file) => {
      const { own, others } = renameEdits(parse<TS>(file), renameParams);
      if (own.length + others.length > 0) {
        commitChanges([...own, ...others]);
      }
    }),
  );
}
