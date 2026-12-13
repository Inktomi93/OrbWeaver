// Applies a reviewed export disposition table. Run it from the repository root, in this order:
//
// 1. `mode=targets` surveys each row's file and writes the targets file: one `<path>#<Name>` per row the survey found
//    whole. A moved row is left out, since `pnpm unwired graph-sites` stops on a target it cannot find.
// 2. `xargs -a codemod-export-targets.txt pnpm unwired graph-sites --out=codemod-export-sites.json` plans every site of
//    each target over the whole tree.
// 3. `mode=explain` surveys again, joins each row with its sites and writes the outcomes file and the explained file,
//    editing nothing: a dry run writes no file, and `graph-sites --reconcile --explained` needs the reasons.
// 4. A dry run, then a real run: survey again, join, and edit. A real run writes both files again; a dry run returns the
//    outcomes.
//
// A run ends failed, before it writes any file, when an edit order finds other than its planned sites: the tree changed
// after the sites report, or a specifier the report never planned would go with it.

import type { TransformData } from "codemod/ast-grep";
import { createFile } from "codemod/files";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, fail, forEachFile, step } from "codemod/workflow";
import { clearedFiles } from "../keyed-plan.ts";
import { readPlan } from "../lib/plan.ts";
import { KEYED } from "../lib/positions.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import type { Joined, Matched, RowOutcome, Surveyed } from "./scripts/dispositions.ts";
import { joinRows, readSitesReport, readTable, targetOf, unlanded } from "./scripts/dispositions.ts";
import {
  CHECK_PASS,
  DEFAULT_EXPLAINED_FILE,
  DEFAULT_OUTCOMES_FILE,
  DEFAULT_SITES_FILE,
  DEFAULT_TABLE_FILE,
  DEFAULT_TARGETS_FILE,
  EDIT_PASS,
  EXPLAIN_MODE,
  SURVEY_KEY,
  TARGETS_MODE,
} from "./scripts/plan-file.ts";

interface Params {
  /** Path, relative to the target directory, of the reviewed table: a JSON list of `{ key, disposition }` rows */
  readonly table?: string;
  /** Path, relative to the target directory, of the whole-tree `pnpm unwired graph-sites` report over the targets file */
  readonly sites?: string;
  /** Path, relative to the target directory, of the targets file a `mode=targets` run writes */
  readonly targets?: string;
  /** Path, relative to the target directory, of the outcomes file a real or `mode=explain` run writes */
  readonly outcomes?: string;
  /** Path, relative to the target directory, of the `graph-sites --explained` file a real or `mode=explain` run writes */
  readonly explained?: string;
  /** `targets` writes the targets file, `explain` the outcomes and explained files, and neither edits; any other value applies the table */
  readonly mode?: string;
}

const LANGUAGES = [
  ["typescript", ".ts"],
  ["tsx", ".tsx"],
] as const;

// A local guard: the body may not use `lib/plan.ts` outside a step, since it reads files.
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

const listed = (data: TransformData | undefined, key: string): readonly unknown[] => {
  const value: unknown = isRecord(data) ? data[key] : undefined;
  return Array.isArray(value) ? value.map((entry: unknown) => entry) : [];
};

const isMatched = (value: unknown): value is Matched =>
  isRecord(value) && typeof value["site"] === "string" && typeof value["key"] === "string" && typeof value["matched"] === "number";

const isSurveyed = (value: unknown): value is Surveyed => isRecord(value) && typeof value["key"] === "string" && typeof value["detail"] === "string";

// Runs the edit transform over every file with an order: the check pass reports what each order found and writes
// nothing, the edit pass writes.
async function ordersPass(joined: Joined, target: string, pass: string): Promise<readonly (TransformData | undefined)[]> {
  const orders = JSON.stringify(joined.edits);
  const outputs: (TransformData | undefined)[] = [];
  for (const [language, extension] of LANGUAGES) {
    const include = Object.keys(joined.edits).filter((file) => file.endsWith(extension));
    if (include.length === 0) {
      continue;
    }
    const run = await step(
      `${pass === CHECK_PASS ? "Check" : "Apply"} the joined orders (${language})`,
      forEachFile({ include, language }, (file) => runTransform(file, codemod, codemodSelector, { params: { pass, orders }, language, targetDir: target })),
    );
    outputs.push(...run.outputs);
  }
  return outputs;
}

// Every order must find exactly what the report planned before any file is written, so a refused run leaves the tree
// as it was: no declaration deleted while a barrel still re-exports it.
async function applyOrders(joined: Joined, target: string): Promise<readonly string[]> {
  const checked = await ordersPass(joined, target, CHECK_PASS);
  const short = await step("Check every order finds its planned sites", () =>
    unlanded(joined.edits, checked.flatMap((data) => listed(data, KEYED)).filter(isMatched)),
  );
  if (short.length === 0) {
    await ordersPass(joined, target, EDIT_PASS);
  }
  return short;
}

export default async function main({ params, target, dryRun }: WorkflowContext<Params>): Promise<readonly RowOutcome[]> {
  const table = params.table ?? DEFAULT_TABLE_FILE;
  const rows = await step("Read the table", () => readPlan(table, readTable));
  const files = [...new Set(rows.flatMap((row) => (row.name === null ? [] : [row.path])))];
  const surveyed: Surveyed[] = [];
  for (const [language, extension] of LANGUAGES) {
    const include = files.filter((file) => file.endsWith(extension));
    if (include.length === 0) {
      continue;
    }
    const run = await step(
      `Survey each row's file (${language})`,
      forEachFile({ include, language }, (file) => runTransform(file, codemod, codemodSelector, { params: { table }, language, targetDir: target })),
    );
    surveyed.push(...run.outputs.flatMap((data) => listed(data, SURVEY_KEY)).filter(isSurveyed));
  }
  if (params.mode === TARGETS_MODE) {
    const whole = surveyed.filter((each) => each.refusal === null).map((each) => each.key);
    const targetsFile = params.targets ?? DEFAULT_TARGETS_FILE;
    await step("Clear the targets file", () => {
      commitChanges(clearedFiles([targetsFile]));
      return null;
    });
    await step("Write the targets file", () => {
      const targets = rows.filter((row) => whole.includes(row.key)).map(targetOf);
      commitChanges([createFile(targetsFile, targets.map((each) => `${each}\n`).join(""))]);
      return null;
    });
    return [];
  }
  const sitesFile = params.sites ?? DEFAULT_SITES_FILE;
  const joined = await step("Join each row with its survey and its sites", () =>
    joinRows(rows, new Map(surveyed.map((each) => [each.key, each])), readPlan(sitesFile, readSitesReport)),
  );
  const short = params.mode === EXPLAIN_MODE ? [] : await applyOrders(joined, target);
  if (short.length > 0) {
    return fail(
      `the edit orders of ${short.join(", ")} did not find exactly their planned sites, so nothing was written; rerun mode=targets and graph-sites on this tree`,
      { output: joined.outcomes },
    );
  }
  if (!dryRun) {
    const outcomesFile = params.outcomes ?? DEFAULT_OUTCOMES_FILE;
    const explainedFile = params.explained ?? DEFAULT_EXPLAINED_FILE;
    await step("Clear the outcomes and explained files", () => {
      commitChanges(clearedFiles([outcomesFile, explainedFile]));
      return null;
    });
    await step("Write the outcomes and explained files", () => {
      commitChanges([
        createFile(outcomesFile, `${JSON.stringify(joined.outcomes, null, 2)}\n`),
        createFile(explainedFile, joined.explained.map((line) => `${line}\n`).join("")),
      ]);
      return null;
    });
  }
  return joined.outcomes;
}
