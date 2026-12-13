// Rewrites the sites a compiler diagnostic log names. Write the log from the target directory first, so its paths are
// relative to the target: `pnpm exec tsc -p <tsconfig> --noEmit --pretty false > codemod-compiler-sites.txt`.
// Only the files the log names are visited.

import { files } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, filesNamed } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the `tsc --pretty false` log */
  readonly log?: string;
  /** Path, relative to the target directory, of the JSON list of rules, one per diagnostic shape */
  readonly rules?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { log: params.log ?? "codemod-compiler-sites.txt", rules: params.rules ?? "codemod-compiler-sites.json" };
  const named = await step("List the files the log names", () => filesNamed(files.read(transformParams.log)));
  for (const [language, extension] of [
    ["typescript", ".ts"],
    ["tsx", ".tsx"],
  ] as const) {
    await step(
      `Rewrite the named sites (${language})`,
      forEachFile({ include: named.filter((path) => path.endsWith(extension)), language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: transformParams, language, targetDir: target }),
      ),
    );
  }
}
