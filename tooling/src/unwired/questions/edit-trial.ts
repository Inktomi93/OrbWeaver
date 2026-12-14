// `pnpm unwired graph-sites --trial=<dry run>`: a codemod dry run's edits loaded into a throwaway snapshot of the merged
// program, and every error the edits add, keyed to the site plan.
//
// - A dry run's `run_diff` event carries a unified diff, not the new text, so each diff is applied to the program's own
//   text of the file; a hunk whose old lines differ from the file refuses that file, never the run.
// - A snapshot checks the edited files and every file an edit can break (`ImportGraph.readers`), packs at most
//   EDITS_PER_SNAPSHOT edited files, and an error a pack adds is owned by bisecting the pack's files: an error no half
//   adds alone is `combined`.
// - Every run plants one error of its own (CONTROL_TEXT) into the first edited file's text and must see it come back;
//   a run that misses it has no verdict.
// - The codemod CLI cuts a long diff short and keeps its hunk header; a hunk whose body holds fewer lines than its header
//   counts refuses its file, since its text is a fragment. A codemod with a large created file runs for real into a
//   scratch checkout instead, and the trial reads that checkout's whole changes from git (`readAppliedTree`).
// - A diff whose one hunk adds lines to nothing creates a file, such as a moved declaration's new home: the snapshot
//   holds its text, the trial checks it, and its errors are placed by that text, since the program has no parse of it.

import { readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import type { Node } from "@typescript/native/ast";
import { isSourceFile, isStatement } from "@typescript/native/ast";
import type { APIRequestGenerator, Diagnostic } from "@typescript/native/sync";
import { execGit } from "../../floor/git/git.ts";
import { editorLineOf, lineStartsOf } from "../../floor/typescript/editor-lines.ts";
import type { Splice } from "../../floor/typescript/import-graph.ts";
import { addedErrors, diagnosticKey, ImportGraph, spliced } from "../../floor/typescript/import-graph.ts";
import type { NativeWorld } from "../engine/native.ts";
import type { SiteKind } from "./trial.ts";
import { editedSiteKind, touching } from "./trial.ts";

/** One file a dry run changed, by its repository path, with its unified diff. */
export interface DryRunEdit {
  readonly file: string;
  readonly diff: string;
}

/** Why an edited file is not in the trial: its diff does not apply to the program's text, the dry run cut its diff
 *  short, or the merged program does not hold it. */
export const EDIT_REFUSALS = ["diff-mismatch", "diff-truncated", "outside-program"] as const;
type EditRefusal = (typeof EDIT_REFUSALS)[number];

/** An error the edits added: where it sits in the unedited tree, its code and first line, what its site does, the
 *  edited file whose edit adds it (`combined` when no file adds it alone), the site's scope as a path and its
 *  enclosing names, and the planned site it sits on or beside, when the run planned one. */
export interface EditError {
  readonly at: string;
  readonly code: number;
  readonly text: string;
  readonly kind: SiteKind;
  readonly cause: string;
  readonly scope: string;
  readonly site: string | null;
}

/** A planned site's place, for keying an error to the plan. */
export interface PlannedPlace {
  readonly key: string;
  readonly file: string;
  readonly start: number;
  readonly end: number;
  /** The statement around the site. */
  readonly statement: { readonly start: number; readonly end: number };
}

/** Whether the run's own planted error came back. */
const CONTROLS = ["caught", "missed", "no-edits"] as const;
type Control = (typeof CONTROLS)[number];

export interface EditTrialReport {
  readonly edited: readonly string[];
  readonly refused: readonly { readonly file: string; readonly why: EditRefusal }[];
  /** The files the snapshots checked, edited ones included. */
  readonly checked: number;
  readonly snapshots: number;
  /** The first syntax error of each edited file that does not parse; such a file leaves its pack. */
  readonly syntax: readonly { readonly file: string; readonly text: string }[];
  readonly errors: readonly EditError[];
  readonly control: Control;
}

const RUN_DIFF = "run_diff";
const COMBINED = "combined";
// A snapshot pays a fixed price whatever it edits, so many edited files share one, and only a pack with an error splits.
const EDITS_PER_SNAPSHOT = 256;
// A line no edit can make legal: a number given a string.
const CONTROL_TEXT = '\nconst __editTrialControl: number = "control";\n';
const NO_NEWLINE = "\\";
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/u;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** The edits of a dry run's `--format jsonl` stream, each path read under `target`, the run's `-t` from the root. */
export function readDryRun(stream: string, target: string): readonly DryRunEdit[] {
  return stream
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      const event: unknown = JSON.parse(line);
      if (!isRecord(event) || event["event"] !== RUN_DIFF || typeof event["path"] !== "string" || typeof event["diff"] !== "string") {
        return [];
      }
      return [{ file: posix.join(target, event["path"]), diff: event["diff"] }];
    });
}

// A git diff's file header, `+++ b/<path>`, or `--- a/<path>` for a deleted file whose new side is /dev/null.
const DIFF_FILE = /^(?:\+\+\+ b|--- a)\/(.+)$/mu;
const DIFF_START = "diff --git ";
// A whole-tree move's diff runs to tens of megabytes.
const DIFF_BUFFER = 536_870_912;

// A created file as a diff of one hunk that adds every line to nothing, the shape a dry run reports.
function creationDiff(text: string): string {
  const lines = text.split("\n");
  const closed = lines.at(-1) === "";
  const body = closed ? lines.slice(0, -1) : lines;
  return [`@@ -0,0 +1,${String(body.length)} @@`, ...body.map((line) => `+${line}`), ...(closed ? [] : [`${NO_NEWLINE} No newline at end of file`]), ""].join(
    "\n",
  );
}

/** The edits of a codemod run for real into `checkout`, a git checkout of the program's own commit: every tracked
 *  change as git's whole diff, which no CLI cuts short, and every untracked file as created. Paths are
 *  repository-relative, as the checkout mirrors the root. */
export function readAppliedTree(checkout: string): readonly DryRunEdit[] {
  const changed = execGit(checkout, ["diff", "HEAD", "--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"], {
    maxBuffer: DIFF_BUFFER,
  })
    .split(/^(?=diff --git )/mu)
    .filter((part) => part.startsWith(DIFF_START))
    .flatMap((part) => {
      const file = DIFF_FILE.exec(part.slice(0, part.indexOf("@@")))?.[1];
      const hunks = part.indexOf("\n@@");
      return file === undefined || hunks === -1 ? [] : [{ file, diff: part.slice(hunks + 1) }];
    });
  const created = execGit(checkout, ["ls-files", "--others", "--exclude-standard", "-z"])
    .split("\0")
    .filter((file) => file !== "")
    .map((file) => ({ file, diff: creationDiff(readFileSync(join(checkout, file), "utf8")) }));
  return [...changed, ...created];
}

// One hunk's old and new lines, each with its newline unless a no-newline marker follows it.
interface Hunk {
  readonly oldStart: number;
  readonly oldCount: number;
  readonly old: string;
  readonly next: string;
  /** Whether the body holds every line its header counts: the codemod CLI cuts a long diff short, header intact. */
  readonly whole: boolean;
}

// The sides a hunk body line belongs to, by its first character: context to both, `-` to the old, `+` to the new.
const SIDES: Readonly<Record<string, { readonly old: boolean; readonly next: boolean }>> = {
  " ": { old: true, next: true },
  "-": { old: true, next: false },
  "+": { old: false, next: true },
};

// One hunk body line onto its sides; a line the next marks with no newline at the end of the file has none.
function addLine(hunk: { readonly old: string[]; readonly next: string[] }, line: string, following: string | undefined): void {
  const side = SIDES[line.charAt(0)];
  if (side === undefined) {
    return;
  }
  const text = `${line.slice(1)}${following?.startsWith(NO_NEWLINE) === true ? "" : "\n"}`;
  if (side.old) {
    hunk.old.push(text);
  }
  if (side.next) {
    hunk.next.push(text);
  }
}

function hunksOf(diff: string): readonly Hunk[] {
  const lines = diff.split("\n");
  const hunks: { oldStart: number; oldCount: number; newCount: number; old: string[]; next: string[] }[] = [];
  for (const [at, line] of lines.entries()) {
    const header = HUNK.exec(line);
    if (header !== null) {
      const count = (text: string | undefined): number => (text === undefined ? 1 : Number(text));
      hunks.push({ oldStart: Number(header[1]), oldCount: count(header[2]), newCount: count(header[3]), old: [], next: [] });
      continue;
    }
    const hunk = hunks.at(-1);
    if (hunk !== undefined) {
      addLine(hunk, line, lines[at + 1]);
    }
  }
  return hunks.map(({ oldStart, oldCount, newCount, old, next }) => ({
    oldStart,
    oldCount,
    old: old.join(""),
    next: next.join(""),
    whole: old.length === oldCount && next.length === newCount,
  }));
}

/** A unified diff as splices of `base`, or null when a hunk's old lines are not the base's. */
export function diffSplices(base: string, diff: string): readonly Splice[] | null {
  const starts = lineStartsOf(base);
  const splices: Splice[] = [];
  for (const { oldStart, oldCount, old, next } of hunksOf(diff)) {
    // A hunk that removes no line inserts after its start line.
    const line = oldCount === 0 ? oldStart : oldStart - 1;
    const start = starts[line] ?? base.length;
    if (base.slice(start, start + old.length) !== old) {
      return null;
    }
    splices.push({ start, end: start + old.length, text: next });
  }
  return splices;
}

// One edited file ready to load: its new text, the splices that make it, and whether the dry run created it.
interface Loaded {
  readonly file: string;
  readonly splices: readonly Splice[];
  readonly text: string;
  readonly created: boolean;
}

// One snapshot's outcome: each edited file that does not parse, and the errors the rest added.
interface Outcome {
  readonly syntax: readonly { readonly file: string; readonly text: string }[];
  readonly added: readonly { readonly diagnostic: Diagnostic; readonly pos: number }[];
}

const firstLine = (text: string): string => text.split("\n")[0] ?? text;

class EditTrial {
  readonly #world: NativeWorld;
  readonly #root: string;
  readonly #imports: ImportGraph;
  readonly #base = new Map<string, readonly Diagnostic[]>();
  readonly #checked = new Set<string>();
  // The files a dry run creates: the program holds none, so they have no base errors and no import readers yet.
  readonly #created = new Set<string>();
  snapshots = 0;

  constructor(world: NativeWorld, root: string) {
    this.#world = world;
    this.#root = root;
    this.#imports = ImportGraph.build(world.program, (requests) => world.batch(requests), world.files, world.resolvedImports());
  }

  #absolute(file: string): string {
    return resolve(this.#root, file);
  }

  // The edited files and each file an edit of them can break, as the program holds them, and every created file, which
  // no file of the program reads yet.
  #checkedFor(edited: readonly string[]): readonly string[] {
    const held = edited.filter((file) => !this.#created.has(file));
    const readers = held.flatMap((file) => this.#imports.readers(this.#absolute(file), false).map((at) => relative(this.#root, at)));
    const created = edited.filter((file) => this.#created.has(file));
    return [...[...new Set([...held, ...readers])].filter((file) => this.#world.has(file)), ...created].sort();
  }

  #baseErrors(files: readonly string[]): readonly Diagnostic[] {
    const missing = files.filter((file) => !(this.#base.has(file) || this.#created.has(file)));
    if (missing.length > 0) {
      const [found = []] = this.#world.batch([this.#world.program.getSemanticDiagnostics.gen(missing.map((file) => this.#absolute(file)))]);
      const byFile = Map.groupBy<string | undefined, Diagnostic>(found, ({ fileName }) => fileName);
      for (const file of missing) {
        this.#base.set(file, byFile.get(this.#absolute(file)) ?? []);
      }
    }
    return files.flatMap((file) => this.#base.get(file) ?? []);
  }

  /** Load `pack` in one snapshot and diff its checked files' errors against the base program's. */
  run(pack: readonly Loaded[]): Outcome {
    for (const { file, created } of pack) {
      if (created) {
        this.#created.add(file);
      }
    }
    const edited = pack.map(({ file }) => file);
    const checked = this.#checkedFor(edited);
    for (const file of checked) {
      this.#checked.add(file);
    }
    const base = this.#baseErrors(checked);
    this.snapshots += 1;
    const root = this.#root;
    const createdPaths = new Set(edited.filter((file) => this.#created.has(file)).map((file) => this.#absolute(file)));
    const {
      answers: [[syntax, semantic] = [[], []]],
    } = this.#world.trial(Object.fromEntries(pack.map(({ file, text }) => [this.#absolute(file), text])), (program) => [
      (function* (): APIRequestGenerator<readonly [readonly Diagnostic[], readonly Diagnostic[]]> {
        // A created file joins a snapshot's program only beside an edit that imports it; a pack the bisect split from its
        // importer asks nothing of it.
        const absent = new Set<string>();
        for (const file of createdPaths) {
          if ((yield* program.getSourceFileMetadata.gen(file)) === undefined) {
            absent.add(file);
          }
        }
        const present = (files: readonly string[]): string[] => files.map((file) => resolve(root, file)).filter((file) => !absent.has(file));
        return [yield* program.getSyntacticDiagnostics.gen(present(edited)), yield* program.getSemanticDiagnostics.gen(present(checked))];
      })(),
    ]);
    // A created file has no base text to map an error back into, so its errors keep their place in the new text.
    const splices = new Map(pack.filter(({ created }) => !created).map(({ file, splices: own }) => [this.#absolute(file), own]));
    return {
      syntax: syntax.map((diagnostic) => ({ file: relative(this.#root, diagnostic.fileName ?? ""), text: firstLine(diagnostic.text) })),
      added: addedErrors(base, semantic, splices).filter(({ diagnostic }) => diagnostic.reportsUnnecessary !== true),
    };
  }

  get checked(): number {
    return this.#checked.size;
  }
}

const keyOf = ({ diagnostic, pos }: { readonly diagnostic: Diagnostic; readonly pos: number }): string => diagnosticKey(diagnostic, pos);

// Which edited file adds each error of `outcome`, by bisecting `pack`: an error no half adds alone is `combined`.
function owners(trial: EditTrial, pack: readonly Loaded[], outcome: Outcome): ReadonlyMap<string, string> {
  const owned = new Map<string, string>();
  const [only] = pack;
  if (pack.length === 1 && only !== undefined) {
    for (const error of outcome.added) {
      owned.set(keyOf(error), only.file);
    }
    return owned;
  }
  const half = Math.ceil(pack.length / 2);
  for (const part of [pack.slice(0, half), pack.slice(half)]) {
    const partOutcome = trial.run(part);
    for (const [key, file] of partOutcome.added.length === 0 ? [] : owners(trial, part, partOutcome)) {
      owned.set(key, file);
    }
  }
  for (const error of outcome.added) {
    owned.getOrInsert(keyOf(error), COMBINED);
  }
  return owned;
}

const statementOf = (node: Node): Node => {
  let at = node;
  while (!(isStatement(at) || isSourceFile(at))) {
    at = at.parent;
  }
  return at;
};

// The planned site an error sits on, else one in the error's own statement; `planned` holds each file's places.
function plannedSite(planned: ReadonlyMap<string, readonly PlannedPlace[]>, file: string, pos: number, node: Node | undefined): string | null {
  const own = planned.get(file) ?? [];
  const on = own.find(({ start, end }) => start <= pos && pos < end);
  if (on !== undefined || node === undefined) {
    return on?.key ?? null;
  }
  const statement = statementOf(node);
  return own.find(({ start }) => statement.pos <= start && start < statement.end)?.key ?? null;
}

/** What the trial needs: the repository root, the dry run's edits, the planned sites to key errors to, and the reader
 *  of a node's enclosing names. */
export interface EditTrialAsk {
  readonly root: string;
  readonly edits: readonly DryRunEdit[];
  readonly planned: readonly PlannedPlace[];
  readonly scopeOf: (node: Node) => string;
}

// A diff that creates its file: one hunk, and it removes no line from an empty file.
function isCreation(diff: string): boolean {
  const hunks = hunksOf(diff);
  return hunks.length === 1 && hunks[0]?.oldStart === 0 && hunks[0].oldCount === 0;
}

// Each edit applied to the program's text of its file, or the reason it cannot be.
function load(world: NativeWorld, edits: readonly DryRunEdit[]): { readonly loaded: readonly Loaded[]; readonly refused: EditTrialReport["refused"] } {
  const refused: { readonly file: string; readonly why: EditRefusal }[] = [];
  const loaded: Loaded[] = [];
  for (const { file, diff } of edits) {
    const held = world.source(file)?.text;
    const created = held === undefined && isCreation(diff);
    const base = created ? "" : held;
    const splices = base === undefined ? null : diffSplices(base, diff);
    if (base === undefined) {
      refused.push({ file, why: "outside-program" });
    } else if (hunksOf(diff).some(({ whole }) => !whole)) {
      refused.push({ file, why: "diff-truncated" });
    } else if (splices === null) {
      refused.push({ file, why: "diff-mismatch" });
    } else {
      loaded.push({ file, splices, text: spliced(base, splices), created });
    }
  }
  return { loaded, refused };
}

// One pack's outcome once every file that does not parse has left it: the checker's semantic list is no evidence
// beside a syntax error.
function parsedRun(
  trial: EditTrial,
  packed: readonly Loaded[],
): { readonly pack: readonly Loaded[]; readonly outcome: Outcome; readonly syntax: Outcome["syntax"] } {
  const syntax: { readonly file: string; readonly text: string }[] = [];
  let pack = packed;
  let outcome = trial.run(pack);
  while (outcome.syntax.length > 0 && pack.length > 0) {
    const broken = new Set(outcome.syntax.map(({ file }) => file));
    for (const file of broken) {
      syntax.push({ file, text: outcome.syntax.find((each) => each.file === file)?.text ?? "" });
    }
    pack = pack.filter(({ file }) => !broken.has(file));
    outcome = pack.length === 0 ? { syntax: [], added: [] } : trial.run(pack);
  }
  return { pack, outcome, syntax };
}

// One added error as its row, its site read in the unedited tree.
function errorRow(
  world: NativeWorld,
  error: Outcome["added"][number],
  {
    root,
    planned,
    scopeOf,
    cause,
    created,
  }: Pick<EditTrialAsk, "root" | "scopeOf"> & {
    readonly planned: ReadonlyMap<string, readonly PlannedPlace[]>;
    readonly cause: string;
    readonly created: ReadonlyMap<string, string>;
  },
): EditError {
  const file = relative(root, error.diagnostic.fileName ?? "");
  const source = world.source(file);
  const node = source === undefined ? undefined : touching(source, error.pos);
  const line = source === undefined ? lineStartsOf((created.get(file) ?? "").slice(0, error.pos)).length : editorLineOf(source, error.pos);
  return {
    at: `${file}:${String(line)}`,
    code: error.diagnostic.code,
    text: firstLine(error.diagnostic.text),
    kind: editedSiteKind(error.diagnostic.code, node),
    cause,
    scope: `${file}#${node === undefined ? "module" : scopeOf(node)}`,
    site: plannedSite(planned, file, error.pos, node),
  };
}

// An error inside a created file is that file's own: no half of a bisect holds the file without the edit that imports
// it, so the bisect alone would call it combined.
function createdOwner(root: string, created: ReadonlyMap<string, string>, error: Outcome["added"][number]): string | undefined {
  const file = relative(root, error.diagnostic.fileName ?? "");
  return created.has(file) ? file : undefined;
}

/** Load a dry run's edits into throwaway snapshots and report every error they add. */
export function editTrial(world: NativeWorld, { root, edits, planned, scopeOf }: EditTrialAsk): EditTrialReport {
  const { loaded, refused } = load(world, edits);
  const trial = new EditTrial(world, root);
  const syntax: Outcome["syntax"][number][] = [];
  const errors: EditError[] = [];
  const created = new Map(loaded.filter((each) => each.created).map(({ file, text }) => [file, text] as const));
  const plannedByFile = Map.groupBy(planned, ({ file }) => file);
  for (let start = 0; start < loaded.length; start += EDITS_PER_SNAPSHOT) {
    const run = parsedRun(trial, loaded.slice(start, start + EDITS_PER_SNAPSHOT));
    syntax.push(...run.syntax);
    const owned = run.outcome.added.length === 0 ? new Map<string, string>() : owners(trial, run.pack, run.outcome);
    errors.push(
      ...run.outcome.added.map((error) =>
        errorRow(world, error, {
          root,
          planned: plannedByFile,
          scopeOf,
          created,
          cause: createdOwner(root, created, error) ?? owned.get(keyOf(error)) ?? COMBINED,
        }),
      ),
    );
  }
  return {
    edited: loaded.map(({ file }) => file),
    refused,
    checked: trial.checked,
    snapshots: trial.snapshots,
    syntax,
    errors,
    control: control(trial, loaded),
  };
}

// The run's own planted error, in the first edited file: a trial that does not report it has no verdict.
function control(trial: EditTrial, loaded: readonly Loaded[]): Control {
  const [first] = loaded;
  if (first === undefined) {
    return "no-edits";
  }
  const planted = { ...first, text: `${first.text}${CONTROL_TEXT}` };
  const outcome = trial.run([planted]);
  return outcome.added.length > 0 ? "caught" : "missed";
}
