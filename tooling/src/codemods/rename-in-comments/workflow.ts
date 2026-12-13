import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON object with a `names` map of old to new */
  readonly map?: string;
}

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const transformParams = { map: params["map"] ?? "codemod-comment-map.json" };
  await step(
    "Rename names inside comments by map: TypeScript files",
    forEachFile(
      {
        include: ["**/*.ts"],
        exclude: ["**/node_modules/**", "**/codemods/*/tests*/**", "**/*.gen.ts", "packages/ui/src/tokens/index.ts"],
        language: "typescript",
      },
      (file) => runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Rename names inside comments by map: TSX files",
    forEachFile({ include: ["**/*.tsx"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
  await step(
    "Rename names inside comments by map: CSS files",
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
