// The `pnpm unwired` verbs. `graph`, `graph-verify`, `graph-css`, `graph-dom` and `codes` run the reference graph over
// the one merged program (./graph/scan.ts) and write its buckets, a member bucket's find-references verdicts, the custom
// properties nothing reads, the class and data-* hooks with no partner, or the error codes nothing throws or handles;
// `graph-dom` reads source, so it refuses `--from`, and reads the merged program alone, so it refuses every flag that
// shapes or dumps a build. `graph-worlds-check` proves the merged program against each world's
// own (./graph/worlds-check.ts) and exits 1 while a merged-program error is unexplained. `ports` writes the
// restated-port targets the derive codemod reads; the member scan (`scan`, also the bare verb) and the dead-inside-live
// verbs `fields`, `unions`, `params`, `shapes`, `procedures` and `columns` query the graph, and each writes one report
// under reports/unwired/ with its judged rows apart; `removed-keys` resolves
// every receiver site of a removed contract key over the graph session's merged program and exits 1 while one still
// sends it; `coverage` runs the test suites with V8 coverage and writes what no run executed
// (./coverage.ts); `hits` prints every literal hit of a name across the tracked tree, classified by where it sits
// (./literal-hits.ts); `graph-trial` deletes each finding of the named buckets in a throwaway snapshot
// (./graph/trial.ts); `graph-census` counts the compiler's references to every product member by the context each
// sits in and the role the graph gave it (./graph/census.ts), and refuses `--from`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import process from "node:process";
import { z } from "zod";
import { EXIT } from "../floor/cli/exit-contract.ts";
import { describeThrown, UsageError } from "../floor/cli/run-tool.ts";
import { runGit } from "../floor/git/git.ts";
import { COVERAGE_USAGE, runCoverage } from "./coverage.ts";
import type { ConsumerReport, DeliberateEntry, DeliberateMark, DeliberateRun } from "./deliberate.ts";
import { DELIBERATE, deliberatePath, describesTree, excusedNothing, staleDeliberate } from "./deliberate.ts";
import type { Verdict as SortVerdict } from "./field-sort.ts";
import { VERDICTS as SORT_VERDICTS } from "./field-sort.ts";
import type { WalkScope } from "./files-scope.ts";
import { inScope, walkScope } from "./files-scope.ts";
import type { Bucket, MemberBucket } from "./graph/analyse.ts";
import { BUCKETS, MEMBER_BUCKETS } from "./graph/analyse.ts";
import { censusText, SITE_CLASSES, shapeLine, TOP_SHAPES } from "./graph/census.ts";
import { CSS_BUCKETS } from "./graph/css.ts";
import { DOM_BUCKETS } from "./graph/dom.ts";
import type { LostBreakdown } from "./graph/lost.ts";
import type { GraphOptions, ProfileKind } from "./graph/options.ts";
import { ABLATIONS, FRESH_BUILD, PROFILES, profileKinds, traceOf, whyTarget } from "./graph/options.ts";
import { outsideTable } from "./graph/procedures.ts";
import { compilerProfileLines, profileLines } from "./graph/profile.ts";
import type { Query, QueryAnswer } from "./graph/query.ts";
import type { GraphSessionReport } from "./graph/scan.ts";
import {
  censusGraph,
  codesGraph,
  columnsGraph,
  cssGraph,
  domGraph,
  fieldsGraph,
  memberScanGraph,
  paramsGraph,
  proceduresGraph,
  queryGraph,
  removedKeysGraph,
  scanGraph,
  shapesGraph,
  trialGraph,
  unionsGraph,
  verifyGraph,
} from "./graph/scan.ts";
import type { TrialBucket } from "./graph/trial.ts";
import { BLIND_SHAPES, CONTROL_SIDES, TRIAL_BUCKETS, TRIAL_GROUP, TRIAL_NO_VERDICT, TRIAL_PHASES, TRIAL_VERDICTS } from "./graph/trial.ts";
import { FileLedger } from "./graph/trial-ledger.ts";
import { VERDICTS } from "./graph/verify.ts";
import type { WorldsCheck } from "./graph/worlds-check.ts";
import { checkWorldsWatched } from "./graph/worlds-check.ts";
import type { JudgedEntry, StaleJudged } from "./judged.ts";
import { holdsJudged } from "./judged.ts";
import { JUDGED_FIELDS } from "./judged-fields.ts";
import type { LiteralStage } from "./literal-hits.ts";
import { HITS_USAGE, runHits } from "./literal-hits.ts";
import type { ClusterGroup, PortTarget, TargetKind } from "./port-targets.ts";

/** `scan` is the member scan, and the bare invocation runs it. */
const SCAN_VERBS = ["scan", "fields", "params", "unions", "shapes", "procedures", "columns"] as const;
type ScanVerb = (typeof SCAN_VERBS)[number];
const STALE_VERB = "deliberate-stale";
const VERBS = [...SCAN_VERBS, "ports", "removed-keys", STALE_VERB] as const;
type Verb = (typeof VERBS)[number];

const COVERAGE_VERB = "coverage";
const POSITIVE_COUNT = /^[1-9]\d*$/u;
/** The verb that deletes each finding in a throwaway snapshot. */
const TRIAL_VERB = "graph-trial";
const TRIAL_SYNOPSIS = `pnpm unwired ${TRIAL_VERB} --bucket=<${TRIAL_BUCKETS.join("|")}> [--bucket=<name>]... [--verdict=<${SORT_VERDICTS.join("|")}>]... [--limit=<n>] [--profile=<${PROFILES.join("|")}>[,...]] [--root=<dir>] [--out=<file>]`;
const HITS_VERB = "hits";
/** The reference-graph verbs: the buckets, a member bucket's find-references check, the custom-property pass, the
 *  DOM-hook pass, the queries each name is asked (./graph/query.ts), and the merged program checked against each world. */
const GRAPH_VERBS = [
  "graph",
  "graph-verify",
  "graph-css",
  "graph-dom",
  "graph-why",
  "graph-users",
  "graph-impact",
  "graph-reach",
  "graph-worlds-check",
  "graph-census",
  "codes",
] as const;
type GraphVerb = (typeof GRAPH_VERBS)[number];
const GRAPH_OUT: Readonly<Record<GraphVerb, string>> = {
  graph: "reports/unwired/graph.json",
  "graph-verify": "reports/unwired/graph-verify.json",
  "graph-css": "reports/unwired/graph-css.json",
  "graph-dom": "reports/unwired/graph-dom.json",
  "graph-why": "reports/unwired/graph-why.json",
  "graph-users": "reports/unwired/graph-users.json",
  "graph-impact": "reports/unwired/graph-impact.json",
  "graph-reach": "reports/unwired/graph-reach.json",
  codes: "reports/unwired/codes.json",
  "graph-worlds-check": "reports/unwired/graph-worlds-check.json",
  "graph-census": "reports/unwired/graph-census.json",
};
// The query each query verb asks; the other graph verbs ask none.
const QUERY_OF: Readonly<Partial<Record<GraphVerb, Query>>> = { "graph-why": "why", "graph-users": "users", "graph-impact": "impact", "graph-reach": "reach" };
// What a session that builds its graph takes; one that may read a dump takes `--from` too.
const GRAPH_BUILD_USAGE = `[--explain-lost] [--profile[=<${PROFILES.join("|")}>[,...]]] [--why=<member|Owner.member|file:line>]... [--files=<prefix>[,<prefix>]...] [--trace=<axis:prop|tv|param-key[:prefix]|verify-chain|flow-walk>]... [--ablate=<${ABLATIONS.join("|")}>]... [--dump=<file>]`;
const GRAPH_SESSION_USAGE = `${GRAPH_BUILD_USAGE} [--from=<file>]`;
const USAGE = `usage: pnpm unwired [${SCAN_VERBS.join("|")}] [--root=<dir>] [--out=<file>] | pnpm unwired ports [--root=<dir>] [--out=<file>] [--leg=<B|C|D|E|F>] [--cluster=<group>] | pnpm unwired removed-keys [--root=<dir>] [--base=<rev>] [--head=<rev>] | pnpm unwired deliberate-stale [--root=<dir>] [--reports=<file>,...] | pnpm unwired graph|graph-css|codes [--root=<dir>] [--out=<file>] ${GRAPH_SESSION_USAGE} | pnpm unwired graph-dom [--root=<dir>] [--out=<file>] [--profile[=<${PROFILES.join("|")}>[,...]]] | pnpm unwired graph-why|graph-users|graph-impact|graph-reach <name|Owner.member|file:line|file>... [--root=<dir>] [--out=<file>] ${GRAPH_SESSION_USAGE} | pnpm unwired graph-worlds-check [--root=<dir>] [--out=<file>] | pnpm unwired graph-census [--sample=<n>] [--root=<dir>] [--out=<file>] ${GRAPH_BUILD_USAGE} | pnpm unwired graph-verify --bucket=<${MEMBER_BUCKETS.join("|")}> [--sample=<n>] [--root=<dir>] [--out=<file>] ${GRAPH_SESSION_USAGE} | ${TRIAL_SYNOPSIS} | ${COVERAGE_USAGE} | ${HITS_USAGE}`;
const DEFAULT_PORTS_OUT = "reports/unwired/port-targets.json";
const DEFAULT_BASE = "main";
const DEFAULT_HEAD = "HEAD";

/** What the ports census cannot see, written into its report and printed with every run. */
const PORT_LIMITS: readonly string[] = [
  "A value is followed only through a member, a forwarding lambda, a spread and a destructured member; a port member fed through a let hop is invisible, as the orb/derived-port-member rule's limit test holds.",
  "Two shapes are one concept only through a flow, a type reference, an alias or a heritage clause; a look-alike with no flow is a review target until the distinct-lookalikes list judges it.",
  "A whole restated type with no port member is the shapes scan's row, not a ports target.",
  "A port reached only through a string-addressed registry, a JSON or scenario file, or from outside the tree is not a flow.",
];

/** The options every scan takes: the root, the deliberate and judged lists and a progress log. */
interface ScanOptions {
  readonly root: string;
  readonly deliberate: readonly DeliberateEntry[];
  /** The rows a board item owns, for this scan's report. */
  readonly judged: readonly JudgedEntry[];
  readonly log: (line: string) => void;
}

interface Finding {
  readonly kind: string;
  readonly file: string;
  readonly line: number;
  readonly home: string;
  readonly member: string;
}

interface Report {
  readonly scanned: number;
  readonly unwired: readonly Finding[];
  readonly deliberate: readonly (Finding & DeliberateMark)[];
  readonly staleJudged: readonly StaleJudged[];
  /** What the scan cannot see, printed after its summary. */
  readonly limits?: readonly string[];
}

/** A scan verb's report path, and its run with what its summary line adds to the bucket counts. */
interface Scan {
  readonly out: string;
  readonly execute: (options: ScanOptions) => Promise<{ readonly report: Report; readonly counts: string }>;
}

function scan<Found extends Report>(out: string, run: (options: ScanOptions) => Found | Promise<Found>, counts: (report: Found) => string = () => ""): Scan {
  return {
    out,
    execute: async (options): Promise<{ readonly report: Report; readonly counts: string }> => {
      const report = await run(options);
      return { report, counts: counts(report) };
    },
  };
}

function literalLine(stage: LiteralStage | null): string {
  if (stage === null) {
    return "literal stage: no git index at the root, so no row was searched";
  }
  const moved = Object.entries(stage.movedBy)
    .map(([kind, count]) => `${kind}:${String(count)}`)
    .join(",");
  return `literal stage: files=${String(stage.files)} ignored=${String(stage.ignored)} control=${stage.control.key}:${String(stage.control.hits)} dead ${String(stage.deadBefore)} -> ${String(stage.deadAfter)} moved=${moved} staleOnly=${String(stage.staleOnly)} ownHits=${String(stage.ownHits)} neverWritten ask=${String(stage.neverWritten.ask)} dead=${String(stage.neverWritten.dead)} unsearchable=${String(stage.unsearchable)}`;
}

/** Each scan's judged list: the rows a board item owns. */
const JUDGED: Readonly<Record<ScanVerb, readonly JudgedEntry[]>> = {
  scan: [],
  fields: JUDGED_FIELDS,
  params: [],
  unions: [],
  shapes: [],
  procedures: [],
  columns: [],
};

// Every list a report writes, by its name, so a new bucket reaches the summary line without a hand-kept count.
const NOT_A_BUCKET: ReadonlySet<string> = new Set(["limits"]);
const bucketCounts = (report: object): string =>
  Object.entries(report)
    .flatMap(([name, value]: [string, unknown]) => (Array.isArray(value) && !NOT_A_BUCKET.has(name) ? [`${name}=${String(value.length)}`] : []))
    .join(" ");

const SCANS: Readonly<Record<ScanVerb, Scan>> = {
  scan: scan("reports/unwired/unwired.json", ({ root, deliberate, judged, log: report }) => memberScanGraph(root, { deliberate, judged }, report)),
  fields: scan(
    "reports/unwired/fields.json",
    ({ root, deliberate, judged, log: report }) => fieldsGraph(root, { deliberate, judged }, report),
    (report) =>
      ` stored=${String(report.unwired.filter(({ stored }) => stored.length > 0).length)} sent=${Object.entries(report.sentBy)
        .map(([destination, count]) => `${destination}:${String(count)}`)
        .join(",")}\n${literalLine(report.literalStage)}`,
  ),
  params: scan("reports/unwired/params.json", ({ root, deliberate, judged, log: report }) => paramsGraph({ root, deliberate, judged }, report)),
  unions: scan("reports/unwired/unions.json", ({ root, deliberate, judged, log: report }) => unionsGraph(root, { deliberate, judged }, report)),
  shapes: scan("reports/unwired/shapes.json", ({ root, deliberate, judged, log: report }) => shapesGraph({ root, deliberate, judged }, report)),
  procedures: scan("reports/unwired/procedures.json", (options) => proceduresGraph(options, options.log), outsideTable),
  columns: scan("reports/unwired/columns.json", ({ root, deliberate, judged, log: report }) => columnsGraph({ root, deliberate, judged }, report)),
};

interface Args {
  readonly verb: Verb;
  readonly root: string;
  readonly out: string | null;
  /** The ports verb's `--leg` and `--cluster`, checked against their tuples when the verb loads the census. */
  readonly leg: string | null;
  readonly cluster: string | null;
  /** The revisions `removed-keys` compares: the branch's head against its merge base with `base`. */
  readonly base: string;
  readonly head: string;
  /** The consumer reports `deliberate-stale` reads, or null for each consumer's own report path. */
  readonly reports: readonly string[] | null;
}

function oneOf<T extends string>(flag: string, value: string | null, allowed: readonly T[]): T | null {
  const found = allowed.find((candidate) => candidate === value);
  if (value !== null && found === undefined) {
    throw new UsageError(`--${flag}=${value}: expected one of ${allowed.join(", ")}`);
  }
  return found ?? null;
}

function parseArgs(argv: readonly string[]): Args {
  const [first] = argv;
  const named = VERBS.find((candidate) => candidate === first);
  const verb = named ?? "scan";
  const flags = new Map<string, string>();
  const rest = named === undefined ? argv : argv.slice(1);
  for (const arg of rest) {
    const match = /^--(root|out|leg|cluster|base|head|reports)=(.+)$/u.exec(arg);
    if (match === null) {
      throw new UsageError(`${arg}: unknown argument\n${USAGE}`);
    }
    flags.set(match[1] ?? "", match[2] ?? "");
  }
  return {
    verb,
    root: resolve(flags.get("root") ?? process.cwd()),
    out: flags.get("out") ?? null,
    leg: flags.get("leg") ?? null,
    cluster: flags.get("cluster") ?? null,
    base: flags.get("base") ?? DEFAULT_BASE,
    head: flags.get("head") ?? DEFAULT_HEAD,
    reports: flags.get("reports")?.split(",") ?? null,
  };
}

// The scans that apply the deliberate list, by the report each writes unless `--out` moves it.
const DELIBERATE_CONSUMERS: readonly string[] = [GRAPH_OUT.graph, GRAPH_OUT.codes, ...SCAN_VERBS.map((verb) => SCANS[verb].out)];

// The commit a root's checkout is at, or empty outside a repository, as a planted tree is.
function headOf(root: string): string {
  const result = runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return result.status === 0 ? result.stdout.trim() : "";
}

/** What a consuming scan records beside its report for the excused-nothing check (deliberate.ts excusedNothing). */
function deliberateRun(root: string, rows: readonly DeliberateMark[]): DeliberateRun {
  return { root, head: headOf(root), applied: [...new Set(rows.map(({ entry }) => entry))].toSorted() };
}

// Each entry under `scope` whose file, home or member the tree no longer declares, one line each. A scoped build names
// only the entries under its prefixes, as it does its judged ones.
function writeStaleDeliberate(root: string, scope: WalkScope = null): number {
  const stale = staleDeliberate(
    root,
    DELIBERATE.filter((entry) => inScope(scope, deliberatePath(entry))),
  );
  for (const { stale: kind, entry } of stale) {
    process.stdout.write(`stale-deliberate\t${kind}\t${entry}\n`);
  }
  return stale.length;
}

// Each judged entry whose row is gone or whose item closed, one line each.
function writeStaleJudged(stale: readonly StaleJudged[]): void {
  for (const { stale: kind, key, item } of stale) {
    process.stdout.write(`stale-judged\t${kind}\t${key}\t${String(item)}\n`);
  }
}

// A scan fails while its judged or its deliberate list holds a stale entry, in the tree that holds that list: in any other
// root every row is gone, which says nothing about the list.
const ruledExit = (root: string, judged: readonly StaleJudged[], deliberate: number): number =>
  (judged.length > 0 && holdsJudged(root)) || (deliberate > 0 && describesTree(root)) ? EXIT.violations : EXIT.clean;

const deliberateRunSchema = z.object({ deliberateRun: z.object({ root: z.string(), head: z.string(), applied: z.array(z.string()) }).optional() });

// A consumer report's run block, or null when the report is missing, unreadable or carries none.
function consumerReport(root: string, path: string): ConsumerReport {
  const at = resolve(checkoutOf(root), path);
  if (!existsSync(at)) {
    return { path, run: null };
  }
  const read = deliberateRunSchema.safeParse(JSON.parse(readFileSync(at, "utf8")));
  return { path, run: read.success ? (read.data.deliberateRun ?? null) : null };
}

function runDeliberateStale(args: Args): number {
  const structural = writeStaleDeliberate(args.root);
  const reports = (args.reports ?? DELIBERATE_CONSUMERS).map((path) => consumerReport(args.root, path));
  const { stale, unjudged, skipped } = excusedNothing(DELIBERATE, reports, { root: args.root, head: headOf(args.root) });
  for (const { stale: kind, entry } of stale) {
    process.stdout.write(`stale-deliberate\t${kind}\t${entry}\n`);
  }
  for (const entry of unjudged) {
    process.stdout.write(`unjudged\t${entry}\n`);
  }
  for (const { why, path } of skipped) {
    process.stdout.write(`skipped\t${why}\t${path}\n`);
  }
  const judged = reports.length - skipped.length;
  log(
    `stale-deliberate=${String(structural + stale.length)} unjudged=${String(unjudged.length)} over ${String(judged)} of ${String(reports.length)} consumer reports; skipped=${String(skipped.length)}`,
  );
  // A stale row is certain; an unjudged entry may be applied by a skipped scan, so that run is no verdict.
  if (structural + stale.length > 0) {
    return EXIT.violations;
  }
  return unjudged.length > 0 ? EXIT.toolError : EXIT.clean;
}

async function runRemovedKeys(args: Args): Promise<number> {
  const report = await removedKeysGraph({ root: args.root, base: args.base, head: args.head }, log);
  for (const { key, senders, loose, unresolved, other } of report.removed) {
    for (const hit of senders) {
      process.stdout.write(`sender\t${key}\t${hit.receiver}\t${hit.at}\t${hit.text}\n`);
    }
    for (const hit of loose) {
      process.stdout.write(`loose\t${key}\t${hit.receiver}\t${hit.at}\t${hit.destination}\t${hit.text}\n`);
    }
    for (const hit of unresolved) {
      process.stdout.write(`unresolved\t${key}\t${hit.receiver}\t${hit.at}\t${hit.reason}\t${hit.text}\n`);
    }
    process.stdout.write(`other\t${key}\t${String(other)} sites on another member\n`);
  }
  const scanned = Object.entries(report.scanned)
    .map(([receiver, files]) => `${receiver}:${files}`)
    .join(",");
  log(
    `${report.base}...${report.head}: removed=${report.removed.length} scanned=${scanned} ${report.failed ? "FAILED: a removed key still has a sender" : "no sender"}`,
  );
  if (report.session !== null) {
    logSession(report.session);
  }
  logLimits(report.limits);
  return report.failed ? EXIT.violations : EXIT.clean;
}

// The kinds whose data lands in packages/contracts, in the area of the concept's owner.
const CONTRACTS_MOVES: ReadonlySet<TargetKind> = new Set<TargetKind>(["move-to-contracts", "split"]);

const areaOfCluster = (cluster: string): string => cluster.slice(0, cluster.indexOf(":"));

// One concept: its owner, and every site a leg edits to finish it.
interface ClusterSummary {
  readonly cluster: string;
  readonly group: ClusterGroup;
  readonly owners: readonly string[];
  readonly sites: readonly string[];
}

// What a cluster group edits, so two groups can run side by side when their files, doors and contracts areas are disjoint.
interface GroupSummary {
  readonly group: ClusterGroup;
  readonly clusters: number;
  readonly targets: number;
  readonly files: readonly string[];
  readonly doors: readonly string[];
  readonly contracts: readonly string[];
}

const sorted = (values: Iterable<string>): readonly string[] => [...new Set(values)].sort();

function summarizeClusters(targets: readonly PortTarget[]): readonly ClusterSummary[] {
  const byCluster = new Map<string, PortTarget[]>();
  for (const target of targets) {
    byCluster.set(target.cluster, [...(byCluster.get(target.cluster) ?? []), target]);
  }
  return [...byCluster.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cluster, members]) => ({
      cluster,
      group: members[0]?.clusterGroup ?? "other",
      owners: sorted(members.map((target) => target.ownerAt)),
      sites: members.map((target) => `${target.file}:${target.line} ${target.kind} ${target.members.join(",")}`),
    }));
}

function summarizeGroup(group: ClusterGroup, targets: readonly PortTarget[]): GroupSummary {
  const mine = targets.filter((target) => target.clusterGroup === group);
  const files = sorted(mine.flatMap((target) => [target.file, ...target.exports.map((entry) => entry.file)]));
  const moves = mine.filter((target) => CONTRACTS_MOVES.has(target.kind)).map((target) => areaOfCluster(target.cluster));
  return {
    group,
    clusters: new Set(mine.map((target) => target.cluster)).size,
    targets: mine.length,
    files,
    doors: sorted([...files.filter((file) => file.endsWith("/index.ts")), ...moves.map((area) => `packages/server/src/domain/${area}/index.ts`)]),
    contracts: sorted([
      ...files.filter((file) => file.startsWith("packages/contracts/")).map((file) => file.replace(/^(packages\/contracts\/src\/[^/.]+).*$/u, "$1/")),
      ...moves.map((area) => `packages/contracts/src/${area}/`),
    ]),
  };
}

// The checkout that holds `root`: a scan rooted in a package still files its report under the repository's `reports/`,
// the one place `.gitignore` covers. A root outside any checkout keeps its own.
function checkoutOf(root: string): string {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      return root;
    }
  }
}

function write(root: string, out: string, body: unknown): string {
  const path = resolve(checkoutOf(root), out);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(body, null, 1)}\n`);
  return path;
}

const log = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

const logLimits = (limits: readonly string[]): void => {
  log(["limits: what this scan cannot see", ...limits.map((limit) => `- ${limit}`)].join("\n"));
};

interface GraphArgs {
  readonly verb: GraphVerb;
  readonly root: string;
  readonly out: string;
  readonly bucket: MemberBucket | null;
  readonly sample: number | null;
  /** The names a query verb asks about. */
  readonly names: readonly string[];
  readonly options: GraphOptions;
}

const GRAPH_FLAG = /^--(root|out|bucket|sample|profile|why|files|trace|ablate|dump|from|explain-lost)(?:=(.+))?$/u;
const VERIFY_FLAGS: ReadonlySet<string> = new Set(["bucket", "sample"]);
// The verify flag the census reads too: an even sample of the members it asks.
const SAMPLE_FLAG = "sample";
const SOURCE_VERBS: Readonly<Partial<Record<GraphVerb, string>>> = {
  "graph-dom": "reads the program's source, which a dump does not carry",
  "graph-census": "reads the role sites of its own build, which a dump may not hold",
};
// A verb that reads the merged program alone builds no graph: it takes these flags and refuses the rest.
const WORLD_VERBS: ReadonlySet<GraphVerb> = new Set<GraphVerb>(["graph-dom"]);
const WORLD_FLAGS: ReadonlySet<string> = new Set(["root", "out", "profile", "from"]);
// The flags a run may repeat; every other flag takes one value.
const REPEATED_FLAGS: ReadonlySet<string> = new Set(["why", "trace", "ablate"]);
const PROFILE_FLAG = "profile";
const EXPLAIN_LOST_FLAG = "explain-lost";
const FLAG_PREFIX = "--";
// What only a build can do: a run whose graph comes from a dump refuses them.
const BUILD_FLAGS = ["why", "files", "ablate", "dump"] as const;
const PROFILE_DIR_SUFFIX = ".profile";
// The profiles the compiler writes while it builds the graph: a run from a dump builds none.
const COMPILER_PROFILES: ReadonlySet<ProfileKind> = new Set<ProfileKind>(["cpu", "heap"]);

// A flag's value when it is given bare: `--profile` profiles wall time, `--explain-lost` takes none.
const BARE_VALUES: ReadonlyMap<string, string> = new Map([
  [PROFILE_FLAG, PROFILES[0]],
  [EXPLAIN_LOST_FLAG, ""],
]);

// One flag's name and value, refused when the verb takes no such flag, it repeats a single flag, or its value is wrong.
function graphFlag(verb: GraphVerb, arg: string, flags: ReadonlyMap<string, readonly string[]>): { readonly name: string; readonly given: string } {
  const [, name = "", value] = GRAPH_FLAG.exec(arg) ?? [];
  const known = name !== "" && (verb === "graph-verify" || !VERIFY_FLAGS.has(name) || (verb === "graph-census" && name === SAMPLE_FLAG));
  const given = value ?? BARE_VALUES.get(name);
  if (!known || given === undefined || (flags.has(name) && !REPEATED_FLAGS.has(name)) || (name === EXPLAIN_LOST_FLAG && value !== undefined)) {
    throw new UsageError(`${arg}: unknown or repeated argument\n${USAGE}`);
  }
  return { name, given };
}

function graphFlags(verb: GraphVerb, argv: readonly string[]): { readonly flags: ReadonlyMap<string, readonly string[]>; readonly names: readonly string[] } {
  const flags = new Map<string, string[]>();
  const names: string[] = [];
  for (const arg of argv) {
    if (!arg.startsWith(FLAG_PREFIX) && QUERY_OF[verb] !== undefined) {
      names.push(arg);
      continue;
    }
    const { name, given } = graphFlag(verb, arg, flags);
    flags.set(name, [...(flags.get(name) ?? []), given]);
  }
  if (QUERY_OF[verb] !== undefined && names.length === 0) {
    throw new UsageError(`${verb} needs a name to ask about\n${USAGE}`);
  }
  return { flags, names };
}

const single = (flags: ReadonlyMap<string, readonly string[]>, name: string): string | null => flags.get(name)?.[0] ?? null;

function parsed<T>(flag: string, values: readonly string[], read: (value: string) => T | null): readonly T[] {
  return values.map((value) => {
    const found = read(value);
    if (found === null) {
      throw new UsageError(`--${flag}=${value}: not a ${flag} this verb reads\n${USAGE}`);
    }
    return found;
  });
}

function graphOptions(flags: ReadonlyMap<string, readonly string[]>, profileDir: string): GraphOptions {
  const from = single(flags, "from");
  const traces = parsed("trace", flags.get("trace") ?? [], traceOf);
  const built = [...BUILD_FLAGS.filter((name) => flags.has(name)), ...traces.filter(({ kind }) => kind !== "verify-chain").map(() => "trace")];
  if (from !== null && built.length > 0) {
    throw new UsageError(`--from reads a built graph; --${built.join(", --")} act on a build\n${USAGE}`);
  }
  const kinds = profileKinds(single(flags, PROFILE_FLAG));
  const compiler = kinds?.find((kind) => COMPILER_PROFILES.has(kind));
  if (from !== null && compiler !== undefined) {
    throw new UsageError(`--from reads a built graph; --profile=${compiler} profiles the compiler's build\n${USAGE}`);
  }
  return {
    profile: kinds === null ? null : { kinds, dir: profileDir },
    why: parsed("why", flags.get("why") ?? [], whyTarget),
    files: walkScope(single(flags, "files")),
    traces,
    ablate: new Set(parsed("ablate", flags.get("ablate") ?? [], (value) => oneOf("ablate", value, ABLATIONS))),
    dump: single(flags, "dump"),
    from,
    explainLost: flags.has(EXPLAIN_LOST_FLAG),
  };
}

function parseGraphArgs(verb: GraphVerb, argv: readonly string[]): GraphArgs {
  const { flags, names } = graphFlags(verb, argv);
  const unbuilt = WORLD_VERBS.has(verb) ? [...flags.keys()].filter((name) => !WORLD_FLAGS.has(name)) : [];
  if (unbuilt.length > 0) {
    throw new UsageError(`${verb} reads the merged program and builds no graph; drop --${unbuilt.join(", --")}\n${USAGE}`);
  }
  const source = SOURCE_VERBS[verb];
  if (source !== undefined && flags.has("from")) {
    throw new UsageError(`${verb} ${source}; drop --from\n${USAGE}`);
  }
  const bucket = oneOf("bucket", single(flags, "bucket"), MEMBER_BUCKETS);
  if (verb === "graph-verify" && bucket === null) {
    throw new UsageError(`graph-verify needs --bucket\n${USAGE}`);
  }
  const sample = single(flags, SAMPLE_FLAG);
  if (sample !== null && !POSITIVE_COUNT.test(sample)) {
    throw new UsageError(`--sample=${sample}: expected a positive count`);
  }
  const root = resolve(single(flags, "root") ?? process.cwd());
  const out = single(flags, "out") ?? GRAPH_OUT[verb];
  const at = resolve(checkoutOf(root), out);
  return {
    verb,
    root,
    out,
    bucket,
    sample: sample === null ? null : Number(sample),
    names,
    options: graphOptions(flags, `${at.slice(0, at.length - extname(at).length)}${PROFILE_DIR_SUFFIX}`),
  };
}

const ms = (value: number): string => `${String(Math.round(value))}ms`;

// What the run ran under, before its tallies: a narrowed, ablated or dumped run says so.
function logSession(session: GraphSessionReport): void {
  if (session.ablated.length > 0) {
    log(`ablated ${session.ablated.join(", ")}: these buckets are not the tree's`);
  }
  if (session.files !== null) {
    log(`walk narrowed to ${session.files.join(", ")}: these buckets are not the tree's`);
  }
  if (session.dumped !== null) {
    log(`graph dumped (built at ${session.dumped.builtAt} from ${session.dumped.head ?? "no git checkout"})`);
  }
  for (const entry of session.why) {
    log(`why ${entry.target}\t${entry.member} (${entry.declared})\t${entry.role}\t${entry.site}\tvia ${entry.via}`);
  }
  if (session.lost !== null) {
    logLost(session.lost);
  }
  if (session.profile !== null) {
    profileLines(session.profile).forEach(log);
  }
}

// How many receivers or members each group shows on stderr: a display cut only, the JSON keeps every one.
const LOST_SHOWN = 3;

function logLost(lost: LostBreakdown): void {
  log(
    `lost reads ${String(lost.total)}: ${Object.entries(lost.bySource)
      .map(([source, count]) => `${source}=${String(count)}`)
      .join(" ")}`,
  );
  for (const { alias, members, reads, homes } of lost.unions) {
    log(`  ${String(reads)}\t${alias ?? "inline"} [${members.join(", ")}]${homes.length > 0 ? `\thome ${homes.join("; ")}` : ""}`);
  }
  log(`lost reads by slot (top ${String(LOST_SHOWN)} receivers each; the JSON holds all):`);
  for (const { slot, detail, reads, sample, receivers } of lost.bySlot) {
    log(`  ${String(reads)}\t${slot}${detail === null ? "" : ` (${detail})`}\t${sample}`);
    for (const { receiver, reads: held, sample: at } of receivers.slice(0, LOST_SHOWN)) {
      log(`    ${String(held)}\t${receiver}\t${at}`);
    }
  }
  log(`reads ended at a library's own declaration ${String(lost.library.total)} (top ${String(LOST_SHOWN)} members each; the JSON holds all):`);
  for (const { library, reads, members } of lost.library.byLibrary) {
    log(`  ${String(reads)}\t${library}`);
    for (const { member, reads: held, sample } of members.slice(0, LOST_SHOWN)) {
      log(`    ${String(held)}\t.${member}\t${sample}`);
    }
  }
}

const QUERY_EDGE = { run: "", typ: " (type)" } as const;

function answerLines(answer: QueryAnswer): readonly string[] {
  if (answer.query === "why") {
    return answer.chains.flatMap(({ start, path }) => [`  from ${start}`, ...path.map(({ label, via }) => `    -> ${label}${QUERY_EDGE[via]}`)]);
  }
  if (answer.query === "impact") {
    return [...answer.files.map(({ file, product }) => `  ${product ? "product" : "outside"}\t${file}`), ...answer.roots.map((root) => `  root\t${root}`)];
  }
  return answer.nodes.map(({ label, depth, via }) => `  ${String(depth)}\t${label}${QUERY_EDGE[via]}`);
}

function logAnswer(answer: QueryAnswer): void {
  process.stdout.write(`${answer.query} ${answer.asked}: ${answer.starts.length === 0 ? "matches nothing" : answer.starts.join("; ")}\n`);
  for (const line of answerLines(answer)) {
    process.stdout.write(`${line}\n`);
  }
}

async function runGraphQuery(args: GraphArgs, query: Query): Promise<number> {
  const result = await queryGraph(args.root, { query, names: args.names }, log, args.options);
  const path = write(args.root, args.out, result);
  for (const answer of result.answers) {
    logAnswer(answer);
  }
  logSession(result.session);
  log(`${query} names=${String(args.names.length)} written to ${path}`);
  return EXIT.clean;
}

async function runGraphCss(args: GraphArgs): Promise<number> {
  const report = await cssGraph(args.root, log, args.options);
  const path = write(args.root, args.out, report);
  for (const bucket of CSS_BUCKETS) {
    for (const entry of report.buckets[bucket]) {
      process.stdout.write(`${bucket}\t${entry}\n`);
    }
  }
  logSession(report.session);
  const counts = Object.entries(report.counts).map(([name, count]) => `${name}=${String(count)}`);
  log(`${[...CSS_BUCKETS.map((bucket) => `${bucket}=${String(report.buckets[bucket].length)}`), ...counts].join(" ")} written to ${path}`);
  return EXIT.clean;
}

async function runGraphDom(args: GraphArgs): Promise<number> {
  const report = await domGraph(args.root, log, args.options);
  const path = write(args.root, args.out, report);
  for (const bucket of DOM_BUCKETS) {
    for (const entry of report.buckets[bucket]) {
      process.stdout.write(`${bucket}\t${entry}\n`);
    }
  }
  for (const { text, at, world, why } of report.unresolved) {
    process.stdout.write(`unresolved\t${world}\t${text}\t${at}\t${why}\n`);
  }
  logSession(report.session);
  const counts = Object.entries(report.counts).map(([name, count]) => `${name}=${String(count)}`);
  log(
    `${[...DOM_BUCKETS.map((bucket) => `${bucket}=${String(report.buckets[bucket].length)}`), `unresolved=${String(report.unresolved.length)}`, ...counts].join(" ")} written to ${path}`,
  );
  return EXIT.clean;
}

async function runGraphVerify(args: GraphArgs, bucket: MemberBucket): Promise<number> {
  const { verification, session } = await verifyGraph(args.root, { bucket, sample: args.sample }, log, args.options);
  const path = write(args.root, args.out, { ...verification, session });
  for (const entry of verification.entries.filter(({ verdict }) => verdict !== "confirmed")) {
    process.stdout.write(`${entry.verdict}\t${entry.label}\t${entry.reads.join(",")}${entry.chains === undefined ? "" : `\t${entry.chains.join(" | ")}`}\n`);
  }
  logSession(session);
  const tally = VERDICTS.map((verdict) => `${verdict}=${String(verification.entries.filter((entry) => entry.verdict === verdict).length)}`);
  log(`${bucket} sample=${String(verification.entries.length)} of ${String(verification.total)} ${tally.join(" ")} written to ${path}`);
  return EXIT.clean;
}

const JSON_EXTENSION = ".json";
const TEXT_EXTENSION = ".txt";

// The census writes its report twice: the JSON, and beside it the text a reader ranks the next graph batch from.
async function runGraphCensus(args: GraphArgs): Promise<number> {
  const report = await censusGraph(args.root, { sample: args.sample }, log, args.options);
  const path = write(args.root, args.out, report);
  const text = `${path.endsWith(JSON_EXTENSION) ? path.slice(0, -JSON_EXTENSION.length) : path}${TEXT_EXTENSION}`;
  writeFileSync(text, censusText(report));
  for (const shape of report.gaps.slice(0, TOP_SHAPES)) {
    process.stdout.write(`${shapeLine(shape)}\n`);
  }
  logSession(report.session);
  const { members, sites } = report;
  log(
    `members=${String(members.asked)}/${String(members.of)} unread=${String(members.unread)} unresolved=${String(members.unresolved)} ${SITE_CLASSES.map((name) => `${name}=${String(sites[name])}`).join(" ")} gap-shapes=${String(report.gaps.length)} false-finding-shapes=${String(report.falseFindings.length)} unknown-slots=${String(report.unknownSlots)} written to ${path} and ${text}`,
  );
  logLimits(report.limits);
  return EXIT.clean;
}

const MEMBER_BUCKET_SET: ReadonlySet<Bucket> = new Set(MEMBER_BUCKETS);
const isMemberBucket = (bucket: Bucket): bucket is MemberBucket => MEMBER_BUCKET_SET.has(bucket);

async function runGraphScan(args: GraphArgs): Promise<number> {
  const graph = await scanGraph(args.root, log, args.options, { deliberate: DELIBERATE, judged: JUDGED_FIELDS });
  const path = write(args.root, args.out, { ...graph, deliberateRun: deliberateRun(args.root, graph.members.deliberate) });
  const { members } = graph;
  // A member bucket lists only the rows no ruling names; the deliberate and judged rows follow it apart.
  const shown = (bucket: Bucket): readonly { readonly label: string; readonly note: string | null }[] => {
    if (!isMemberBucket(bucket)) {
      return graph.analysis[bucket];
    }
    const rows = bucket === "member-validated" ? members.validated : members.unwired.filter((row) => row.bucket === bucket);
    return rows.map(({ key, verdict, stored, note }) => ({ label: `${key}\t${verdict}${stored.length === 0 ? "" : `\tstored ${stored.join(",")}`}`, note }));
  };
  for (const bucket of BUCKETS) {
    for (const finding of shown(bucket)) {
      process.stdout.write(`${bucket}\t${finding.label}${finding.note === null ? "" : `\t${finding.note}`}\n`);
    }
  }
  for (const row of members.deliberate) {
    process.stdout.write(`deliberate\t${row.bucket}\t${row.key}\t${row.reason}\n`);
  }
  for (const row of members.judged) {
    process.stdout.write(`judged\t${row.bucket}\t${row.key}\t${String(row.item)}\n`);
  }
  const { staleJudged } = members;
  writeStaleJudged(staleJudged);
  for (const row of members.acknowledged) {
    process.stdout.write(`acknowledged\t${row.bucket}\t${row.key}\n`);
  }
  for (const row of members.observed) {
    process.stdout.write(`observed\t${row.bucket}\t${row.key}\t${row.sent.join("; ")}\n`);
  }
  for (const row of members.received) {
    process.stdout.write(`received\t${row.receiver}\t${row.key}\t${row.cite}\n`);
  }
  for (const refusal of graph.rowRefusals) {
    process.stdout.write(`row-refused\t${refusal}\n`);
  }
  logSession(graph.session);
  log(literalLine(members.literalStage));
  const staleDeliberateRows = writeStaleDeliberate(args.root, args.options.files);
  const ruled = `deliberate=${String(members.deliberate.length)} judged=${String(members.judged.length)} stale-judged=${String(staleJudged.length)} stale-deliberate=${String(staleDeliberateRows)}`;
  const apart = `acknowledged=${String(members.acknowledged.length)} observed=${String(members.observed.length)} received=${String(members.received.length)}`;
  log(
    `files=${String(graph.files)} ${BUCKETS.map((bucket) => `${bucket}=${String(shown(bucket).length)}`).join(" ")} ${ruled} ${apart} lost-reads=${String(graph.lostReads.length)} row-refused=${String(graph.rowRefusals.length)} written to ${path}`,
  );
  return ruledExit(args.root, staleJudged, staleDeliberateRows);
}

async function runGraphCodes(args: GraphArgs): Promise<number> {
  const report = await codesGraph(args.root, { root: args.root, deliberate: DELIBERATE }, log, args.options);
  const path = write(args.root, args.out, { ...report, deliberateRun: deliberateRun(args.root, report.deliberate) });
  for (const finding of report.unwired) {
    process.stdout.write(`${finding.kind}\t${finding.file}:${finding.line}\t${finding.home}.${finding.member}\n`);
  }
  writeStaleJudged(report.staleJudged);
  const stale = writeStaleDeliberate(args.root, args.options.files);
  logSession(report.session);
  log(`scanned=${report.scanned} ${bucketCounts(report)} stale-deliberate=${String(stale)} written to ${path}`);
  logLimits(report.limits);
  return ruledExit(args.root, report.staleJudged, stale);
}

// A world's differences, one row each; the libraries only the merged program loads are one row per package, and the
// report keeps a row per file.
function writeDifferences({ config, differences, libraries }: WorldsCheck["worlds"][number]): void {
  for (const { name, files } of libraries) {
    process.stdout.write(`difference\t${config}\tlibrary-only-in-merged\t${name}\t${String(files)} files\n`);
  }
  for (const { kind, at, subject, world, merged, ...rest } of differences.filter((difference) => difference.kind !== "library-only-in-merged")) {
    const cause = "cause" in rest ? `\t${rest.cause}${rest.mergedOnly.length === 0 ? "" : ` ${rest.mergedOnly.join(",")}`}` : "";
    process.stdout.write(`difference\t${config}\t${kind}\t${at}\t${subject}\tworld: ${world}\tmerged: ${merged}${cause}\n`);
  }
}

async function runGraphWorldsCheck(args: GraphArgs): Promise<number> {
  const check = await checkWorldsWatched(args.root, log);
  const path = write(args.root, args.out, check);
  for (const world of check.worlds) {
    writeDifferences(world);
  }
  for (const error of check.explained) {
    process.stdout.write(
      `explained\t${error.at}\tTS${String(error.code)}\t${error.explanation}\t${error.by}\tworld: ${error.inWorld}\tmerged: ${error.inMerged}\n`,
    );
  }
  for (const error of check.unexplained) {
    process.stdout.write(`unexplained\t${error.at}\tTS${String(error.code)}\t${error.worlds.join(",")}\t${error.text}\n`);
  }
  for (const error of check.worldOnly) {
    process.stdout.write(`world-only\t${error.at}\tTS${String(error.code)}\t${error.worlds.join(",")}\t${error.text}\n`);
  }
  log(
    `merged-errors=${String(check.mergedErrors)} matched=${String(check.matched.length)} explained=${String(check.explained.length)} unexplained=${String(check.unexplained.length)} world-only=${String(check.worldOnly.length)} written to ${path}`,
  );
  return check.unexplained.length === 0 ? EXIT.clean : EXIT.violations;
}

async function runGraph(args: GraphArgs): Promise<number> {
  const query = QUERY_OF[args.verb];
  if (query !== undefined) {
    return await runGraphQuery(args, query);
  }
  if (args.verb === "graph-css") {
    return await runGraphCss(args);
  }
  if (args.verb === "codes") {
    return await runGraphCodes(args);
  }
  if (args.verb === "graph-worlds-check") {
    return await runGraphWorldsCheck(args);
  }
  if (args.verb === "graph-dom") {
    return await runGraphDom(args);
  }
  if (args.verb === "graph-census") {
    return await runGraphCensus(args);
  }
  return args.verb === "graph-verify" && args.bucket !== null ? await runGraphVerify(args, args.bucket) : await runGraphScan(args);
}

const TRIAL_OUT = "reports/unwired/graph-trial.json";
const TRIAL_USAGE = `usage: ${TRIAL_SYNOPSIS}`;
// Beside the out file: each trial as its group lands, which a rerun of the same commit skips.
const TRIAL_LEDGER_SUFFIX = ".trials.jsonl";
const TRIAL_FLAG = /^--(root|out|bucket|verdict|limit|profile)=(.+)$/u;

interface TrialArgs {
  readonly root: string;
  readonly out: string;
  readonly buckets: readonly TrialBucket[];
  /** Only the member findings the judge sorted to one of these; every finding when empty. */
  readonly verdicts: readonly SortVerdict[];
  /** An even sample of this many findings, the user's choice for a quick run; every finding when absent. */
  readonly limit: number | null;
  /** The profiles asked for beside the wall timing every trial keeps; the compiler ones are written beside the report. */
  readonly profile: readonly ProfileKind[];
}

function trialLimit(limit: string | null): number | null {
  if (limit !== null && !POSITIVE_COUNT.test(limit)) {
    throw new UsageError(`--limit=${limit}: expected a positive count\n${TRIAL_USAGE}`);
  }
  return limit === null ? null : Number(limit);
}

// Only a member row is sorted, so a verdict filter on another bucket would silently trial nothing.
function refuseUnsortedBuckets(verdicts: readonly SortVerdict[], buckets: readonly TrialBucket[]): void {
  const unsorted = verdicts.length === 0 ? undefined : buckets.find((bucket) => !MEMBER_BUCKET_SET.has(bucket));
  if (unsorted !== undefined) {
    throw new UsageError(`--verdict applies to member buckets (${MEMBER_BUCKETS.join(", ")}); ${unsorted} carries no verdict\n${TRIAL_USAGE}`);
  }
}

// One argument: --bucket and --verdict repeat and are checked against their tuples; every other flag keeps its last value.
function takeTrialFlag(arg: string, into: { readonly buckets: TrialBucket[]; readonly verdicts: SortVerdict[]; readonly flags: Map<string, string> }): void {
  const [, name = "", value = ""] = TRIAL_FLAG.exec(arg) ?? [];
  if (name === "") {
    throw new UsageError(`${arg}: unknown argument\n${TRIAL_USAGE}`);
  }
  const bucket = name === "bucket" ? oneOf(name, value, TRIAL_BUCKETS) : null;
  const verdict = name === "verdict" ? oneOf(name, value, SORT_VERDICTS) : null;
  if (bucket !== null) {
    into.buckets.push(bucket);
  } else if (verdict !== null) {
    into.verdicts.push(verdict);
  } else {
    into.flags.set(name, value);
  }
}

function parseTrialArgs(argv: readonly string[]): TrialArgs {
  const buckets: TrialBucket[] = [];
  const verdicts: SortVerdict[] = [];
  const flags = new Map<string, string>();
  for (const arg of argv) {
    takeTrialFlag(arg, { buckets, verdicts, flags });
  }
  if (buckets.length === 0) {
    throw new UsageError(`${TRIAL_VERB} needs --bucket\n${TRIAL_USAGE}`);
  }
  refuseUnsortedBuckets(verdicts, buckets);
  return {
    root: resolve(flags.get("root") ?? process.cwd()),
    out: flags.get("out") ?? TRIAL_OUT,
    buckets,
    verdicts,
    limit: trialLimit(flags.get("limit") ?? null),
    profile: profileKinds(flags.get(PROFILE_FLAG) ?? null) ?? [],
  };
}

async function runGraphTrial(args: TrialArgs): Promise<number> {
  // A wall profile turns on the compiler's request timing, which the trial's phase table reads, so every trial keeps it.
  const kinds = [...new Set<ProfileKind>([PROFILES[0], ...args.profile])];
  const timed: GraphOptions = { ...FRESH_BUILD, profile: { kinds, dir: `${args.out}${PROFILE_DIR_SUFFIX}` } };
  const ledger = new FileLedger(args.root, resolve(checkoutOf(args.root), `${args.out}${TRIAL_LEDGER_SUFFIX}`));
  // The last trial-group line the run logged names the step a failure came on; the log lines after it (a disposal that failed too) do not.
  const seen: string[] = [];
  const tracked = (line: string): void => {
    if (line.startsWith(TRIAL_GROUP)) {
      seen.push(line);
    }
    log(line);
  };
  let report: Awaited<ReturnType<typeof trialGraph>>;
  try {
    report = await trialGraph(args.root, { buckets: args.buckets, verdicts: args.verdicts, limit: args.limit, ledger }, tracked, timed);
  } catch (error) {
    // The trials that landed are kept with the failure, and a rerun of this commit skips them. They never met the literal
    // and blind passes, so the file names them `unsettled`: no count of a failed run's verdicts can pass for a result.
    const note = `the trial failed at ${new Date().toISOString()}; last progress: ${seen.at(-1) ?? "none"}`;
    log(note);
    ledger.fail(`${describeThrown(error, "message")} (${note})`);
    const { trials, failure } = ledger.kept;
    const partial = write(args.root, args.out, { unsettled: trials, failure });
    log(
      `${TRIAL_NO_VERDICT}: the trial failed after ${String(trials.length)} kept trials; their compile verdicts never met the literal and blind passes; they and the failure are in ${partial}`,
    );
    throw error;
  }
  const path = write(args.root, args.out, report);
  for (const trial of report.trials) {
    const errors = trial.errors.map(
      ({ at, code, kind, product, cause }) => `${at} TS${String(code)} ${kind}${cause === null ? "" : ` of ${cause}`}${product ? "" : " outside-product"}`,
    );
    const literal = trial.literal.map(({ at, kind, scope }) => `${at} ${kind} ${scope}`);
    const blind = trial.blind.map(({ at, shape }) => `${at} ${shape}`);
    process.stdout.write(
      `${trial.verdict}\t${trial.bucket}\t${trial.label}\t${trial.note ?? [...trial.references, ...errors, ...literal, ...blind].join(",")}\n`,
    );
  }
  for (const row of report.control.filter(({ side }) => side !== "agree")) {
    process.stdout.write(`control-${row.side}\t${row.at}\t${row.name}\t${row.code === null ? "" : `TS${String(row.code)}`}\t${row.graph}\n`);
  }
  for (const bucket of new Set(args.buckets)) {
    const mine = report.trials.filter((trial) => trial.bucket === bucket);
    log(
      `${bucket} trials=${String(mine.length)} ${TRIAL_VERDICTS.map((verdict) => `${verdict}=${String(mine.filter((trial) => trial.verdict === verdict).length)}`).join(" ")}`,
    );
    log(
      `${bucket} blind=${String(mine.filter((trial) => trial.verdict === "blind").length)}: a delete cannot test a read on another type's declaration of a member's name (${BLIND_SHAPES.join(", ")}), so the refuted counts above undercount the graph's false deletes by up to this many`,
    );
    const unused = mine.filter(({ tsUnused }) => tsUnused);
    const compiles = mine.reduce((sum, trial) => sum + trial.compiles, 0);
    log(
      `${bucket} tsc-unused=${String(unused.length)} ${TRIAL_VERDICTS.map((verdict) => `${verdict}=${String(unused.filter((trial) => trial.verdict === verdict).length)}`).join(" ")} compiles=${String(compiles)}`,
    );
  }
  log(
    `trial phases ${TRIAL_PHASES.map((phase) => {
      const { ms: took, requests, serverMs } = report.phases[phase];
      return `${phase}=${ms(took)}/${String(requests)}req/server ${ms(serverMs)}`;
    }).join(" ")}`,
  );
  if (report.session.profile !== null) {
    compilerProfileLines(report.session.profile).forEach(log);
  }
  const sides = CONTROL_SIDES.map((side) => `${side}=${String(report.control.filter((row) => row.side === side).length)}`);
  log(
    report.literalFiles === null
      ? "literal search: no git index, so confirmed is the compile's word alone and no blind read is looked for"
      : `literal search scanned=${String(report.literalFiles)} tracked files`,
  );
  log(`control ${sides.join(" ")} written to ${path}`);
  return EXIT.clean;
}

const graphVerb = (verb: string | undefined): GraphVerb | undefined => GRAPH_VERBS.find((candidate) => candidate === verb);

// The verbs that read their own flags or run asynchronously: `hits` takes names, `coverage` runs the test suites with
// its own flags, and the graph verbs load the analysed tree's knip config and design system.
function asyncVerb(argv: readonly string[]): number | Promise<number> | undefined {
  if (argv[0] === HITS_VERB) {
    return runHits(argv.slice(1), log);
  }
  if (argv[0] === COVERAGE_VERB) {
    return runCoverage(argv.slice(1), log);
  }
  if (argv[0] === TRIAL_VERB) {
    return runGraphTrial(parseTrialArgs(argv.slice(1)));
  }
  const graph = graphVerb(argv[0]);
  return graph === undefined ? undefined : runGraph(parseGraphArgs(graph, argv.slice(1)));
}

export function runUnwired(argv: readonly string[]): number | Promise<number> {
  const later = asyncVerb(argv);
  if (later !== undefined) {
    return later;
  }
  const args = parseArgs(argv);
  if (args.verb === "removed-keys") {
    return runRemovedKeys(args);
  }
  if (args.verb === STALE_VERB) {
    return runDeliberateStale(args);
  }
  if (args.verb === "ports") {
    return runPorts(args);
  }
  return runScan(args, args.verb);
}

// The ports census and its targets run on the TypeScript 6 compiler (D357), so only this verb loads them.
async function runPorts(args: Args): Promise<number> {
  const [{ portCensus }, { CLUSTER_GROUPS, INFORMATIONAL_KINDS, LEGS }] = await Promise.all([import("./port-census.ts"), import("./port-targets.ts")]);
  const leg = oneOf("leg", args.leg, LEGS);
  const cluster = oneOf("cluster", args.cluster, CLUSTER_GROUPS);
  const census = portCensus(args.root, log);
  const targets = census.targets.filter((target) => (leg === null || target.leg === leg) && (cluster === null || target.clusterGroup === cluster));
  const groups = (cluster === null ? CLUSTER_GROUPS : [cluster]).map((group) => summarizeGroup(group, targets));
  const path = write(args.root, args.out ?? DEFAULT_PORTS_OUT, {
    worlds: census.worlds,
    groups,
    clusters: summarizeClusters(targets),
    targets,
    limits: PORT_LIMITS,
  });
  const counts = new Map<string, number>();
  for (const target of targets) {
    const key = `${target.clusterGroup} ${target.kind}`;
    counts.set(key, (counts.get(key) ?? 0) + target.members.length);
  }
  for (const [key, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    log(`${key}: ${count}`);
  }
  const open = targets.filter((target) => !INFORMATIONAL_KINDS.has(target.kind)).length;
  log(`targets=${open} informational=${targets.length - open} written to ${path}`);
  logLimits(PORT_LIMITS);
  return EXIT.clean;
}

async function runScan(args: Args, verb: ScanVerb): Promise<number> {
  const chosen = SCANS[verb];
  const { report, counts } = await chosen.execute({ root: args.root, deliberate: DELIBERATE, judged: JUDGED[verb], log });
  const path = write(args.root, args.out ?? chosen.out, { ...report, deliberateRun: deliberateRun(args.root, report.deliberate) });
  for (const finding of report.unwired) {
    process.stdout.write(`${finding.kind}\t${finding.file}:${finding.line}\t${finding.home}.${finding.member}\n`);
  }
  writeStaleJudged(report.staleJudged);
  const stale = writeStaleDeliberate(args.root);
  log(`scanned=${report.scanned} ${bucketCounts(report)} stale-deliberate=${String(stale)}${counts} written to ${path}`);
  if (report.limits !== undefined) {
    logLimits(report.limits);
  }
  return ruledExit(args.root, report.staleJudged, stale);
}
