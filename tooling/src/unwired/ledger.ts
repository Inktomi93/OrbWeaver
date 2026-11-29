// The review ledger: the one committed home of every verdict on an unwired row, across every scan. Each line of
// ledger.jsonl is one entry: a row of one scan family, keyed by its stable row key, with its verdict, the reviewer's
// reasoning and when runs saw it; or a rule that excuses many rows at once (a deliberate cover, a distinct pair).
//
// - The ledger is read from the scanned root, so a run over another tree or a planted test tree reads that tree's own.
// - A row key carries no line, offset or ordinal (docs/law/unwired-fields-scan.md 'Row keys and the review ledger').
// - A scan splits its rows by the ledger: a row with no entry, or an `unreviewed` one, is review work; every other
//   verdict reports apart, so a reviewed row never comes back as new work.
// - Only a whole-tree run writes the ledger (recordRun): it stamps every row it reports seen, adds a new row as
//   unreviewed, marks a row that stopped reporting gone with the commit and keeps its verdict, and carries a verdict to
//   the one new row that has the same key less its file (a moved file). It never changes a verdict or its reasoning.
// - A verdict that names a board item is stale while its row still reports after the item closed: the fix the item owns
//   did not remove the row. `pnpm doc land` deletes a landed item's file, so an item is open while its file sits in
//   docs/work with a status other than done.
// - Nothing here loads a TypeScript compiler, so the ports census on TypeScript 6 (D357) reads the distinct pairs too.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ItemState } from "../doc/index.ts";
import { parseItem } from "../doc/index.ts";
import { runGit } from "../floor/git/git.ts";
import type { WalkScope } from "./files-scope.ts";
import { inScope } from "./files-scope.ts";

/** The ledger's repository-relative path, in the root a run scans. */
export const LEDGER_FILE = "tooling/src/unwired/ledger.jsonl";

/** The scan families a row belongs to. Every verb that reports a family's rows reads that family's entries: the graph's
 *  member buckets, `fields` and `scan` all report `members` rows under one `file:Home.member` key. `ports` holds the
 *  look-alike pairs the ports census and the shapes scan judge distinct. */
export const LEDGER_SCANS = ["members", "graph", "params", "unions", "shapes", "procedures", "columns", "codes", "css", "dom", "ports"] as const;

/** The rule entries that apply in every scan: a deliberate cover over a directory, a home or a member. */
export const EVERY_SCAN = "every";

/** `unreviewed`: nobody has judged the row. `item`: a board item owns the fix. `deliberate`: kept on purpose, with a cited
 *  ADR or law line. `gap`: a scanner limit, with the item that fixes the scanner. `distinct`: two look-alike shapes are
 *  two concepts. `wire`: the row needs its reader or writer wired. `delete`: the row's declaration goes. `false-positive`:
 *  the scan is wrong about the row. */
const VERDICTS = ["unreviewed", "item", "deliberate", "gap", "distinct", "wire", "delete", "false-positive"] as const;
type Verdict = (typeof VERDICTS)[number];

/** The verdicts a reviewer gives that still owe work, optionally owned by an item. */
const WORK_VERDICTS = ["wire", "delete", "false-positive"] as const;

const seenSchema = z.strictObject({ date: z.string(), commit: z.string() });
// Where a row stopped reporting: the commit, and the key a moved row reports under now.
const goneSchema = seenSchema.extend({ movedTo: z.string().nullable() });
/** A commit a run read, with its commit date. */
export type Seen = z.infer<typeof seenSchema>;
const rowScanSchema = z.enum(LEDGER_SCANS).exclude(["ports"]);
const rowFields = {
  scan: rowScanSchema,
  key: z.string().min(1),
  /** The scanner's reason the row reports, as of its last sighting: its bucket or kind. */
  kind: z.string(),
  reasoning: z.string(),
  firstSeen: seenSchema.nullable(),
  lastSeen: seenSchema.nullable(),
  gone: goneSchema.nullable(),
};
const itemId = z.int().positive();
const rowEntrySchema = z.discriminatedUnion("verdict", [
  z.strictObject({ ...rowFields, verdict: z.literal("unreviewed") }),
  z.strictObject({ ...rowFields, verdict: z.literal("item"), item: itemId }),
  z.strictObject({ ...rowFields, verdict: z.literal("gap"), item: itemId }),
  z.strictObject({ ...rowFields, verdict: z.literal("deliberate"), cite: z.string().min(1) }),
  z.strictObject({ ...rowFields, verdict: z.enum(WORK_VERDICTS), item: itemId.nullable() }),
]);
const coverEntrySchema = z.strictObject({
  scan: z.literal(EVERY_SCAN),
  key: z.string().min(1),
  verdict: z.literal("deliberate"),
  cite: z.string().min(1),
  reasoning: z.string(),
});
const distinctEntrySchema = z.strictObject({ scan: z.literal("ports"), key: z.string().min(1), verdict: z.literal("distinct"), reasoning: z.string().min(1) });
const entrySchema = z.union([rowEntrySchema, coverEntrySchema, distinctEntrySchema]);

/** One row of one scan family and its verdict. */
export type RowEntry = z.infer<typeof rowEntrySchema>;
/** A deliberate cover every scan applies: `dir/`, `file:Home.*` or `file:Home.member` (which also covers every home
 *  below `Home.member`). */
export type CoverEntry = z.infer<typeof coverEntrySchema>;
/** Two look-alikes judged two concepts, keyed by the pair as the shapes scan keys a restated pair. */
export type DistinctEntry = z.infer<typeof distinctEntrySchema>;
export type LedgerEntry = z.infer<typeof entrySchema>;
export type Ledger = readonly LedgerEntry[];
export type RowScan = RowEntry["scan"];

const isRowEntry = (entry: LedgerEntry): entry is RowEntry => entry.scan !== EVERY_SCAN && entry.scan !== "ports";
export const isCoverEntry = (entry: LedgerEntry): entry is CoverEntry => entry.scan === EVERY_SCAN;
const isDistinctEntry = (entry: LedgerEntry): entry is DistinctEntry => entry.scan === "ports";

/** The board item a row entry names, or null. */
const itemOf = (entry: RowEntry): number | null => ("item" in entry ? entry.item : null);

/** Whether `root` holds a ledger: only a run over such a tree writes one. */
export const holdsLedger = (root: string): boolean => existsSync(join(root, LEDGER_FILE));

/** The ledger of the tree at `root`, empty when it holds none.
 *  @throws Error When a line is no entry; the message names the line. */
export function readLedger(root: string): Ledger {
  const path = join(root, LEDGER_FILE);
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line, at) => {
      if (line === "") {
        return [];
      }
      const parsed = entrySchema.safeParse(JSON.parse(line));
      if (!parsed.success) {
        throw new Error(`${LEDGER_FILE}:${String(at + 1)}: ${parsed.error.message}`);
      }
      return [parsed.data];
    });
}

// The order the file keeps: rule entries first, then each scan family's rows by key, so a run's diff is per row.
const SCAN_ORDER: readonly string[] = [EVERY_SCAN, ...LEDGER_SCANS];
const byKey = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};
const byScanAndKey = (a: LedgerEntry, b: LedgerEntry): number => SCAN_ORDER.indexOf(a.scan) - SCAN_ORDER.indexOf(b.scan) || byKey(a.key, b.key);

// One entry as a line, its fields in the schema's order whatever order the object was built in.
function lineOf(entry: LedgerEntry): string {
  if (!isRowEntry(entry)) {
    return JSON.stringify(entry);
  }
  const { scan, key, verdict, kind, reasoning, firstSeen, lastSeen, gone } = entry;
  const item = "item" in entry ? { item: entry.item } : {};
  const cite = "cite" in entry ? { cite: entry.cite } : {};
  return JSON.stringify({ scan, key, verdict, ...item, ...cite, kind, reasoning, firstSeen, lastSeen, gone });
}

/** Write `entries` as the ledger of `root`, one entry per line in scan and key order.
 *  @throws Error When two entries share a scan and key: one row has one verdict. */
export function writeLedger(root: string, entries: Ledger): void {
  const sorted = entries.toSorted(byScanAndKey);
  const twice = sorted.find((entry, at) => at > 0 && byScanAndKey(sorted[at - 1] ?? entry, entry) === 0);
  if (twice !== undefined) {
    throw new Error(`${LEDGER_FILE}: ${twice.scan} ${twice.key} holds two entries`);
  }
  writeFileSync(join(root, LEDGER_FILE), sorted.map((entry) => `${lineOf(entry)}\n`).join(""));
}

/** The commit `root` is at with its commit date, or null outside a repository or before its first commit. */
export function seenAt(root: string): Seen | null {
  const result = runGit(root, ["log", "-1", "--format=%H %cs"]);
  const [commit = "", date = ""] = result.status === 0 ? result.stdout.trim().split(" ") : [];
  return commit === "" ? null : { commit, date };
}

// --- Splitting a scan's rows ----------------------------------------------------------------------------------------

/** What a row names for a cover to match: its file, home and member. A row that stands for several declarations, as a
 *  restated pair does, names each as a side. */
export interface RowSide {
  readonly file: string;
  readonly home: string;
  readonly member: string;
}

/** A row a scan reports: its stable key. */
export interface KeyedRow {
  readonly key: string;
}

/** What a deliberate row carries: the cite, and the entry that excused it (its key), which the excused-nothing check
 *  reads; `rule` is true when a cover excused it rather than its own entry. */
export interface DeliberateMark {
  readonly reason: string;
  readonly entry: string;
  readonly rule: boolean;
}

/** The verdicts a judged row reports under. */
type JudgedVerdict = Exclude<Verdict, "unreviewed" | "deliberate">;

/** What a judged row carries: its ruling (the ledger verdict), the item that owns it, and the reviewer's reasoning. */
interface Judged {
  readonly ruling: JudgedVerdict;
  readonly item: number | null;
  readonly reasoning: string;
}

/** A verdict naming an item whose row still reports after the item closed. */
export interface StaleJudged {
  readonly key: string;
  readonly item: number;
  readonly ruling: JudgedVerdict;
  readonly stale: "item-closed";
}

/** A scan's rows split by the ledger: the unreviewed ones, the deliberate ones, the judged ones and the stale verdicts. */
export interface LedgerSplit<Row> {
  readonly unwired: readonly Row[];
  readonly deliberate: readonly (Row & DeliberateMark)[];
  readonly judged: readonly (Row & Judged)[];
  readonly staleJudged: readonly StaleJudged[];
}

/** How a scan reads the ledger: the family its rows belong to, the root whose board says which items are open, and the
 *  prefixes a scoped build walked (null for the whole tree). */
export interface SplitOptions<Row> {
  readonly ledger: Ledger;
  readonly scan: RowScan;
  readonly root: string;
  readonly scope?: WalkScope | undefined;
  /** What each row names for a cover; a row with no sides takes only its own entry. */
  readonly sides?: ((row: Row) => readonly RowSide[]) | undefined;
}

const ANY_MEMBER = "*";
const DIRECTORY_END = "/";
const FILE_END = ":";
const MEMBER_DOT = ".";

/** A cover key's parts: a directory, or a file with its home and member (null for every member). */
type Cover = { readonly directory: string } | { readonly file: string; readonly home: string; readonly member: string | null };

/** A cover key read as its parts. */
export function coverOf(key: string): Cover {
  if (key.endsWith(DIRECTORY_END)) {
    return { directory: key };
  }
  const colon = key.indexOf(FILE_END);
  const path = key.slice(colon + 1);
  const dot = path.lastIndexOf(MEMBER_DOT);
  const member = path.slice(dot + 1);
  return { file: key.slice(0, colon), home: path.slice(0, dot), member: member === ANY_MEMBER ? null : member };
}

/** The key of a cover over `file`'s `home`, one member of it or (with null) all of them. */
export const coverKey = (file: string, home: string, member: string | null): string => `${file}${FILE_END}${home}${MEMBER_DOT}${member ?? ANY_MEMBER}`;

// Whether a file cover excuses `member` of `home`. A scan names a nested object's member under the dotted path of its
// home (`Handle.perf` for `Handle`'s `perf` object), so a cover also covers every home below the object it names.
function covers(cover: Extract<Cover, { readonly file: string }>, side: RowSide): boolean {
  if (cover.file !== side.file) {
    return false;
  }
  const named = cover.member === null ? cover.home : `${cover.home}${MEMBER_DOT}${cover.member}`;
  return (
    (side.home === cover.home && (cover.member === null || cover.member === side.member)) ||
    side.home === named ||
    side.home.startsWith(`${named}${MEMBER_DOT}`)
  );
}

/** Whether a cover key excuses one side of a row. */
export function coverApplies(key: string, side: RowSide): boolean {
  const cover = coverOf(key);
  return "directory" in cover ? side.file.startsWith(cover.directory) : covers(cover, side);
}

const WORK_DIR = "docs/work";
const DONE: ItemState = "done";

/** The ids of the items in `root`'s docs/work that are still open. */
function openItems(root: string): ReadonlySet<number> {
  const dir = join(root, WORK_DIR);
  if (!existsSync(dir)) {
    return new Set();
  }
  const open = new Set<number>();
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const item = name.endsWith(".md") ? parseItem(path, readFileSync(path, "utf8")) : null;
    if (item !== null && item.state !== DONE) {
      open.add(item.id);
    }
  }
  return open;
}

/** The entries of one row family, by key. */
export const rowEntries = (ledger: Ledger, scan: RowScan): ReadonlyMap<string, RowEntry> =>
  new Map(ledger.flatMap((entry) => (isRowEntry(entry) && entry.scan === scan ? [[entry.key, entry] as const] : [])));

// Where one row goes: its own reviewed entry, else the first cover that excuses one of its sides, else review work.
type Placed<Row> =
  | { readonly to: "unwired"; readonly row: Row }
  | { readonly to: "deliberate"; readonly row: Row & DeliberateMark }
  | { readonly to: "judged"; readonly row: Row & Judged };

function placeRow<Row extends KeyedRow>(row: Row, entry: RowEntry | undefined, rules: readonly CoverEntry[], sides: readonly RowSide[]): Placed<Row> {
  if (entry?.verdict === "deliberate") {
    return { to: "deliberate", row: { ...row, reason: entry.cite, entry: entry.key, rule: false } };
  }
  if (entry !== undefined && entry.verdict !== "unreviewed") {
    return { to: "judged", row: { ...row, ruling: entry.verdict, item: itemOf(entry), reasoning: entry.reasoning } };
  }
  const cover = rules.find((candidate) => sides.some((side) => coverApplies(candidate.key, side)));
  return cover === undefined ? { to: "unwired", row } : { to: "deliberate", row: { ...row, reason: cover.cite, entry: cover.key, rule: true } };
}

/** Split a scan's rows by the ledger. A row's own entry decides first; with no reviewed entry, the first cover that
 *  excuses one of its sides makes it deliberate; the rest are review work.
 *  @remarks A scoped build misses every reader outside its prefixes, so it names a stale verdict only under them. */
export function splitRows<Row extends KeyedRow>(rows: readonly Row[], options: SplitOptions<Row>): LedgerSplit<Row> {
  const own = rowEntries(options.ledger, options.scan);
  const rules = options.ledger.filter(isCoverEntry);
  const sides = options.sides ?? ((): readonly RowSide[] => []);
  const open = [...own.values()].some((entry) => itemOf(entry) !== null) ? openItems(options.root) : new Set<number>();
  const unwired: Row[] = [];
  const deliberate: (Row & DeliberateMark)[] = [];
  const judged: (Row & Judged)[] = [];
  for (const row of rows) {
    const placed = placeRow(row, own.get(row.key), rules, sides(row));
    if (placed.to === "unwired") {
      unwired.push(placed.row);
    } else if (placed.to === "deliberate") {
      deliberate.push(placed.row);
    } else {
      judged.push(placed.row);
    }
  }
  const staleJudged = judged.flatMap(({ key, item, ruling }): StaleJudged[] =>
    item !== null && !open.has(item) && inScope(options.scope ?? null, key) ? [{ key, item, ruling, stale: "item-closed" }] : [],
  );
  return { unwired, deliberate, judged, staleJudged };
}

/** What a scan pass splits its rows with: the root whose board says which items are open, and the ledger. */
export interface ScanLedger {
  readonly root: string;
  readonly ledger: Ledger;
}

/** {@link splitRows} for a scan whose row names its own file, home and member for the covers. */
export const splitScan = <Row extends KeyedRow & RowSide>(rows: readonly Row[], scan: RowScan, { root, ledger }: ScanLedger): LedgerSplit<Row> =>
  splitRows(rows, { ledger, scan, root, sides: (row) => [row] });

/** The ledger's look-alike pairs judged distinct, each keyed as {@link distinctKey} keys it. */
export const distinctPairs = (ledger: Ledger): ReadonlyMap<string, string> =>
  new Map(ledger.flatMap((entry) => (isDistinctEntry(entry) ? [[entry.key, entry.reasoning] as const] : [])));

const PAIR_JOIN = "=";

/** A look-alike pair's key from its two sides, each `file:Name`, in one order whichever side comes first: the shapes
 *  scan's restated-pair key. */
export const distinctKey = (a: string, b: string): string => (a <= b ? [a, b] : [b, a]).join(PAIR_JOIN);

/** The two sides of a pair key. */
export function pairSides(key: string): readonly [string, string] {
  const at = key.indexOf(PAIR_JOIN);
  return [key.slice(0, at), key.slice(at + 1)];
}

// --- Recording a whole-tree run -------------------------------------------------------------------------------------

/** A row a run reports, as the ledger records it: its key and the scanner's reason. */
export interface RecordedRow {
  readonly key: string;
  readonly kind: string;
}

/** What one whole-tree run of a verb reports into the ledger. `complete` is false for a verb that reports only part of
 *  its family's rows, as the member scan reports only callable members: such a run marks nothing gone. */
export interface RunRecord {
  readonly scan: RowScan;
  readonly complete: boolean;
  readonly rows: readonly RecordedRow[];
  readonly seen: Seen;
}

/** What recording a run changed. */
export interface Recorded {
  readonly entries: Ledger;
  readonly added: readonly string[];
  readonly gone: readonly string[];
  readonly back: readonly string[];
  /** Each moved row, `[old key, new key]`: the new row took the old one's verdict and reasoning. */
  readonly moved: readonly (readonly [string, string])[];
}

const PATH_KEY = /^[^\s:=]+\/[^\s:=]*:/u;

/** A key less its leading file, so a row whose file moved keeps one identity; a key that names no file is its own. */
export function identityOf(key: string): string {
  const file = PATH_KEY.exec(key)?.[0];
  return file === undefined ? key : key.slice(file.length - FILE_END.length);
}

// A fresh entry for a row the ledger has never held.
const unreviewed = (scan: RowScan, row: RecordedRow, seen: Seen): RowEntry => ({
  scan,
  key: row.key,
  verdict: "unreviewed",
  kind: row.kind,
  reasoning: "",
  firstSeen: seen,
  lastSeen: seen,
  gone: null,
});

/** Record one run into the ledger: every reported row is seen at `seen`, a new row is added unreviewed, and with a
 *  complete run every entry of the family that did not report is gone at `seen`. A gone entry whose key less its file
 *  is the same as exactly one new row's moves there: the new row takes its verdict, reasoning and first sighting, and the
 *  gone mark names the new key. No verdict or reasoning is ever rewritten. */
export function recordRun(ledger: Ledger, run: RunRecord): Recorded {
  const { scan, seen } = run;
  const own = rowEntries(ledger, scan);
  const reported = new Map(run.rows.map((row) => [row.key, row] as const));
  const fresh = [...reported.values()].filter((row) => !own.has(row.key));
  const vanished = run.complete ? [...own.values()].filter((entry) => entry.gone === null && !reported.has(entry.key)) : [];
  const freshBy = Map.groupBy(fresh, (row) => identityOf(row.key));
  const vanishedBy = Map.groupBy(vanished, (entry) => identityOf(entry.key));
  const movedTo = new Map<string, RecordedRow>();
  for (const [identity, [entry, ...more]] of vanishedBy) {
    const [row, ...others] = freshBy.get(identity) ?? [];
    if (entry !== undefined && row !== undefined && more.length === 0 && others.length === 0 && identity !== entry.key) {
      movedTo.set(entry.key, row);
    }
  }
  const takenBy = new Map([...movedTo].map(([from, row]) => [row.key, own.get(from)] as const));
  const back: string[] = [];
  const kept = ledger.map((entry): LedgerEntry => {
    if (!isRowEntry(entry) || entry.scan !== scan) {
      return entry;
    }
    const row = reported.get(entry.key);
    if (row !== undefined) {
      if (entry.gone !== null) {
        back.push(entry.key);
      }
      return { ...entry, kind: row.kind, firstSeen: entry.firstSeen ?? seen, lastSeen: seen, gone: null };
    }
    const moved = movedTo.get(entry.key);
    if (moved !== undefined || vanished.includes(entry)) {
      return { ...entry, gone: { ...seen, movedTo: moved?.key ?? null } };
    }
    return entry;
  });
  const added = fresh.map((row): RowEntry => {
    const from = takenBy.get(row.key);
    return from === undefined ? unreviewed(scan, row, seen) : { ...from, key: row.key, kind: row.kind, lastSeen: seen, gone: null };
  });
  return {
    entries: [...kept, ...added],
    added: fresh.filter((row) => !takenBy.has(row.key)).map(({ key }) => key),
    gone: vanished.filter((entry) => !movedTo.has(entry.key)).map(({ key }) => key),
    back,
    moved: [...movedTo].map(([from, row]) => [from, row.key] as const),
  };
}

// --- Reviewing the ledger -------------------------------------------------------------------------------------------

/** One family's review: its entries counted by verdict, and its unreviewed rows still reporting grouped by the
 *  scanner's reason, the largest group first, so a reason big enough for a rule of its own stands out. */
export interface FamilyReview {
  readonly scan: RowScan;
  readonly verdicts: Readonly<Record<Verdict, number>>;
  readonly gone: number;
  readonly unreviewed: readonly { readonly kind: string; readonly keys: readonly string[] }[];
}

const NO_COUNTS = (): Record<Verdict, number> => ({
  unreviewed: 0,
  item: 0,
  deliberate: 0,
  gap: 0,
  distinct: 0,
  wire: 0,
  delete: 0,
  "false-positive": 0,
});

/** The review of each family present in the ledger, or of `scan` alone. A gone entry counts apart from the verdicts. */
export function review(ledger: Ledger, scan: RowScan | null): readonly FamilyReview[] {
  const rows = ledger.filter(isRowEntry).filter((entry) => scan === null || entry.scan === scan);
  return [...Map.groupBy(rows, (entry) => entry.scan)].map(([family, entries]) => {
    const verdicts = NO_COUNTS();
    const live = entries.filter((entry) => entry.gone === null);
    for (const entry of live) {
      verdicts[entry.verdict] += 1;
    }
    const open = Map.groupBy(
      live.filter((entry) => entry.verdict === "unreviewed"),
      (entry) => entry.kind,
    );
    return {
      scan: family,
      verdicts,
      gone: entries.length - live.length,
      unreviewed: [...open]
        .map(([kind, held]) => ({ kind, keys: held.map(({ key }) => key) }))
        .toSorted((a, b) => b.keys.length - a.keys.length || byKey(a.kind, b.kind)),
    };
  });
}
