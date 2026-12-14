// Repoints every spelling of a planned file move: module specifiers, comment cites and string-literal paths in the
// TypeScript files, and path cites in the Markdown files. A partial cite follows a move only when the tree holds no
// other file it could name, so the workflow lists the tree's files before it rewrites any.
import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import { partialCites, recite } from "./scripts/cites.ts";
import codemod, { getSelector as codemodSelector, readMoves } from "./scripts/codemod.ts";

interface Params {
  /** Path, relative to the target directory, of the JSON \{ moves: \{ old: new \} \} of target-relative file paths */
  readonly plan?: string;
}

const EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**"];

export default async function main({ params, target }: WorkflowContext<Params>): Promise<void> {
  const plan = params["plan"] ?? "codemod-module-moves.json";
  // A record, since a step's output and a callback's captures are JSON, which keeps no pair's tuple type.
  const moves = Object.entries(await step("Read the plan", () => Object.fromEntries(readMoves(plan))));
  const listed = await step(
    "List the tree's files",
    forEachFile({ include: ["**/*"], exclude: EXCLUDE }, (file) => file.path),
  );
  const partials = await step("Key the partial cites each move rewrites", () => Object.fromEntries(partialCites(moves, listed.outputs)));
  const transformParams = { plan, partials: JSON.stringify(partials) };
  await step(
    "Repoint module specifiers for planned file moves: TypeScript files",
    forEachFile({ include: ["**/*.ts"], exclude: EXCLUDE, language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
  await step(
    "Repoint module specifiers for planned file moves: TSX files",
    forEachFile({ include: ["**/*.tsx"], exclude: EXCLUDE, language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
  await step(
    "Repoint the path cites of the Markdown files",
    forEachFile({ include: ["**/*.md"], exclude: EXCLUDE }, (file) => {
      const planned = new Map(moves);
      const next = recite(file.text, {
        plan: planned,
        file: file.path,
        moved: planned.get(file.path) ?? file.path,
        partials: new Map(Object.entries(partials)),
      });
      if (next !== file.text) {
        file.write(next);
      }
    }),
  );
}
