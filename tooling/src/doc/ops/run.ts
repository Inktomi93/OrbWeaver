// Command dispatch — one arm per DocCommand kind, each returning an exit code. A write verb's refusals
// print to stderr and exit 1 with nothing written; its writes print to stdout, one path per line. `item` and `land`
// print the ids they minted or landed on one summary line instead (`--json` for a script), and no drift.
import { print } from "../../floor/artifacts/artifacts.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { ExitCode } from "../../floor/cli/exit-contract.ts";
import { EXIT } from "../../floor/cli/exit-contract.ts";
import { warn } from "../../floor/cli/log.ts";
import type { CitingLine, DocCommand, MintOutput, NewItemInput, OverviewFilter, ShowView } from "../contract/types.ts";
import { briefLine, sectionsView } from "../lib/item-view.ts";
import { basenameOf, parseNumberedName } from "../lib/names.ts";
import { statsLines } from "../lib/stats.ts";
import type { NextFilter } from "./board.ts";
import { boardStats, drift, nextItems, nextLines, overview, overviewBy, searchItems, searchLines } from "./board.ts";
import { formatDocs, formatTargets } from "./format.ts";
import { regenerateIndexes } from "./indexes.ts";
import type { WriteOutcome } from "./items.ts";
import { checkItems, duplicateWarnings, editItem, newItems, pickItems, readBatch, runWrite, setItems, showItems, stageRetitles } from "./items.ts";
import type { LandOutcome } from "./land.ts";
import { landItems, landMerged, landStaged } from "./land.ts";
import { editPlan, newAdr, newLaw, newPlan } from "./new.ts";
import { removeDocs } from "./remove.ts";
import { due, review } from "./review.ts";
import { setStatus } from "./status.ts";
import { resolveCommitRef, root } from "./tree.ts";

refuseDirectInvocation(import.meta.url, "pnpm doc <verb>");

/** The refusal report: "NOTHING WRITTEN" is said only when nothing was; a refusal that arrives beside writes (a
 *  failed landing commit) is reported as exactly that. */
function refuse(verb: string, outcome: WriteOutcome): ExitCode {
  const banner = outcome.written.length === 0 ? "NOTHING WRITTEN" : `wrote ${String(outcome.written.length)} file(s), then refused`;
  warn(`doc ${verb} — ${banner}; ${String(outcome.refusals.length)} refusal(s):\n${outcome.refusals.map((line) => `  ${line}`).join("\n")}`);
  return EXIT.violations;
}

/** ONE truthful outcome: the written paths first, then the skips, then the refusals. */
function report(verb: string, outcome: WriteOutcome): ExitCode {
  for (const path of outcome.written) {
    print(path);
  }
  for (const line of outcome.skipped ?? []) {
    print(`skipped ${line}`);
  }
  if (outcome.committed !== undefined) {
    print(`committed ${outcome.committed}`);
  }
  for (const { from, to } of outcome.stagedRenames ?? []) {
    print(`staged ${from} -> ${to}: commit both in one commit`);
  }
  if (outcome.refusals.length > 0) {
    return refuse(verb, outcome);
  }
  print(`doc ${verb} — wrote ${String(outcome.written.length)} file(s)`);
  reportCiters(outcome.citers ?? []);
  return EXIT.clean;
}

/** The lines that still cite a doc this write superseded, last, so the author reads them: each is theirs to
 *  re-point at the successor or keep, because a successor may keep the clause the old cite names. */
function reportCiters(citers: readonly CitingLine[]): void {
  if (citers.length === 0) {
    return;
  }
  print(`${String(citers.length)} line(s) still cite a superseded doc — re-point each one or keep it knowingly:`);
  for (const { path, line, target, text } of citers) {
    print(`  ${path}:${String(line)}: cites ${target}: ${text}`);
  }
}

/** `pnpm doc format --write / --check`. Exit 1 = unformatted files under `--check` (a real violation the
 *  push gate reads), or — in EITHER mode — a file the formatter refused because formatting it would
 *  change what it renders or lose a code span the source carried.
 *
 *  THE EXIT CODE OF A REFUSAL IS 1, NEVER 2: a refusal is a VERDICT ABOUT THE DOCUMENT, not a checker
 *  that broke. The two censuses are machine-distinguishable by line prefix, never by prose: a refused
 *  file's line begins `REFUSED `; an unformatted file's line carries the bare path. */
function runFormat(write: boolean, explicit: readonly string[]): ExitCode {
  const files = formatTargets(explicit);
  const outcome = formatDocs(files, write);
  const verb = write ? "doc format --write" : "doc format --check";
  if (outcome.refused.length > 0) {
    warn(`${verb} — ${outcome.refused.length} file(s) REFUSED: formatting them would LOSE CONTENT (repair the markdown, not the formatter):`);
    for (const refusal of outcome.refused) {
      warn(`  REFUSED ${refusal.file}\n    ${refusal.reason.split(/\r?\n/u).join("\n    ")}`);
    }
  }
  if (write) {
    print(`${verb} — formatted ${outcome.dirty.length}/${outcome.scanned} file(s)`);
    return outcome.refused.length > 0 ? EXIT.violations : EXIT.clean;
  }
  // BOTH CENSUSES, ALWAYS — a refusal must never SWALLOW the dirty list.
  if (outcome.dirty.length === 0) {
    if (outcome.refused.length > 0) {
      return EXIT.violations;
    }
    print(`${verb} — ${outcome.scanned} file(s) formatted`);
    return EXIT.clean;
  }
  warn(`${verb} — ${outcome.dirty.length} file(s) not formatted (run \`pnpm format:docs\`):`);
  for (const file of outcome.dirty) {
    warn(`  ${file}`);
  }
  return EXIT.violations;
}

/** Print one brief line per item; returns the refusals. */
function showBrief(ids: readonly number[], repoRoot: string): readonly string[] {
  const { items, refusals } = pickItems(ids, repoRoot);
  for (const item of items) {
    print(briefLine(item));
  }
  return refusals;
}

/** Print each item's file, or only its named sections, under a path header; returns the refusals. */
function showFiles(ids: readonly number[], view: Exclude<ShowView, { mode: "brief" }>, repoRoot: string): readonly string[] {
  const { shown, refusals } = showItems(ids, repoRoot);
  for (const doc of shown) {
    print(`==> ${doc.path} <==`);
    print(view.mode === "sections" ? sectionsView(doc.source, view.sections).join("\n") : doc.source.replace(/\n$/u, ""));
  }
  return refusals;
}

/** `show`: each item's file under a `==> path <==` header, in the order given, or its one brief line, or only the
 *  sections named; an unknown id refuses by name while the others still print. */
function runShow(ids: readonly number[], view: ShowView, repoRoot: string): ExitCode {
  const refusals = view.mode === "brief" ? showBrief(ids, repoRoot) : showFiles(ids, view, repoRoot);
  if (refusals.length > 0) {
    warn(`doc show — ${String(refusals.length)} refusal(s):\n${refusals.map((line) => `  ${line}`).join("\n")}`);
    return EXIT.violations;
  }
  return EXIT.clean;
}

/** What `item` and `land` print on success, for a caller that reads it: the ids on one summary line, or with `json`
 *  one object. Drift is `pnpm doc drift`'s, never printed here. */
interface IdsReport {
  readonly verb: string;
  /** The summary line's text after the verb. */
  readonly summary: string;
  readonly ids: readonly number[];
  readonly json: boolean;
  readonly warnings: readonly string[];
  readonly staged?: LandOutcome["staged"];
}

function idsJson(outcome: WriteOutcome, { verb, ids, warnings, staged }: IdsReport): string {
  return JSON.stringify({
    verb,
    ids: outcome.refusals.length === 0 ? ids : [],
    committed: outcome.committed ?? null,
    skipped: outcome.skipped ?? [],
    refusals: outcome.refusals,
    warnings,
    ...(staged === undefined ? {} : { record: staged.record, closes: staged.closes }),
  });
}

function reportIds(outcome: WriteOutcome, options: IdsReport): ExitCode {
  const { verb, summary, json, warnings, staged } = options;
  for (const line of warnings) {
    warn(`warning: ${line}`);
  }
  if (json) {
    print(idsJson(outcome, options));
  }
  if (outcome.refusals.length > 0) {
    return refuse(verb, outcome);
  }
  if (json) {
    return EXIT.clean;
  }
  for (const line of outcome.skipped ?? []) {
    print(`skipped ${line}`);
  }
  if (outcome.committed !== undefined) {
    print(`committed ${outcome.committed}`);
  }
  print(`doc ${verb} — ${summary}`);
  if (staged !== undefined) {
    print(`\n${staged.record}\n\n${staged.closes}`);
  }
  return EXIT.clean;
}

const idsOfPaths = (paths: readonly string[]): readonly number[] =>
  paths.flatMap((path) => {
    const name = parseNumberedName(basenameOf(path));
    return name === null ? [] : [name.id];
  });

const idList = (ids: readonly number[]): string => (ids.length === 0 ? "nothing" : ids.join(" "));

/** `item`: judge and mint `inputs`, or with `--check` only judge them. Duplicate warnings run before the write, so a
 *  mint never matches its own items. */
function runMint(inputs: readonly NewItemInput[], output: MintOutput, repoRoot: string): ExitCode {
  const warnings = output.dupCheck ? duplicateWarnings(inputs, repoRoot) : [];
  const base = { warnings, json: output.json };
  if (output.check) {
    const outcome = checkItems(inputs, repoRoot);
    return reportIds(outcome, { ...base, verb: "item --check", summary: "no refusal; nothing written", ids: [] });
  }
  const outcome = runWrite(output.commit, repoRoot, () => newItems(inputs, repoRoot));
  const ids = idsOfPaths(outcome.created);
  return reportIds(outcome, { ...base, verb: "item", summary: `minted ${idList(ids)}`, ids });
}

/** A landing's report: the landed ids on one line. The caller reads `pnpm doc drift` for what a landing drained or woke. */
function reportLanding(verb: string, outcome: LandOutcome, json: boolean): ExitCode {
  const ids = outcome.landed ?? [];
  return reportIds(outcome, {
    verb,
    summary: `landed ${idList(ids)}`,
    ids,
    json,
    warnings: [],
    ...(outcome.staged === undefined ? {} : { staged: outcome.staged }),
  });
}

/** `land <id…> --evidence <ref>`: the ref resolves to a short sha before git proves it is on main. */
function runLand(ids: readonly number[], ref: string, json: boolean, repoRoot: string): ExitCode {
  const sha = resolveCommitRef(ref, repoRoot);
  if (sha === null) {
    const refusal = `${ref}: names no commit — --evidence takes a commit sha or any git ref that resolves to one (HEAD, a branch, a tag)`;
    return reportLanding("land", { written: [], created: [], refusals: [refusal], skipped: [] }, json);
  }
  return reportLanding("land", landItems(ids, sha, repoRoot), json);
}

/** `path`: each item's file path, one per line; an unknown id refuses by name while the others still print. */
function runPath(ids: readonly number[], repoRoot: string): ExitCode {
  const { items, refusals } = pickItems(ids, repoRoot);
  for (const item of items) {
    print(item.path);
  }
  if (refusals.length > 0) {
    warn(`doc path — ${String(refusals.length)} refusal(s):\n${refusals.map((line) => `  ${line}`).join("\n")}`);
    return EXIT.violations;
  }
  return EXIT.clean;
}

function runStats(days: number, json: boolean, repoRoot: string): ExitCode {
  const stats = boardStats(days, repoRoot);
  for (const line of json ? [JSON.stringify(stats)] : statsLines(stats)) {
    print(line);
  }
  return EXIT.clean;
}

function runNext(filter: NextFilter, repoRoot: string): ExitCode {
  for (const line of nextLines(nextItems(repoRoot, filter))) {
    print(line);
  }
  return EXIT.clean;
}

/** `search`: the matched items as lines, or with `--json` as one JSON array of the parsed items, for a caller
 *  that reads the board as data. */
function runSearch(filter: OverviewFilter, json: boolean, repoRoot: string): ExitCode {
  const items = searchItems(repoRoot, filter);
  if (json) {
    print(JSON.stringify(items));
    return EXIT.clean;
  }
  for (const line of searchLines(items)) {
    print(line);
  }
  return EXIT.clean;
}

function runDue(patterns: readonly string[], repoRoot: string): ExitCode {
  const docs = due(patterns, repoRoot);
  for (const doc of docs) {
    print(
      `${doc.path}: reviewed ${doc.updated}; changed since: ${doc.changed.map((change) => `${change.path} (${change.date})`).join(", ")} — pnpm doc review ${doc.path}`,
    );
  }
  print(`doc due — ${String(docs.length)} document(s) due for review`);
  return EXIT.clean;
}

/** Run one parsed command against `repoRoot` (the repository by default). */
export function runDocCommand(command: DocCommand, repoRoot = root): ExitCode {
  switch (command.kind) {
    case "help":
      print(command.text);
      return EXIT.clean;
    case "new-adr":
      return report("new adr", newAdr(command, repoRoot));
    case "new-plan":
      return report("new plan", newPlan(command, repoRoot));
    case "new-law":
      return report("new law", newLaw(command, repoRoot));
    case "item":
      return runMint([command.input], command.output, repoRoot);
    case "item-batch":
      return runMint(readBatch(command.from, repoRoot), command.output, repoRoot);
    case "status":
      return report(
        "status",
        setStatus({ status: command.status, paths: command.paths, by: command.by, docKind: command.docKind, blocked: command.blocked }, repoRoot),
      );
    case "set":
      return report(
        "set",
        // A retitle never commits (the parser refuses the pair), so its rename is staged for the caller's commit.
        runWrite(command.commit, repoRoot, () => {
          const outcome = setItems(command.ids, command.patch, repoRoot);
          return command.commit ? outcome : stageRetitles(outcome, repoRoot);
        }),
      );
    case "edit":
      return report(
        "edit",
        runWrite(command.commit, repoRoot, () => editItem(command.id, command.sections, repoRoot)),
      );
    case "edit-plan":
      return report("edit-plan", editPlan(command, repoRoot));
    case "show":
      return runShow(command.ids, command.view, repoRoot);
    case "path":
      return runPath(command.ids, repoRoot);
    case "remove":
      return report("remove", removeDocs(command.targets, repoRoot));
    case "land":
      return runLand(command.ids, command.evidence, command.json, repoRoot);
    case "land-stage":
      return reportLanding("land --stage", landStaged(command.ids, repoRoot), command.json);
    case "land-merged":
      return reportLanding("land --merged", landMerged(repoRoot, undefined, command.headMerge), command.json);
    case "index":
      return report("index", { written: regenerateIndexes(repoRoot), created: [], refusals: [] });
    case "review":
      return report("review", review(command.patterns, repoRoot));
    case "due":
      return runDue(command.patterns, repoRoot);
    case "overview":
      for (const line of command.by === null ? overview(repoRoot, command.filter) : overviewBy(command.by, repoRoot, command.filter)) {
        print(line);
      }
      return EXIT.clean;
    case "search":
      return runSearch(command.filter, command.json, repoRoot);
    case "drift":
      for (const line of drift(repoRoot, command.mode)) {
        print(line);
      }
      return EXIT.clean;
    case "stats":
      return runStats(command.days, command.json, repoRoot);
    case "next":
      return runNext({ plan: command.plan, area: command.area, limit: command.limit }, repoRoot);
    case "format":
      return runFormat(command.write, command.files);
    default:
      return assertNever(command);
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled command ${JSON.stringify(value)}`);
}
