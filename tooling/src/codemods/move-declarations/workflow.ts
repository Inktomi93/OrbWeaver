// Moves top-level declarations by plan. Run it from the repository root, so every importer and every door resolves:
//
// 1. Survey each planned source file: what leaves for each destination, with the private helpers only it reads.
// 2. Scan every file for the imports and re-exports that name a moved name.
// 3. Join both into edit orders. One refused row fails the run before any file is written, with every row's outcome.
// 4. Key every site the run reaches, as `pnpm unwired graph-sites --reconcile` reads them from the dry run.
// 5. Edit: the sources, the destinations and the re-exports; create each new destination; then repoint the importers
//    with `move-import-names`, whose transform this workflow runs with an inline plan.
//
// The step between the dry run and the apply is the proof: `graph-sites --trial` on the dry run's edits, and
// `--reconcile` with the run's `keyed` entries, both scoped to every package that reads a moved name.

import type { TransformData } from "codemod/ast-grep";
import { parse } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { createFile, deleteFile, files } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, fail, forEachFile, shell, step } from "codemod/workflow";
import { clearedFiles } from "../keyed-plan.ts";
import importCodemod, { getSelector as importSelector } from "../move-import-names/scripts/codemod.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import type { Joined, RowOutcome, ScannedStatement, SurveyedGroup } from "./scripts/moves.ts";
import { joinGroups, readMovesFile } from "./scripts/moves.ts";
import { DEFAULT_OUTCOMES_FILE, DEFAULT_PLAN_FILE, SCAN_KEY, SUITE_MOVES_FILE, SURVEY_KEY } from "./scripts/plan-file.ts";
import { readSource } from "./scripts/source.ts";

interface Params {
  /** Path, relative to the target directory, of the plan: `{ "moves": [{ "row": "<path>:<Name>", "to": "<path>" }] }` */
  readonly plan?: string;
  /** Path, relative to the target directory, of the outcomes file a real run writes */
  readonly outcomes?: string;
}

const LANGUAGES = [
  ["typescript", ".ts"],
  ["tsx", ".tsx"],
] as const;
// The scan reads every source file an importer may sit in; a library and a codemod fixture import nothing of the tree's.
const SCAN_EXCLUDE = ["**/node_modules/**", "**/codemods/*/tests*/**", "**/dist/**"];

// A local guard: the body may not use `lib/plan.ts` outside a step, since it reads files.
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

const listed = (data: TransformData | undefined, key: string): readonly unknown[] => {
  const value: unknown = isRecord(data) ? data[key] : undefined;
  return Array.isArray(value) ? value.map((entry: unknown) => entry) : [];
};

const isSurveyed = (value: unknown): value is SurveyedGroup =>
  isRecord(value) && typeof value["file"] === "string" && typeof value["to"] === "string" && isRecord(value["departure"]);

const isScanned = (value: unknown): value is ScannedStatement => isRecord(value) && typeof value["file"] === "string" && typeof value["kind"] === "string";

// The top-level names a destination already declares, or null when it does not exist yet.
function declaredAt(path: string): ReadonlySet<string> | null {
  if (!files.exists(path)) {
    return null;
  }
  const source = readSource(parse<TSX>("tsx", files.read(path)).root());
  return new Set(source.statements.flatMap(({ declared }) => declared));
}

const refusalText = (refused: readonly RowOutcome[]): string => refused.map(({ row, outcome, detail }) => `${row} ${outcome}: ${detail}`).join("\n");

export default async function main({ params, target, dryRun }: WorkflowContext<Params>): Promise<readonly RowOutcome[]> {
  const plan = params.plan ?? DEFAULT_PLAN_FILE;
  const moves = await step("Read the plan", () => readMovesFile(plan));
  const sources = [...new Set(moves.map(({ path }) => path))];
  const groups: SurveyedGroup[] = [];
  for (const [language, extension] of LANGUAGES) {
    const include = sources.filter((file) => file.endsWith(extension));
    if (include.length > 0) {
      const run = await step(
        `Survey each source file (${language})`,
        forEachFile({ include, language }, (file) =>
          runTransform(file, codemod, codemodSelector, { params: { pass: "survey", plan }, language, targetDir: target }),
        ),
      );
      groups.push(...run.outputs.flatMap((data) => listed(data, SURVEY_KEY)).filter(isSurveyed));
    }
  }
  const names = JSON.stringify([...new Set(groups.flatMap(({ departure }) => departure.exported))]);
  const scanned: ScannedStatement[] = [];
  for (const [language, extension] of LANGUAGES) {
    const run = await step(
      `Scan the module statements (${language})`,
      forEachFile({ include: [`**/*${extension}`], exclude: SCAN_EXCLUDE, language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: { pass: "scan", names }, language, targetDir: target }),
      ),
    );
    scanned.push(...run.outputs.flatMap((data) => listed(data, SCAN_KEY)).filter(isScanned));
  }
  const joined: Joined = await step("Join the survey with the scan", () => joinGroups(groups, scanned, declaredAt));
  const refused = joined.outcomes.filter(({ outcome }) => outcome !== "moved");
  if (refused.length > 0) {
    return fail(`move-declarations refused ${String(refused.length)} row(s), so nothing was written:\n${refusalText(refused)}`, {
      output: joined.outcomes.map(({ row, outcome, detail }) => ({ row, outcome, detail })),
    });
  }
  await applyMoves(joined, { plan, target });
  if (!dryRun) {
    const outcomes = params.outcomes ?? DEFAULT_OUTCOMES_FILE;
    await step("Clear the outcomes file", () => {
      commitChanges(clearedFiles([outcomes]));
      return null;
    });
    await step("Write the outcomes file", () => {
      commitChanges([createFile(outcomes, `${JSON.stringify(joined.outcomes, null, 2)}\n`)]);
      return null;
    });
    if (Object.keys(joined.suites).length > 0) {
      // The suites travel by `move-module-files` and a `git mv`, after this run repointed what they import.
      // A clear and a create of one path in one step collide, so a plan an earlier run left fails the step.
      await step("Clear the travelling suites' module moves", () => {
        commitChanges(clearedFiles([SUITE_MOVES_FILE]));
        return null;
      });
      await step("Write the travelling suites' module moves", () => {
        commitChanges([createFile(SUITE_MOVES_FILE, `${JSON.stringify({ moves: joined.suites }, null, 2)}\n`)]);
        return null;
      });
    }
  }
  return joined.outcomes;
}

// Key every reached site, edit the sources, destinations and re-exports, create the new destinations, then repoint the
// importers.
async function applyMoves(joined: Joined, { plan, target }: { readonly plan: string; readonly target: string }): Promise<void> {
  const keys = JSON.stringify(joined.keys);
  const orders = JSON.stringify(joined.orders);
  const importMoves = JSON.stringify({ moves: joined.importMoves });
  const importers = [...new Set(joined.importMoves.flatMap(({ files: listedFiles }) => listedFiles))];
  for (const [language, extension] of LANGUAGES) {
    const keyed = Object.keys(joined.keys).filter((file) => file.endsWith(extension));
    if (keyed.length > 0) {
      await step(
        `Key the moved names' sites (${language})`,
        forEachFile({ include: keyed, language }, (file) =>
          runTransform(file, codemod, codemodSelector, { params: { pass: "key", keys }, language, targetDir: target }),
        ),
      );
    }
    const edited = Object.keys(joined.orders).filter((file) => file.endsWith(extension));
    if (edited.length > 0) {
      await step(
        `Move the declarations (${language})`,
        forEachFile({ include: edited, language }, (file) =>
          runTransform(file, codemod, codemodSelector, { params: { pass: "edit", plan, orders }, language, targetDir: target }),
        ),
      );
    }
  }
  const sources = Object.entries(joined.orders).flatMap(([file, { departs }]) => (departs.length > 0 ? [file] : []));
  const emptied = await step("Delete the sources a move left empty", () => {
    // A source left with only its header comment is empty too: the header travelled with its declarations.
    const empty = sources.filter((file) => {
      const left = readSource(parse<TSX>("tsx", files.read(file)).root());
      return left.statements.length === 0 && left.imports.size === 0;
    });
    if (empty.length > 0) {
      commitChanges(empty.map((file) => deleteFile(file)));
    }
    return empty;
  });
  if (emptied.length > 0) {
    // A deleted source the index still lists breaks every check that walks `git ls-files`, so the deletion is staged. A
    // target outside a work tree, such as a fixture copy, has no index to stage it in.
    await step(
      "Stage the deleted sources",
      shell`if git rev-parse --is-inside-work-tree > /dev/null 2>&1; then git rm --cached --quiet --ignore-unmatch -- ${emptied}; fi`,
    );
  }
  const creates = Object.entries(joined.creates);
  if (creates.length > 0) {
    await step("Create the new destinations", () => {
      commitChanges(creates.map(([path, text]) => createFile(path, text)));
      return null;
    });
  }
  for (const [language, extension] of LANGUAGES) {
    const include = importers.filter((file) => file.endsWith(extension));
    if (include.length > 0) {
      await step(
        `Repoint the importers (${language})`,
        forEachFile({ include, language }, (file) =>
          runTransform(file, importCodemod, importSelector, { params: { moves: importMoves }, language, targetDir: target }),
        ),
      );
    }
  }
}
