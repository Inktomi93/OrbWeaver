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
import type { ItemState } from "../../doc/index.ts";
import { parseItem } from "../../doc/index.ts";
import { runGit } from "../../floor/git/git.ts";
import type { WalkScope } from "../engine/files-scope.ts";
import { inScope } from "../engine/files-scope.ts";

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
export const ROW_VERDICTS = ["unreviewed", "item", "deliberate", "gap", "wire", "delete", "false-positive"] as const;
const VERDICTS = [...ROW_VERDICTS, "distinct"] as const;
type Verdict = (typeof VERDICTS)[number];

/** The verdicts a reviewer gives that still owe work, optionally owned by an item. */
const WORK_VERDICTS = ["wire", "delete", "false-positive"] as const;

const seenSchema = z.strictObject({ date: z.string(), commit: z.string() });
// Where a row stopped reporting: the commit, the key a moved row reports under now, and how many complete whole-tree
// runs in a row have missed it.
const goneSchema = seenSchema.extend({ movedTo: z.string().nullable(), runs: z.int().positive() });
/** How many complete whole-tree runs in a row must miss a row before its entry falls off the ledger. Git history keeps
 *  the entry. */
const GONE_RUNS_TO_DROP = 2;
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

export const isRowEntry = (entry: LedgerEntry): entry is RowEntry => entry.scan !== EVERY_SCAN && entry.scan !== "ports";
export const isCoverEntry = (entry: LedgerEntry): entry is CoverEntry => entry.scan === EVERY_SCAN;
const isDistinctEntry = (entry: LedgerEntry): entry is DistinctEntry => entry.scan === "ports";

/** A row entry as the ledger's schema reads it.
 *  @throws Error When the value is no row entry; the message names each refused field. */
export function parseRowEntry(value: unknown): RowEntry {
  const parsed = rowEntrySchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(z.prettifyError(parsed.error));
  }
  return parsed.data;
}

/** The board item a row entry names, or null. */
export const itemOf = (entry: RowEntry): number | null => ("item" in entry ? entry.item : null);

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
      const where = `${LEDGER_FILE}:${String(at + 1)}`;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch (error) {
        throw new Error(`${where}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      const parsed = entrySchema.safeParse(value);
      if (!parsed.success) {
        throw new Error(`${where}: ${parsed.error.message}`);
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

// A sighting in the schema's order. A run builds one from git's answer and a read builds one from the schema, so the
// line must not follow the object's own order, or every write after the other writer rewrites every seen line.
const seenLine = (seen: Seen | null): Seen | null => (seen === null ? null : { date: seen.date, commit: seen.commit });
const goneLine = (gone: RowEntry["gone"]): RowEntry["gone"] =>
  gone === null ? null : { date: gone.date, commit: gone.commit, movedTo: gone.movedTo, runs: gone.runs };

// One entry as a line, its fields in the schema's order whatever order the object was built in, nested ones too.
function lineOf(entry: LedgerEntry): string {
  if (!isRowEntry(entry)) {
    return JSON.stringify(entry);
  }
  const { scan, key, verdict, kind, reasoning, firstSeen, lastSeen, gone } = entry;
  const item = "item" in entry ? { item: entry.item } : {};
  const cite = "cite" in entry ? { cite: entry.cite } : {};
  return JSON.stringify({
    scan,
    key,
    verdict,
    ...item,
    ...cite,
    kind,
    reasoning,
    firstSeen: seenLine(firstSeen),
    lastSeen: seenLine(lastSeen),
    gone: goneLine(gone),
  });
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

/** A verdict to judge again: its row still reports, but the item it names has closed. The row keeps its verdict and
 *  reports apart until a person judges it again. */
export interface Rejudge {
  readonly key: string;
  readonly item: number;
  readonly ruling: JudgedVerdict;
}

/** A scan's rows split by the ledger: the unreviewed ones, the deliberate ones, the judged ones and the verdicts to judge
 *  again. */
export interface LedgerSplit<Row> {
  readonly unwired: readonly Row[];
  readonly deliberate: readonly (Row & DeliberateMark)[];
  readonly judged: readonly (Row & Judged)[];
  readonly rejudge: readonly Rejudge[];
}

/** How a scan reads the ledger: the family its rows belong to, the root whose board says which items are open, and the
 *  prefixes a filtered run reports (null for the whole tree). */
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
export type Cover = { readonly directory: string } | { readonly file: string; readonly home: string; readonly member: string | null };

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

/** Whether a cover, read as its parts, excuses one side of a row. */
export const coverExcuses = (cover: Cover, side: RowSide): boolean => ("directory" in cover ? side.file.startsWith(cover.directory) : covers(cover, side));

/** Whether a cover key excuses one side of a row. */
export const coverApplies = (key: string, side: RowSide): boolean => coverExcuses(coverOf(key), side);

const WORK_DIR = "docs/work";
const DONE: ItemState = "done";

// The open items and the parsed covers of one ledger read: every scan of one `all` run splits its rows by the one read,
// so the board and the covers are read once for it, and a fresh read reads them afresh.
const OPEN_BY_READ = new WeakMap<Ledger, Map<string, ReadonlySet<number>>>();
const COVERS_BY_READ = new WeakMap<Ledger, readonly (readonly [CoverEntry, Cover])[]>();

const openItemsOf = (ledger: Ledger, root: string): ReadonlySet<number> =>
  OPEN_BY_READ.getOrInsertComputed(ledger, () => new Map()).getOrInsertComputed(root, () => openItems(root));

const coversOf = (ledger: Ledger): readonly (readonly [CoverEntry, Cover])[] =>
  COVERS_BY_READ.getOrInsertComputed(ledger, () => ledger.filter(isCoverEntry).map((entry) => [entry, coverOf(entry.key)] as const));

/** The ids of the items in `root`'s docs/work that are still open. */
export function openItems(root: string): ReadonlySet<number> {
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

function placeRow<Row extends KeyedRow>(
  row: Row,
  entry: RowEntry | undefined,
  rules: readonly (readonly [CoverEntry, Cover])[],
  sides: readonly RowSide[],
): Placed<Row> {
  if (entry?.verdict === "deliberate") {
    return { to: "deliberate", row: { ...row, reason: entry.cite, entry: entry.key, rule: false } };
  }
  if (entry !== undefined && entry.verdict !== "unreviewed") {
    return { to: "judged", row: { ...row, ruling: entry.verdict, item: itemOf(entry), reasoning: entry.reasoning } };
  }
  const [cover] = rules.find(([, parts]) => sides.some((side) => coverExcuses(parts, side))) ?? [];
  return cover === undefined ? { to: "unwired", row } : { to: "deliberate", row: { ...row, reason: cover.cite, entry: cover.key, rule: true } };
}

/** Split a scan's rows by the ledger. A row's own entry decides first; with no reviewed entry, the first cover that
 *  excuses one of its sides makes it deliberate; the rest are review work.
 *  @remarks A filtered run reports only the rows under its prefixes, so it names a stale verdict only under them. */
export function splitRows<Row extends KeyedRow>(rows: readonly Row[], options: SplitOptions<Row>): LedgerSplit<Row> {
  const own = rowEntries(options.ledger, options.scan);
  const rules = coversOf(options.ledger);
  const sides = options.sides ?? ((): readonly RowSide[] => []);
  const open = [...own.values()].some((entry) => itemOf(entry) !== null) ? openItemsOf(options.ledger, options.root) : new Set<number>();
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
  const rejudge = judged.flatMap(({ key, item, ruling }): Rejudge[] =>
    item !== null && !open.has(item) && inScope(options.scope ?? null, key) ? [{ key, item, ruling }] : [],
  );
  return { unwired, deliberate, judged, rejudge };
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

/** A row a run reports, as the ledger records it: its key and the scanner's reason. `covered` marks a row a cover
 *  excuses: it is seen when it has an entry of its own, and never adds one. */
export interface RecordedRow {
  readonly key: string;
  readonly kind: string;
  readonly covered?: true;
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
  /** The keys whose entries fell off: missed by {@link GONE_RUNS_TO_DROP} complete runs in a row. */
  readonly dropped: readonly string[];
  /** Each moved row, `[old key, new key]`: the new row took the old one's verdict and reasoning. */
  readonly moved: readonly (readonly [string, string])[];
  /** The gone keys whose rows reappear under more than one new file: no verdict moves, and a person points it. */
  readonly ambiguous: readonly string[];
  /** Each judged key no run can report whose verdict a live twin took, `[old key, twin key]`. */
  readonly carried: readonly (readonly [string, string])[];
  /** The judged keys no run can report that stay: no live twin, or a twin judged otherwise. A person points or rules them. */
  readonly keptUnmapped: readonly string[];
}

const PATH_KEY = /^[^\s:=]+\/[^\s:=]*:/u;

/** A key less its leading file, so a row whose file moved keeps one identity; a key that names no file is its own. */
export function identityOf(key: string): string {
  const file = PATH_KEY.exec(key)?.[0];
  return file === undefined ? key : key.slice(file.length - FILE_END.length);
}

// The file a key leads with, or null for a key that names none.
const fileOfKey = (key: string): string | null => PATH_KEY.exec(key)?.[0].slice(0, -FILE_END.length) ?? null;

// The identities of keys, as one sorted text, so two files' row sets compare as one value.
const identitySet = (keys: readonly string[]): string => [...new Set(keys.map(identityOf))].toSorted().join("\n");

// Where each gone file moved: an old file all of whose seen rows went gone moves to the one new file whose fresh rows
// are exactly those identities. A file whose rows match more than one new file is ambiguous and moves nowhere.
function fileMoves(
  vanished: readonly RowEntry[],
  stayed: ReadonlySet<string>,
  fresh: readonly RecordedRow[],
): { readonly to: ReadonlyMap<string, string>; readonly ambiguous: ReadonlySet<string> } {
  const freshFiles = Map.groupBy(
    fresh.filter((row) => fileOfKey(row.key) !== null),
    (row) => fileOfKey(row.key) ?? "",
  );
  const bySet = Map.groupBy([...freshFiles], ([, rows]) => identitySet(rows.map(({ key }) => key)));
  const oldFiles = Map.groupBy(
    vanished.filter((entry) => fileOfKey(entry.key) !== null),
    (entry) => fileOfKey(entry.key) ?? "",
  );
  const to = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const [file, entries] of oldFiles) {
    const targets = stayed.has(file) ? [] : (bySet.get(identitySet(entries.map(({ key }) => key))) ?? []);
    const [target, ...more] = targets;
    if (target !== undefined && more.length === 0) {
      to.set(file, target[0]);
    } else if (more.length > 0) {
      ambiguous.add(file);
    }
  }
  return { to, ambiguous };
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

// The families whose every row a scan reports is keyed by the source file that declares it.
const SOURCE_KEYED_SCANS: ReadonlySet<RowScan> = new Set<RowScan>(["members", "params", "unions", "codes", "columns"]);
const SOURCE_KEY = /^[^\s:=]+\.[cm]?[jt]sx?:/u;

// An entry of a source-keyed family whose key names no source file: no row of the family can ever report it.
const unreportable = (entry: RowEntry): boolean => SOURCE_KEYED_SCANS.has(entry.scan) && entry.lastSeen === null && !SOURCE_KEY.test(entry.key);

const UNMAPPED_PREFIX = "unmapped:";

// A key's member path with its file, its `unmapped:` mark and every bracketed variant selector taken off:
// `health.ts:healthResponseSchema[status=HEALTH_STATUSES[0]].status` and `unmapped:healthResponseSchema.status` are both
// `healthResponseSchema.status`, the twins one member makes before and after the scan learned its file.
function memberPath(key: string): string {
  const bare = key.startsWith(UNMAPPED_PREFIX) ? key.slice(UNMAPPED_PREFIX.length) : identityOf(key).slice(FILE_END.length);
  let depth = 0;
  let path = "";
  for (const char of bare) {
    depth += char === "[" ? 1 : 0;
    path += depth === 0 ? char : "";
    depth -= char === "]" ? 1 : 0;
  }
  return path;
}

// An entry's verdict and what it carries: the fields a twin takes from it.
function judgementOf(entry: RowEntry): Partial<RowEntry> {
  const { scan: _scan, key: _key, kind: _kind, firstSeen: _first, lastSeen: _last, gone: _gone, ...judgement } = entry;
  return judgement;
}

const sameJudgement = (a: RowEntry, b: RowEntry): boolean => JSON.stringify(judgementOf(a)) === JSON.stringify(judgementOf(b));

// A complete run's judged entries no run can report, each carried onto the live file-keyed twins of its member: an
// unreviewed twin takes its verdict and reasoning, a judged twin keeps its own. The entry leaves only when every twin
// then holds its judgement; with no twin, or a twin judged otherwise, it stays for a person. No judged verdict is lost.
function carryUnmapped(
  entries: readonly RowEntry[],
  reported: ReadonlyMap<string, RecordedRow>,
): { readonly entries: readonly RowEntry[]; readonly carried: readonly (readonly [string, string])[]; readonly kept: readonly string[] } {
  const judged = entries.filter((entry) => unreportable(entry) && entry.verdict !== "unreviewed");
  const twins = Map.groupBy(
    entries.filter((entry) => reported.has(entry.key) && SOURCE_KEY.test(entry.key)),
    (entry) => memberPath(entry.key),
  );
  const taken = new Map<string, RowEntry>();
  const carried: (readonly [string, string])[] = [];
  const kept: string[] = [];
  const leaving = new Set<string>();
  for (const entry of judged) {
    const live = twins.get(memberPath(entry.key)) ?? [];
    const after = live.map((twin) => {
      const now = taken.get(twin.key) ?? twin;
      return now.verdict === "unreviewed" ? parseRowEntry({ ...now, ...judgementOf(entry) }) : now;
    });
    if (live.length === 0 || !after.every((twin) => sameJudgement(twin, entry))) {
      kept.push(entry.key);
      continue;
    }
    for (const twin of after) {
      if ((taken.get(twin.key) ?? live.find(({ key }) => key === twin.key))?.verdict === "unreviewed") {
        carried.push([entry.key, twin.key]);
      }
      taken.set(twin.key, twin);
    }
    leaving.add(entry.key);
  }
  return {
    entries: entries.flatMap((entry) => (leaving.has(entry.key) ? [] : [taken.get(entry.key) ?? entry])),
    carried,
    kept,
  };
}

/** How many row entries hold a judged verdict. */
export function judgedCount(ledger: Ledger): number {
  return ledger.filter((entry) => isRowEntry(entry) && entry.verdict !== "unreviewed").length;
}

/** The judged verdicts `before` holds that recording runs left in no entry of `after`, as `scan key`, less those the runs
 *  list a reason for: a judgement `carried` to a twin (`[scan, old key]`), or an entry that missed its last gone run. */
export function lostJudgements(before: Ledger, after: Ledger, carried: readonly (readonly [string, string])[]): readonly string[] {
  const keyOf = (scan: string, key: string): string => `${scan} ${key}`;
  const held = new Set(after.filter((entry) => isRowEntry(entry) && entry.verdict !== "unreviewed").map(({ scan, key }) => keyOf(scan, key)));
  const listed = new Set(carried.map(([scan, key]) => keyOf(scan, key)));
  return before.flatMap((entry) => {
    if (!isRowEntry(entry) || entry.verdict === "unreviewed") {
      return [];
    }
    const key = keyOf(entry.scan, entry.key);
    const agedOut = entry.gone !== null && entry.gone.runs + 1 >= GONE_RUNS_TO_DROP;
    return held.has(key) || listed.has(key) || agedOut ? [] : [key];
  });
}

// What one entry becomes after a run: seen again, newly gone (moved or not), one more missed run, or dropped (null).
function sighted(
  entry: RowEntry,
  {
    run,
    reported,
    movedTo,
    vanished,
  }: {
    readonly run: RunRecord;
    readonly reported: ReadonlyMap<string, RecordedRow>;
    readonly movedTo: ReadonlyMap<string, RecordedRow>;
    readonly vanished: readonly RowEntry[];
  },
): RowEntry | null {
  const { seen } = run;
  const row = reported.get(entry.key);
  if (row !== undefined) {
    return { ...entry, kind: row.kind, firstSeen: entry.firstSeen ?? seen, lastSeen: seen, gone: null };
  }
  const moved = movedTo.get(entry.key);
  if (moved !== undefined || vanished.includes(entry)) {
    return { ...entry, gone: { ...seen, movedTo: moved?.key ?? null, runs: 1 } };
  }
  if (run.complete && entry.verdict === "unreviewed" && unreportable(entry)) {
    return null;
  }
  if (!run.complete || entry.gone === null) {
    return entry;
  }
  const runs = entry.gone.runs + 1;
  return runs >= GONE_RUNS_TO_DROP ? null : { ...entry, gone: { ...entry.gone, runs } };
}

/** Record one run into the ledger: every reported row is seen at `seen`, a new row is added unreviewed, and with a
 *  complete run every entry of the family that did not report is gone at `seen`, and one already gone counts one more
 *  missed run and falls off at {@link GONE_RUNS_TO_DROP}. An entry no run has seen is never marked gone; one whose key
 *  names no source file in a family every row of which is keyed by its source file falls off when unreviewed, since no
 *  run can see it, and a judged one leaves only once its live twins hold its judgement (`carryUnmapped`). When every
 *  seen row of a file goes gone and exactly one new file reports the same rows, each moves there: the new row takes its
 *  verdict, reasoning and first sighting, and the gone mark names the new key. No verdict or reasoning is ever
 *  rewritten. */
export function recordRun(ledger: Ledger, run: RunRecord): Recorded {
  const { scan, seen } = run;
  const own = rowEntries(ledger, scan);
  const reported = new Map(run.rows.map((row) => [row.key, row] as const));
  const fresh = [...reported.values()].filter((row) => !(own.has(row.key) || row.covered === true));
  // Only an entry a run has seen can go gone; one never seen waits, unmatched, for a person to point it at a live key.
  const vanished = run.complete ? [...own.values()].filter((entry) => entry.gone === null && entry.lastSeen !== null && !reported.has(entry.key)) : [];
  const stayed = new Set([...reported.keys()].flatMap((key) => fileOfKey(key) ?? []));
  const files = fileMoves(vanished, stayed, fresh);
  const freshByFileAndIdentity = new Map(fresh.map((row) => [`${fileOfKey(row.key) ?? ""}\n${identityOf(row.key)}`, row] as const));
  const movedTo = new Map<string, RecordedRow>();
  for (const entry of vanished) {
    const target = files.to.get(fileOfKey(entry.key) ?? "");
    const row = target === undefined ? undefined : freshByFileAndIdentity.get(`${target}\n${identityOf(entry.key)}`);
    if (row !== undefined) {
      movedTo.set(entry.key, row);
    }
  }
  const takenBy = new Map([...movedTo].map(([from, row]) => [row.key, own.get(from)] as const));
  const back: string[] = [];
  const dropped: string[] = [];
  const kept = ledger.flatMap((entry): LedgerEntry[] => {
    if (!isRowEntry(entry) || entry.scan !== scan) {
      return [entry];
    }
    const next = sighted(entry, { run, reported, movedTo, vanished });
    if (next === null) {
      dropped.push(entry.key);
      return [];
    }
    if (entry.gone !== null && next.gone === null) {
      back.push(entry.key);
    }
    return [next];
  });
  const added = fresh.map((row): RowEntry => {
    const from = takenBy.get(row.key);
    return from === undefined ? unreviewed(scan, row, seen) : { ...from, key: row.key, kind: row.kind, lastSeen: seen, gone: null };
  });
  const ours = (entry: LedgerEntry): entry is RowEntry => isRowEntry(entry) && entry.scan === scan;
  const carry = run.complete ? carryUnmapped([...kept.filter(ours), ...added], reported) : { entries: [...kept.filter(ours), ...added], carried: [], kept: [] };
  // each of this family's entries as the carry leaves it, an empty list when it left
  const after = new Map<string, readonly RowEntry[]>(carry.entries.map((entry) => [entry.key, [entry]] as const));
  dropped.push(...[...kept.filter(ours), ...added].filter(({ key }) => !after.has(key)).map(({ key }) => key));
  return {
    entries: [
      ...kept.flatMap((entry): readonly LedgerEntry[] => after.get(entry.key) ?? (ours(entry) ? [] : [entry])),
      ...added.flatMap((entry) => after.get(entry.key) ?? []),
    ],
    added: fresh.filter((row) => !takenBy.has(row.key)).map(({ key }) => key),
    gone: vanished.filter((entry) => !movedTo.has(entry.key)).map(({ key }) => key),
    back,
    dropped,
    moved: [...movedTo].map(([from, row]) => [from, row.key] as const),
    ambiguous: vanished.filter((entry) => files.ambiguous.has(fileOfKey(entry.key) ?? "")).map(({ key }) => key),
    carried: carry.carried,
    keptUnmapped: carry.kept,
  };
}

// --- Reviewing the ledger -------------------------------------------------------------------------------------------

/** Where an entry stands for a reviewer, one state each. `gone`: a seen row stopped reporting. `unmatched`: no run has
 *  seen its key, so it waits to be pointed at a live key. `rejudge`: its row still reports but the item its verdict names
 *  has closed. Otherwise the entry's own verdict. */
export const REVIEW_STATES = ["gone", "unmatched", "rejudge", ...ROW_VERDICTS] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

/** An entry's review state, with `open` the items still open. */
export function reviewState(entry: RowEntry, open: ReadonlySet<number>): ReviewState {
  if (entry.gone !== null) {
    return "gone";
  }
  if (entry.lastSeen === null) {
    return "unmatched";
  }
  const item = itemOf(entry);
  return item !== null && !open.has(item) ? "rejudge" : entry.verdict;
}

/** One family's review: its entries counted by state, and its unreviewed rows grouped by the scanner's reason, the
 *  largest group first, so a reason big enough for a rule of its own stands out. */
export interface FamilyReview {
  readonly scan: RowScan;
  readonly states: Readonly<Record<ReviewState, number>>;
  readonly unreviewed: readonly { readonly kind: string; readonly keys: readonly string[] }[];
}

const NO_COUNTS = (): Record<ReviewState, number> => ({
  gone: 0,
  unmatched: 0,
  rejudge: 0,
  unreviewed: 0,
  item: 0,
  deliberate: 0,
  gap: 0,
  wire: 0,
  delete: 0,
  "false-positive": 0,
});

/** The review of each family present in `entries`, with `open` the items still open. */
export function review(entries: readonly RowEntry[], open: ReadonlySet<number>): readonly FamilyReview[] {
  return [...Map.groupBy(entries, (entry) => entry.scan)].map(([family, held]) => {
    const states = NO_COUNTS();
    for (const entry of held) {
      states[reviewState(entry, open)] += 1;
    }
    const waiting = Map.groupBy(
      held.filter((entry) => reviewState(entry, open) === "unreviewed"),
      (entry) => entry.kind,
    );
    return {
      scan: family,
      states,
      unreviewed: [...waiting]
        .map(([kind, rows]) => ({ kind, keys: rows.map(({ key }) => key) }))
        .toSorted((x, y) => y.keys.length - x.keys.length || byKey(x.kind, y.kind)),
    };
  });
}
