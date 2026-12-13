// Applies a reviewed export disposition table. Run it from the repository root, in this order:
//
// 1. `mode=targets` surveys each row's file and writes the targets file: one `<path>#<Name>` per row the survey found
//    whole. A moved row is left out, since `pnpm unwired graph-sites` stops on a target it cannot find.
// 2. `xargs -a codemod-export-targets.txt pnpm unwired graph-sites --out=codemod-export-sites.json` plans every site of
//    each target over the whole tree.
// 3. A dry run, then a real run: survey again, join each row with its sites, and edit. A real run writes every row's
//    outcome to the outcomes file; a dry run returns them.
//
// A run ends failed when an edit order finds nothing to edit: the tree changed after the sites report.

import type { TransformData } from "codemod/ast-grep";
import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, fail, forEachFile, step } from "codemod/workflow";
import { replaceFile } from "../keyed-plan.ts";
import { readPlan } from "../lib/plan.ts";
import { KEYED } from "../lib/positions.ts";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";
import type { EditOrder, RowOutcome, Surveyed } from "./scripts/dispositions.ts";
import { joinRows, readSitesReport, readTable, targetOf } from "./scripts/dispositions.ts";
import {
  DEFAULT_OUTCOMES_FILE,
  DEFAULT_SITES_FILE,
  DEFAULT_TABLE_FILE,
  DEFAULT_TARGETS_FILE,
  EDIT_PASS,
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
  /** Path, relative to the target directory, of the outcomes file a real run writes */
  readonly outcomes?: string;
  /** `targets` writes the targets file and edits nothing; any other value applies the table */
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

const isSurveyed = (value: unknown): value is Surveyed => isRecord(value) && typeof value["key"] === "string" && typeof value["detail"] === "string";

const ordersOf = (key: string, edits: Readonly<Record<string, readonly EditOrder[]>>): number =>
  Object.values(edits).reduce((total, orders) => total + orders.filter((order) => order.key === key).length, 0);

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
    await step("Write the targets file", () => {
      const targets = rows.filter((row) => whole.includes(row.key)).map(targetOf);
      commitChanges([...replaceFile(targetsFile, targets.map((each) => `${each}\n`).join(""))]);
      return null;
    });
    return [];
  }
  const sitesFile = params.sites ?? DEFAULT_SITES_FILE;
  const joined = await step("Join each row with its survey and its sites", () =>
    joinRows(rows, new Map(surveyed.map((each) => [each.key, each])), readPlan(sitesFile, readSitesReport)),
  );
  const orders = JSON.stringify(joined.edits);
  const applied: (TransformData | undefined)[] = [];
  for (const [language, extension] of LANGUAGES) {
    const include = Object.keys(joined.edits).filter((file) => file.endsWith(extension));
    if (include.length === 0) {
      continue;
    }
    const run = await step(
      `Apply the joined orders (${language})`,
      forEachFile({ include, language }, (file) =>
        runTransform(file, codemod, codemodSelector, { params: { pass: EDIT_PASS, orders }, language, targetDir: target }),
      ),
    );
    applied.push(...run.outputs);
  }
  // Every applied row's orders must all have landed, or the table and the tree disagree.
  const short = await step("Check every order landed", () => {
    const keyed = applied.flatMap((data) => listed(data, KEYED));
    const landed = (key: string): number => keyed.filter((entry) => isRecord(entry) && entry["key"] === key).length;
    return joined.outcomes.filter(({ key }) => landed(key) !== ordersOf(key, joined.edits));
  });
  if (short.length > 0) {
    return fail(`the edit orders of ${short.map(({ key }) => key).join(", ")} did not all land; rerun mode=targets and graph-sites on this tree`, {
      output: joined.outcomes,
    });
  }
  if (!dryRun) {
    const outcomesFile = params.outcomes ?? DEFAULT_OUTCOMES_FILE;
    await step("Write every row's outcome", () => {
      commitChanges([...replaceFile(outcomesFile, `${JSON.stringify(joined.outcomes, null, 2)}\n`)]);
      return null;
    });
  }
  return joined.outcomes;
}
