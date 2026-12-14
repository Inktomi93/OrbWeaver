// A proposed sort of each reported field into dead, forgotten or ask, from four pieces of evidence. The judgment items
// decide; the sort says which rows need a person first. History and promises are matched to the field's home, not its bare name.

import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { catBlobs, execGit, runGit } from "../../floor/git/git.ts";
import type { SendDestination } from "./boundaries.ts";
import { typeNameOf } from "./plugin-surface.ts";

/** The verdicts the sort gives a row. */
export const VERDICTS = ["dead", "forgotten", "ask"] as const;
/** `dead`: no promise, no outside receiver and no JSON column that persists it. `forgotten`: a promise and a hand-written value or used siblings, and no
 *  reader ever: an unfinished feature. `ask`: an outside receiver, a promise with a removed reader, or a settings key of
 *  the same name no flow connects, or a persisted member with no promise, which a person must judge. */
export type Verdict = (typeof VERDICTS)[number];

/** The four tests behind a verdict. */
export interface SortEvidence {
  /** `commit file`: the newest removed read of the member in a file that named its home then, or null. */
  readonly readerHistory: string | null;
  /** Some write gives the field a literal value rather than copying another value. */
  readonly handAuthored: boolean;
  /** Another field of the same home is wired. */
  readonly siblingsUsed: boolean;
  /** Where a doc or README names `Home.member`, the member alone when one home declares it, or a setting feeds it, `file:line`. */
  readonly promise: string | null;
  /** A settings key of the same name that no flow carries into this field, `file:line`: a mirror the scan cannot see. */
  readonly unseenMirror: string | null;
}

// History of the package sources only: a reader is production code, and docs name members without reading them.
const HISTORY_ARGS = ["log", "-p", "-U0", "--no-merges", "--no-renames", "--format=@@C%h", "--", "packages"] as const;
const HISTORY_BUFFER = 1_073_741_824;
const COMMIT_MARK = "@@C";
const OLD_FILE = "--- a/";
const READ_NAME = /[.?]\.?([A-Za-z_$][\w$]*)\b(?!\s*=[^=>])/gu;
const COMMENT_LINE = /^\s*(?:\/\/|\/?\*)/u;
// One batch holds a bounded slice of the parents' blobs (about 18 MB of the 200 MB the history reaches).
const BLOB_CHUNK = 1000;
// `type X = z.infer<typeof H>`, `type X = H;` and `H as X`: the names a home also goes by.
const ALIAS_GREP = String.raw`(type \w+ = (z\.(infer|input|output)<typeof )?\w+[>;])|(\w+ as \w+)`;
const TYPE_ALIAS = /type (\w+) = (?:z\.(?:infer|input|output)<typeof )?(\w+)[>;]/gu;
const RENAMED = /\b(\w+) as (\w+)\b/gu;
// A type or schema name; `x as const` and `y as string` name no home.
const HOME_NAME = /^(?:[A-Z]\w{2,}|\w+Schema)$/u;
const SCHEMA = "Schema";
const PROMISE_DOCS = ["docs/law/**/*.md", "docs/adr/**/*.md", "packages/**/README.md", "README.md"] as const;
const BACKTICKED = /`([^`\s]+)`/gu;

/** One reported field as the sort's history and promise tests read it. */
interface Owned {
  readonly key: string;
  readonly home: string;
  readonly member: string;
  /** No other scanned home declares a member of this name, so a bare mention or read can only mean this field. */
  readonly onlyHome: boolean;
}

interface Removal {
  readonly commit: string;
  readonly file: string;
}

const blobId = ({ commit, file }: Removal): string => `${commit}^:${file}`;

/** Every name the tree gives another name: each alias recorded under both of its names. */
export function homeAliases(root: string): ReadonlyMap<string, ReadonlySet<string>> {
  const aliases = new Map<string, Set<string>>();
  const pair = (a: string, b: string): void => {
    if (HOME_NAME.test(a) && HOME_NAME.test(b)) {
      aliases.set(a, (aliases.get(a) ?? new Set()).add(b));
      aliases.set(b, (aliases.get(b) ?? new Set()).add(a));
    }
  };
  // A tree outside git has no index to grep.
  if (!existsSync(join(root, ".git"))) {
    return aliases;
  }
  // git grep exits 1 when no line spells an alias
  const grep = runGit(root, ["grep", "-h", "-E", ALIAS_GREP, "--", "packages"], { maxBuffer: HISTORY_BUFFER });
  if (grep.status !== 0 && grep.status !== 1) {
    throw new Error(`git grep failed (exit ${String(grep.status)}): ${grep.stderr.trim()}`);
  }
  const text = grep.stdout;
  for (const pattern of [TYPE_ALIAS, RENAMED]) {
    for (const [, from = "", to = ""] of text.matchAll(pattern)) {
      pair(from, to);
    }
  }
  return aliases;
}

// The names a home is spelled by in source: its own, its schema or type twin, and the aliases the tree gives either.
function homeNames(home: string, aliases: ReadonlyMap<string, ReadonlySet<string>>): readonly string[] {
  const [head = ""] = home.split(".");
  const twin = head.endsWith(SCHEMA) ? typeNameOf(head) : `${head.charAt(0).toLowerCase()}${head.slice(1)}${SCHEMA}`;
  return [...new Set([head, twin, ...(aliases.get(head) ?? []), ...(aliases.get(twin) ?? [])])];
}

// The member names a diff line reads, when it is a removed line of code. A comment that names `x.member` reads nothing.
const removedNames = (line: string): readonly string[] =>
  line.startsWith("-") && !line.startsWith("---") && !COMMENT_LINE.test(line.slice(1)) ? [...line.matchAll(READ_NAME)].map(([, name = ""]) => name) : [];

// Each member's removed reads, newest first, one per commit and file. The history runs to hundreds of megabytes, so it
// is read in place: only a header line or a removed line is cut out of it, and a removal is made only for a member.
function removedReads(root: string, members: ReadonlySet<string>): ReadonlyMap<string, readonly Removal[]> {
  const text = execGit(root, HISTORY_ARGS, { maxBuffer: HISTORY_BUFFER });
  const found = new Map<string, Removal[]>();
  const seen = new Set<string>();
  const at = { commit: "", file: "" };
  for (let start = 0; start < text.length; ) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    const lead = text.charCodeAt(start);
    if (lead === COMMIT_LEAD || lead === REMOVED_LEAD) {
      const line = text.slice(start, end);
      if (line.startsWith(COMMIT_MARK)) {
        at.commit = line.slice(COMMIT_MARK.length);
      } else if (line.startsWith(OLD_FILE)) {
        at.file = line.slice(OLD_FILE.length);
      }
      recordRemoved(line, at, members, { found, seen });
    }
    start = end + 1;
  }
  return found;
}

// Record each member a removed line reads, once per member, commit and file.
function recordRemoved(
  line: string,
  { commit, file }: Removal,
  members: ReadonlySet<string>,
  into: { readonly found: Map<string, Removal[]>; readonly seen: Set<string> },
): void {
  for (const name of removedNames(line)) {
    const key = `${name} ${commit}^:${file}`;
    if (members.has(name) && !into.seen.has(key)) {
      into.seen.add(key);
      into.found.getOrInsert(name, []).push({ commit, file });
    }
  }
}

// The first character of the only lines removedReads reads: a commit mark, and a removed line or its file header.
const COMMIT_LEAD = COMMIT_MARK.charCodeAt(0);
const REMOVED_LEAD = "-".charCodeAt(0);

// The parent-commit text of each removal's file, by its index in `removals`, one bounded batch at a time.
function parentBlobs(root: string, removals: readonly Removal[]): Generator<readonly [number, string]> {
  return catBlobs(
    root,
    removals.map(({ commit, file }) => `${commit}^:${file}`),
    { chunk: BLOB_CHUNK, maxBuffer: HISTORY_BUFFER },
  );
}

const wordOf = (names: readonly string[]): RegExp => new RegExp(String.raw`\b(?:${names.map((name) => name.replaceAll("$", "\\$")).join("|")})\b`, "u");

interface BlobRequests {
  readonly removals: readonly Removal[];
  readonly indexOf: ReadonlyMap<string, number>;
  readonly asking: ReadonlyMap<number, readonly { readonly key: string; readonly home: RegExp }[]>;
}

// Each distinct parent blob once, and per blob the fields whose member a removal there read, with their home's names.
function blobRequests(
  fields: readonly Owned[],
  reads: ReadonlyMap<string, readonly Removal[]>,
  aliases: ReadonlyMap<string, ReadonlySet<string>>,
): BlobRequests {
  const removals: Removal[] = [];
  const indexOf = new Map<string, number>();
  const asking = new Map<number, { readonly key: string; readonly home: RegExp }[]>();
  for (const field of fields.filter(({ onlyHome }) => !onlyHome)) {
    const home = wordOf(homeNames(field.home, aliases));
    for (const removal of reads.get(field.member) ?? []) {
      const at = indexOf.getOrInsertComputed(blobId(removal), () => removals.push(removal) - 1);
      const list = asking.get(at) ?? [];
      list.push({ key: field.key, home });
      asking.set(at, list);
    }
  }
  return { removals, indexOf, asking };
}

/** For each field, the newest removed read of its member: any, when one home alone declares the name, or else one in a
 *  file whose parent version named the field's home. */
function readerHistory(root: string, fields: readonly Owned[], aliases: ReadonlyMap<string, ReadonlySet<string>>): ReadonlyMap<string, string> {
  // A tree outside git, such as a planted one, has no history to read.
  if (!existsSync(join(root, ".git"))) {
    return new Map();
  }
  const reads = removedReads(root, new Set(fields.map(({ member }) => member)));
  const { removals, indexOf, asking } = blobRequests(fields, reads, aliases);
  const named = new Set<string>();
  for (const [at, text] of parentBlobs(root, removals)) {
    for (const { key } of (asking.get(at) ?? []).filter(({ home }) => home.test(text))) {
      named.add(`${key} ${String(at)}`);
    }
  }
  const found = new Map<string, string>();
  for (const field of fields) {
    const removal = (reads.get(field.member) ?? []).find((candidate) => field.onlyHome || named.has(`${field.key} ${String(indexOf.get(blobId(candidate)))}`));
    if (removal !== undefined) {
      found.set(field.key, `${removal.commit} ${removal.file}`);
    }
  }
  return found;
}

// A one-word lowercase name (`host`, `at`) names many things in prose, so only `Home.member` promises it.
const isDistinctive = (member: string): boolean => /[A-Z_]/u.test(member);

/** One doc line and the last part of each token it backticks. */
interface DocLine {
  readonly at: string;
  readonly tokens: ReadonlySet<string>;
}

interface DocTokens {
  /** Where each backticked token is first written: whole, as its last two parts, and its last part. */
  readonly first: ReadonlyMap<string, string>;
  /** Each last part to every line that backticks it, in file and line order. */
  readonly lines: ReadonlyMap<string, readonly DocLine[]>;
}

function docTokens(root: string): DocTokens {
  const first = new Map<string, string>();
  const lines = new Map<string, DocLine[]>();
  const note = (name: string, at: string): void => {
    first.getOrInsert(name, at);
  };
  for (const file of globSync([...PROMISE_DOCS], { cwd: root, exclude: (path) => path.includes("node_modules") }).sort()) {
    for (const [index, text] of readFileSync(join(root, file), "utf8").split("\n").entries()) {
      const at = `${file}:${String(index + 1)}`;
      const tokens = new Set<string>();
      for (const [, token = ""] of text.matchAll(BACKTICKED)) {
        const parts = token.split(".");
        const last = parts.at(-1) ?? "";
        note(token, at);
        note(parts.slice(-2).join("."), at);
        note(last, at);
        // a path such as `image_url.url` names each member it steps through
        for (const part of parts) {
          tokens.add(part);
        }
      }
      for (const token of tokens) {
        lines.getOrInsert(token, []).push({ at, tokens });
      }
    }
  }
  return { first, lines };
}

// A settings field promises its feature to whoever sets it. A flow carries that promise into each field it fills, so a
// knob mirrored into a carrier stays promised without a name match.
const SETTINGS_HOMES = "packages/contracts/src/settings/";

/** One declared field as the promise test reads it: its report key, where it sits, its home and member, and the
 *  declaration keys a flow from it starts at. */
export interface PromiseField {
  readonly key: string;
  readonly file: string;
  readonly line: number;
  readonly home: string;
  readonly member: string;
  readonly keys: Iterable<string>;
}

/** What the sort's promise test needs about one field from the whole scan. */
export type FieldPromise = Pick<SortedField, "onlyHome" | "setting" | "namedSetting"> & { readonly siblings: readonly string[] };

interface SettingPromises {
  /** Each settings field, and each field a flow from one fills, to that setting's `file:line`. */
  readonly fed: ReadonlyMap<string, string>;
  /** The first settings field of each member name, `file:line`. */
  readonly named: ReadonlyMap<string, string>;
}

const homeOf = (field: PromiseField): string => `${field.file}:${field.home}`;

// Every declaration key a value starting at `keys` reaches through flows, however many hops.
function carriedFrom(keys: Iterable<string>, carriesInto: ReadonlyMap<string, ReadonlySet<string>>): ReadonlySet<string> {
  const seen = new Set(keys);
  const queue = [...seen];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const into of carriesInto.get(next) ?? []) {
      if (!seen.has(into)) {
        seen.add(into);
        queue.push(into);
      }
    }
  }
  return seen;
}

function settingPromises(fields: readonly PromiseField[], carriesInto: ReadonlyMap<string, ReadonlySet<string>>): SettingPromises {
  const owner = new Map(fields.flatMap((field) => [...field.keys].map((key) => [key, field.key] as const)));
  const fed = new Map<string, string>();
  const named = new Map<string, string>();
  for (const field of fields.filter((entry) => entry.file.startsWith(SETTINGS_HOMES))) {
    const at = `${field.file}:${String(field.line)}`;
    named.set(field.member, named.get(field.member) ?? at);
    for (const filled of [field.key, ...[...carriedFrom(field.keys, carriesInto)].flatMap((key) => owner.get(key) ?? [])]) {
      fed.set(filled, fed.get(filled) ?? at);
    }
  }
  return { fed, named };
}

// One concept per home: a schema and its type twin, or a home and an alias the tree gives it, are one home even in two
// files. Unrelated homes of one name in two files stay apart. Each home maps to the first home of its concept.
function conceptsOf(fields: readonly PromiseField[], aliases: ReadonlyMap<string, ReadonlySet<string>>): ReadonlyMap<string, string> {
  const byHome = new Map<string, string[]>();
  for (const field of fields) {
    const list = byHome.get(field.home) ?? [];
    list.push(homeOf(field));
    byHome.set(field.home, list);
  }
  const root = new Map<string, string>();
  const find = (home: string): string => {
    const up = root.get(home) ?? home;
    return up === home ? home : find(up);
  };
  for (const field of fields) {
    const [head, ...rest] = field.home.split(".");
    const twins = homeNames(field.home, aliases)
      .filter((name) => name !== head)
      .flatMap((name) => byHome.get([name, ...rest].join(".")) ?? []);
    for (const twin of twins) {
      const [a, b] = [find(homeOf(field)), find(twin)].sort();
      if (a !== undefined && b !== undefined && a !== b) {
        root.set(b, a);
      }
    }
  }
  return new Map(fields.map((field) => [homeOf(field), find(homeOf(field))]));
}

/** What the sort's promise test needs about a field from the whole scan: whether one home alone declares its member
 *  name, the other members of its home, the setting that feeds it, and a same-named setting no flow connects. */
export function promiseFacts(
  fields: readonly PromiseField[],
  carriesInto: ReadonlyMap<string, ReadonlySet<string>>,
  aliases: ReadonlyMap<string, ReadonlySet<string>>,
): (field: PromiseField) => FieldPromise {
  const concepts = conceptsOf(fields, aliases);
  const conceptOf = (field: PromiseField): string => concepts.get(homeOf(field)) ?? homeOf(field);
  const homes = new Map<string, Set<string>>();
  const members = new Map<string, Set<string>>();
  for (const field of fields) {
    homes.set(field.member, (homes.get(field.member) ?? new Set()).add(conceptOf(field)));
    members.set(conceptOf(field), (members.get(conceptOf(field)) ?? new Set()).add(field.member));
  }
  const { fed, named } = settingPromises(fields, carriesInto);
  return (field) => ({
    onlyHome: homes.get(field.member)?.size === 1,
    siblings: [...(members.get(conceptOf(field)) ?? [])].filter((member) => member !== field.member),
    setting: fed.get(field.key) ?? null,
    namedSetting: named.get(field.member) ?? null,
  });
}

/** One reported field as the sort reads it. */
export interface SortedField extends Owned {
  /** Some write gives the field a literal value rather than copying another value. */
  readonly handAuthored: boolean;
  readonly siblingsUsed: boolean;
  /** Where the value leaves the process with no receiver found, if anywhere. */
  readonly sent: readonly string[];
  /** The JSON columns that persist it, `table.column`. */
  readonly stored: readonly string[];
  /** The settings field this one is, or that a flow carries into it, `file:line`. */
  readonly setting: string | null;
  /** A settings field of the same name that no flow carries into this one, `file:line`. */
  readonly namedSetting: string | null;
}

/** The sort's evidence lookups for one run, built once over the reported fields. */
export class FieldSort {
  readonly #aliases: ReadonlyMap<string, ReadonlySet<string>>;
  readonly #history: ReadonlyMap<string, string>;
  readonly #promises: ReadonlyMap<string, string>;
  readonly #lines: ReadonlyMap<string, readonly DocLine[]>;

  constructor(root: string, fields: readonly Owned[], aliases: ReadonlyMap<string, ReadonlySet<string>>) {
    this.#aliases = aliases;
    this.#history = readerHistory(root, fields, this.#aliases);
    const { first, lines } = docTokens(root);
    this.#promises = first;
    this.#lines = lines;
  }

  /** The doc line that names a field a provider receives: a promise of the field, or a line that backticks the member
   *  beside its home or a sibling member, so a common word such as `type` is cited only where its home is meant. */
  providerCite(field: Owned & { readonly siblings: readonly string[] }): string | null {
    const near = new Set([...homeNames(field.home, this.#aliases), ...field.siblings]);
    const beside = (this.#lines.get(field.member) ?? []).find((line) => [...line.tokens].some((token) => token !== field.member && near.has(token)));
    return this.#docPromise(field) ?? beside?.at ?? null;
  }

  // A backticked `Home.member` under any name of the home, or the bare member when it is distinctive and one home declares it.
  #docPromise(field: Owned): string | null {
    const last = field.home.split(".").at(-1) ?? "";
    const qualified = [field.home, last, ...homeNames(field.home, this.#aliases)].map((name) => `${name}.${field.member}`);
    const named = qualified.map((token) => this.#promises.get(token)).find((at) => at !== undefined);
    return named ?? (field.onlyHome && isDistinctive(field.member) ? (this.#promises.get(field.member) ?? null) : null);
  }

  sort(field: SortedField): { readonly verdict: Verdict; readonly evidence: SortEvidence } {
    const promise = field.setting ?? this.#docPromise(field);
    const evidence: SortEvidence = {
      readerHistory: this.#history.get(field.key) ?? null,
      handAuthored: field.handAuthored,
      siblingsUsed: field.siblingsUsed,
      promise,
      unseenMirror: promise === null && isDistinctive(field.member) ? field.namedSetting : null,
    };
    // A column write is no outside receiver: a column no query reads back is dead like any unread field.
    const sentOut = field.sent.some((sent) => !sent.startsWith(`${COLUMN} `));
    return { verdict: verdictOf(evidence, sentOut, field.stored.length > 0), evidence };
  }
}

const COLUMN: SendDestination = "column";

// A persisted member is never dead: rows already stored hold it, and deleting it breaks reading them.
function verdictOf(evidence: SortEvidence, sentOut: boolean, stored: boolean): Verdict {
  if (sentOut || evidence.unseenMirror !== null) {
    return "ask";
  }
  if (evidence.promise === null) {
    return stored ? "ask" : "dead";
  }
  return evidence.readerHistory === null && (evidence.handAuthored || evidence.siblingsUsed) ? "forgotten" : "ask";
}
