import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON object with a `properties` map of old name to \{ name, unit? \} */
  readonly map?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { map: params["map"] ?? "codemod-css-property-map.json" };
  await step(
    "Rename custom-property reads by map: CSS files",
    forEachFile(
      {
        include: ["**/*.css"],
        exclude: ["**/node_modules/**", "**/codemods/*/tests*/**", "**/*.gen.css", "packages/ui/src/styles/theme.css"],
        language: "css",
      },
      (file) => runTransform(file, codemod, codemodSelector, { params: transformParams, language: "css", targetDir: target }),
    ),
  );
}
