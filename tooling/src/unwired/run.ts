// The `pnpm unwired` verbs. `all --lenses=<list>` builds the reference graph over the one merged program once
// (./scans/all.ts), or reads it from an `all --dump` with `--from`, and runs each asked lens over that build, each
// writing one report under reports/unwired/, or `--out-dir`, with its judged rows apart; a lens has no verb of its own.
// `all` takes the build's flags, and `--files` only beside the lenses whose rows it scopes (`FILES_LENSES`).
// `graph-verify` checks a member bucket against find-references, `graph-query` asks one query of the graph for each
// name, and `graph-census`, `graph-trial` and `graph-sites --coupled` read the graph too; each takes `--from` to answer
// from an `all --dump` and build none. A verb that reads no build says why in its usage line. A dump
// whose build kept fewer role sites than the verb reads is refused (./engine/dump.ts). `graph-worlds-check` proves the
// merged program against each world's own (./questions/worlds-check.ts) and exits 1 while a merged-program error is
// unexplained. `ports` writes the restated-port targets the derive codemod reads; `removed-keys` resolves
// every receiver site of a removed contract key over the graph session's merged program and exits 1 while one still
// sends it; `coverage` runs the test suites with V8 coverage and writes what no run executed
// (./coverage/coverage.ts); `hits` prints every literal hit of a name across the tracked tree, classified by where it sits
// (./engine/literal-hits.ts); `graph-trial` deletes each finding of the named buckets in a throwaway snapshot
// (./questions/trial.ts); `graph-census` counts the compiler's references to every product member by the context each
// sits in and the role the graph gave it (./questions/census.ts); `graph-sites` writes the site plan of
// each named symbol or `--type` a codemod reads (./questions/site-plan.ts), over the merged program alone unless `--coupled`.
//
// - Every scan splits its rows by the review ledger (./ledger/ledger.ts) of the tree it reads. A whole-tree run (no `--files`,
//   `--from` or `--ablate`) over a tree that holds a ledger records its rows there, and every run at a commit writes its
//   report under the state directory by commit, outside the repository, so `diff` compares two commits' runs and
//   `review` prints what is left to judge.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import process from "node:process";
import { z } from "zod";
import { EXIT } from "../floor/cli/exit-contract.ts";
import { describeThrown, UsageError } from "../floor/cli/run-tool.ts";
import { execGit, runGit } from "../floor/git/git.ts";
import { processEnvValue } from "../floor/process/process-env.ts";
import { COVERAGE_USAGE, runCoverage } from "./coverage/coverage.ts";
import type { Bucket, Finding as GraphFinding, MemberBucket } from "./engine/analyse.ts";
import { BUCKETS, MEMBER_BUCKETS } from "./engine/analyse.ts";
import type { Verdict as SortVerdict } from "./engine/field-sort.ts";
import { VERDICTS as SORT_VERDICTS } from "./engine/field-sort.ts";
import type { WalkScope } from "./engine/files-scope.ts";
import { inScope, walkScope } from "./engine/files-scope.ts";
import type { LiteralStage } from "./engine/literal-hits.ts";
import { HITS_USAGE, runHits } from "./engine/literal-hits.ts";
import type { LostBreakdown } from "./engine/lost.ts";
import type { GraphOptions, ProfileKind } from "./engine/options.ts";
import { ABLATIONS, ASK_ORDERS, FRESH_BUILD, heartbeatMs, PROFILES, profileKinds, traceOf, whyTarget } from "./engine/options.ts";
import { compilerProfileLines, profileLines } from "./engine/profile.ts";
import type { GraphSessionReport, WithSession } from "./engine/session.ts";
import type { ConsumerReport, CoverRun, StaleCover } from "./ledger/covers.ts";
import { excusedNothing, staleCovers } from "./ledger/covers.ts";
import type { DeliberateMark, Ledger, LedgerSplit, RecordedRow, Rejudge, RowScan, Seen } from "./ledger/ledger.ts";
import {
  coverOf,
  holdsLedger,
  identityOf,
  isCoverEntry,
  judgedCount,
  LEDGER_FILE,
  LEDGER_SCANS,
  lostJudgements,
  readLedger,
  recordRun,
  seenAt,
  splitRows,
  writeLedger,
} from "./ledger/ledger.ts";
import { JUDGE_USAGE, JUDGE_VERB, REVIEW_USAGE, REVIEW_VERB, runJudge, runReview } from "./ledger/verbs.ts";
import { loadedPortCensus } from "./ports/load.ts";
import type { ClusterGroup, PortTarget, TargetKind } from "./ports/targets.ts";
import { censusGraph, censusText, SITE_CLASSES, shapeLine, TOP_SHAPES } from "./questions/census.ts";
import type { DryRunEdit } from "./questions/edit-trial.ts";
import { readAppliedTree, readDryRun } from "./questions/edit-trial.ts";
import type { Origin } from "./questions/provenance.ts";
import { DEFAULT_CONTEXT, DEFAULT_SWEEP_FILES } from "./questions/provenance.ts";
import type { Query, QueryAnswer } from "./questions/query.ts";
import { QUERIES, queryGraph } from "./questions/query.ts";
import type { ReconcileAsk } from "./questions/reconcile.ts";
import { readCodemodKeys, readExplained } from "./questions/reconcile.ts";
import { removedKeysGraph } from "./questions/removed-keys.ts";
import type { SitesReport, TextOnly } from "./questions/site-plan.ts";
import { coupledSitesGraph, sitesGraph } from "./questions/site-plan.ts";
import type { TrialBucket } from "./questions/trial.ts";
import { BLIND_SHAPES, CONTROL_SIDES, TRIAL_BUCKETS, TRIAL_GROUP, TRIAL_NO_VERDICT, TRIAL_PHASES, TRIAL_VERDICTS, trialGraph } from "./questions/trial.ts";
import { FileLedger } from "./questions/trial-ledger.ts";
import { VERDICTS, verifyGraph } from "./questions/verify.ts";
import type { WorldsCheck } from "./questions/worlds-check.ts";
import { checkWorldsWatched } from "./questions/worlds-check.ts";
import type { AllReport, LensName, LensReports } from "./scans/all.ts";
import { allGraph, DEFAULT_LENSES, LENSES, readsGraph } from "./scans/all.ts";
import { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, writeBrandFlow } from "./scans/brand-flow/run.ts";
import type { CodesReport } from "./scans/codes/codes.ts";
import type { CssBucket, CssReport } from "./scans/css/css.ts";
import { CSS_BUCKETS } from "./scans/css/css.ts";
import { DOM_BUCKETS } from "./scans/dom/dom.ts";
import { outsideTable } from "./scans/procedures/procedures.ts";
import type { ScopeCensus } from "./scans/shapes/back-edges.ts";
import { BACK_EDGE_BLOCKERS, EDGE_SLOPES } from "./scans/shapes/back-edges.ts";
import type { EdgeVerdict } from "./scans/shapes/compose-edges.ts";
import { EDGE_VERDICTS } from "./scans/shapes/compose-edges.ts";
import type { BlockedBy } from "./scans/shapes/functions.ts";
import { BLOCKERS, blockerOf } from "./scans/shapes/functions.ts";
import type { PortBlocker } from "./scans/shapes/ports.ts";
import { PORT_BLOCKERS, portBlockerOf } from "./scans/shapes/ports.ts";

/** The lenses `all` writes through the scan runner; `scan` is the member scan. */
const SCAN_LENSES = ["scan", "fields", "params", "unions", "shapes", "procedures", "columns"] as const;
type ScanLens = (typeof SCAN_LENSES)[number];
const STALE_VERB = "deliberate-stale";
const DIFF_VERB = "diff";
const VERBS = ["ports", "removed-keys", STALE_VERB] as const;
type Verb = (typeof VERBS)[number];

const COVERAGE_VERB = "coverage";
const POSITIVE_COUNT = /^[1-9]\d*$/u;
/** The verb that deletes each finding in a throwaway snapshot. */
const TRIAL_VERB = "graph-trial";
const TRIAL_SYNOPSIS = `pnpm unwired ${TRIAL_VERB} --bucket=<${TRIAL_BUCKETS.join("|")}> [--bucket=<name>]... [--verdict=<${SORT_VERDICTS.join("|")}>]... [--limit=<n>] [--control] [--profile=<${PROFILES.join("|")}>[,...]] [--from=<file>] [--root=<dir>] [--out=<file>]`;
const HITS_VERB = "hits";
/** The verb that plans every site of a symbol or a type for a codemod. */
const SITES_VERB = "graph-sites";
/** The verb that asks one query of the graph (./questions/query.ts) for each name: the queries share their input and
 *  their answer's shape. */
const QUERY_VERB = "graph-query";
/** The reference-graph verbs beside `all`: a member bucket's find-references check, the queries, the merged program
 *  checked against each world, the census and the site plan. */
const GRAPH_VERBS = ["graph-verify", QUERY_VERB, "graph-worlds-check", "graph-census", SITES_VERB] as const;
type GraphVerb = (typeof GRAPH_VERBS)[number];
const GRAPH_OUT: Readonly<Record<GraphVerb, string>> = {
  "graph-verify": "reports/unwired/graph-verify.json",
  [QUERY_VERB]: "reports/unwired/graph-query.json",
  "graph-worlds-check": "reports/unwired/graph-worlds-check.json",
  "graph-census": "reports/unwired/graph-census.json",
  [SITES_VERB]: "reports/unwired/graph-sites.json",
};
// Each graph lens's report path; its run is kept under the lens's name, as every lens's is.
const LENS_RUNS = {
  graph: { out: "reports/unwired/graph.json" },
  codes: { out: "reports/unwired/codes.json" },
  css: { out: "reports/unwired/css.json" },
  dom: { out: "reports/unwired/dom.json" },
} as const satisfies Readonly<Partial<Record<LensName, { readonly out: string }>>>;
// What a session that builds its graph takes; one that may read a dump takes `--from` too.
const ASK_ORDER_FLAG = "ask-order";
const ASK_ORDER_USAGE = `--${ASK_ORDER_FLAG}=<${ASK_ORDERS.join("|")}>`;
const GRAPH_BUILD_USAGE = `[--explain-lost] [--profile[=<${PROFILES.join("|")}>[,...]]] [--heartbeat=<seconds>] [--why=<member|Owner.member|file:line>]... [--trace=<axis:prop|tv|param-key[:prefix]|verify-chain|flow-walk>]... [--ablate=<${ABLATIONS.join("|")}>]... [${ASK_ORDER_USAGE}] [--dump=<file>]`;
const GRAPH_SESSION_USAGE = `${GRAPH_BUILD_USAGE} [--from=<file>]`;
// The prefixes a usage verb reports its rows under, from a whole-tree build.
const FILES_USAGE = "[--files=<prefix>[,<prefix>]...]";
const DIFF_USAGE = `pnpm unwired ${DIFF_VERB} <commit-a> <commit-b> [verb] [--root=<dir>]`;
/** The verb that builds once and runs every asked usage lens over that build, each lens writing its own report. */
const ALL_VERB = "all";
const ALL_FLAG = /^--(root|lenses|out-dir)=(.+)$/u;
const ALL_SYNOPSIS = `pnpm unwired ${ALL_VERB} [--lenses=<${LENSES.join("|")}>[,...]] [--root=<dir>] [--out-dir=<dir>] ${GRAPH_SESSION_USAGE} ${FILES_USAGE}`;
const ALL_USAGE = `usage: ${ALL_SYNOPSIS}`;
// Every verb's usage. A verb that neither runs under `all` nor reads its build or an `all --dump` says why.
const USAGE = `usage: ${[
  ALL_SYNOPSIS,
  `${REVIEW_USAGE} (the ledger alone; no build)`,
  `${JUDGE_USAGE} (the ledger alone; no build)`,
  `${DIFF_USAGE} (stored runs alone; no build)`,
  "pnpm unwired ports [--root=<dir>] [--out=<file>] [--leg=<B|C|D|E|F>] [--cluster=<group>] (the port census runs on the TypeScript 6 compiler, D357, which no graph build serves)",
  "pnpm unwired removed-keys [--root=<dir>] [--base=<rev>] [--head=<rev>] (resolves receiver sites in the merged program alone; it reads no graph)",
  "pnpm unwired deliberate-stale [--root=<dir>] [--reports=<file>,...] (the ledger and the stored reports alone; no build)",
  `pnpm unwired ${QUERY_VERB} <${QUERIES.join("|")}> <name|Owner.member|file:line|file>... [--root=<dir>] [--out=<file>] ${GRAPH_SESSION_USAGE}`,
  "pnpm unwired graph-worlds-check [--root=<dir>] [--out=<file>] (opens each world's own program on purpose, to compare it with the merged one; no build or dump holds those programs)",
  `pnpm unwired graph-census [--sample=<n>] [--root=<dir>] [--out=<file>] ${GRAPH_SESSION_USAGE}`,
  `pnpm unwired ${SITES_VERB} [<path>#<declaration path>]... [--type=<path>#<declaration path>]... [--files=<prefix>[,<prefix>]...] [--in-scope=<name>[,<name>]...] [--check=<file of keys, one per line>] [--trial=<codemod dry run jsonl, or a checkout the codemod ran on> [--trial-target=<the dry run's -t>]] [--coupled [--from=<file>]] [--reconcile=<codemod keyed dry run jsonl> [--explained=<file of key and reason lines>]] [--provenance [--context=<lines>] [--sweep-files=<count>] [--no-ignore-sweeps]] [--root=<dir>] [--out=<file>] [--profile[=<${PROFILES.join("|")}>[,...]]] (asks find-references in the merged program alone and reads no graph; --coupled reads the graph)`,
  `pnpm unwired graph-verify --bucket=<${MEMBER_BUCKETS.join("|")}> [--sample=<n>] [--root=<dir>] [--out=<file>] ${GRAPH_SESSION_USAGE} ${FILES_USAGE}`,
  TRIAL_SYNOPSIS,
  `${COVERAGE_USAGE} (runs the test suites under V8 coverage; no build)`,
  `${HITS_USAGE} (a git grep, with the merged program naming each code hit's role; it reads no graph)`,
].join(" | ")}`;
const DEFAULT_PORTS_OUT = "reports/unwired/port-targets.json";
const DEFAULT_BASE = "main";
const DEFAULT_HEAD = "HEAD";

/** What the ports census cannot see, written into its report and printed with every run. */
const PORT_LIMITS: readonly string[] = [
  "A value is followed only through a member, a forwarding lambda, a spread and a destructured member; a port member fed through a let hop is invisible, as the orb/derived-port-member rule's limit test holds.",
  "Two shapes are one concept only through a flow, a type reference, an alias or a heritage clause; a look-alike with no flow is a review target until the review ledger judges it distinct.",
  "A whole restated type with no port member is the shapes scan's row, not a ports target.",
  "A port reached only through a string-addressed registry, a JSON or scenario file, or from outside the tree is not a flow.",
];

/** What every scan reads: the one build's lens reports. */
interface ScanOptions {
  readonly shared: SharedRun;
}

/** Under `all`: the one session's lens reports, the ledger rows each lens's run defers to the one ledger write, and the
 *  directory `--out-dir` writes every report into instead of its own home. */
interface SharedRun {
  readonly all: WithSession<AllReport>;
  /** The tree the one build read. */
  readonly start: RunStart;
  /** Whether the tree moved while the one build read it: every lens's report comes from that build. */
  readonly moved: boolean;
  /** The one ledger read every lens splits its rows by. */
  readonly ledger: Ledger;
  /** The stale covers under each walk scope, found once and printed by each lens that reports them. */
  readonly stale: Map<string, readonly StaleCover[]>;
  readonly stamps: FamilyRows[];
  readonly outDir: string | null;
  /** Whether the one build reports the whole tree's rows: a filtered, ablated or dumped run does not. */
  readonly whole: boolean;
}

// A lens report's path under `all`: its own home, or the same file name in `--out-dir`.
const placedOut = (shared: SharedRun, out: string): string => (shared.outDir === null ? out : join(shared.outDir, basename(out)));

// The lens's report from the shared run, with the session it ran under.
function sharedReport<L extends LensName>(shared: SharedRun, name: L): WithSession<LensReports[L]> {
  const report: LensReports[L] | undefined = shared.all.reports[name];
  if (report === undefined) {
    throw new Error(`the shared run holds no ${name} report`);
  }
  return { ...report, session: shared.all.session };
}

// A lens's kept run under `all`: the shared start, its ledger rows handed to the one ledger write.
const keptUnder = (shared: SharedRun): Pick<KeptRun, "start" | "stamps" | "moved" | "whole"> => ({
  start: shared.start,
  stamps: shared.stamps,
  moved: shared.moved,
  whole: shared.whole,
});

interface Finding {
  readonly key: string;
  readonly kind: string;
  readonly file: string;
  readonly line: number;
  readonly home: string;
  readonly member: string;
}

interface Report extends LedgerSplit<Finding> {
  readonly scanned: number;
  /** What the scan cannot see, printed after its summary. */
  readonly limits?: readonly string[];
}

/** The rows of one ledger family a run reports: the family, whether the verb reports all of its rows (only then does a
 *  row it misses go gone), and the rows. */
interface FamilyRows {
  readonly scan: RowScan;
  readonly complete: boolean;
  readonly rows: readonly RecordedRow[];
}

/** The rows a ledger split leaves as review work or under their own entry: a row a rule excuses is the rule's, and the
 *  ledger holds no entry for it. */
// Every row a split placed, as the ledger records it; a row a cover excuses is still a row the run reports.
const reviewRows = (split: ReviewSplit): readonly RecordedRow[] => [
  ...[...split.unwired, ...split.judged].map(({ key, kind }) => ({ key, kind })),
  ...split.deliberate.map(({ key, kind, rule }): RecordedRow => (rule ? { key, kind, covered: true } : { key, kind })),
];

type ReviewSplit = Pick<LedgerSplit<{ readonly key: string; readonly kind: string }>, "unwired" | "judged" | "deliberate">;

// The members family's rows under their graph bucket, the one vocabulary the graph, scan and fields verbs share, so an
// entry's kind keeps one meaning whichever verb ran last.
function bucketed(split: Pick<LedgerSplit<{ readonly key: string; readonly bucket: MemberBucket }>, "unwired" | "judged" | "deliberate">): ReviewSplit {
  const asBucket = <Row extends { readonly key: string; readonly bucket: MemberBucket }>(row: Row): Row & { readonly kind: string } => ({
    ...row,
    kind: row.bucket,
  });
  return { unwired: split.unwired.map(asBucket), judged: split.judged.map(asBucket), deliberate: split.deliberate.map(asBucket) };
}

/** A scan lens's report path, its ledger family, and its run with what its summary line adds to the bucket counts. */
interface Scan {
  readonly out: string;
  readonly family: RowScan;
  /** False for a lens that reports only part of its family's rows. */
  readonly complete: boolean;
  readonly execute: (options: ScanOptions) => Promise<ScanRun>;
}

/** One scan's report, its summary-line additions, its ledger rows, and the files it writes beside the report by path. */
interface ScanRun {
  readonly report: Report;
  readonly counts: string;
  readonly rows: readonly RecordedRow[];
  readonly sidecars: Readonly<Record<string, unknown>>;
}

function scan<Found extends Report>(
  { out, family, complete = true }: { readonly out: string; readonly family: RowScan; readonly complete?: boolean },
  run: (options: ScanOptions) => Found | Promise<Found>,
  more: {
    readonly counts?: (report: Found) => string;
    readonly rows?: (report: Found) => readonly RecordedRow[];
    readonly sidecars?: (report: Found) => Readonly<Record<string, unknown>>;
    /** The report's rows as the ledger records them, when they are not the report's own. */
    readonly recorded?: (report: Found) => ReviewSplit;
  } = {},
): Scan {
  return {
    out,
    family,
    complete,
    execute: async (options): Promise<ScanRun> => {
      const report = await run(options);
      return {
        report,
        counts: more.counts?.(report) ?? "",
        rows: [...reviewRows(more.recorded?.(report) ?? report), ...(more.rows?.(report) ?? [])],
        sidecars: more.sidecars?.(report) ?? {},
      };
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

// Every list a report writes, by its name, so a new bucket reaches the summary line without a hand-kept count.
const NOT_A_BUCKET: ReadonlySet<string> = new Set(["limits"]);
const bucketCounts = (report: object): string =>
  Object.entries(report)
    .flatMap(([name, value]: [string, unknown]) => (Array.isArray(value) && !NOT_A_BUCKET.has(name) ? [`${name}=${String(value.length)}`] : []))
    .join(" ");

// The function census's leaving rows per blocker: every kind named so a zero shows, a placement rule per package, and
// the readers that must move first counted as one kind.
const blockerCounts = (functions: readonly { readonly blockedBy: BlockedBy | null }[]): string => {
  const keys = functions.flatMap(({ blockedBy }) => {
    if (blockedBy === null) {
      return [];
    }
    const kind = blockerOf(blockedBy);
    return [kind === "placement-rule" ? blockedBy : kind];
  });
  const named = [...new Set([...BLOCKERS.filter((kind) => kind !== "placement-rule"), ...keys])].toSorted();
  return named.map((key) => `${key}=${String(keys.filter((each) => each === key).length)}`).join(" ");
};

// The compose-edge census's count per verdict, every verdict named so a zero shows.
const composeVerdicts = (edges: readonly { readonly verdict: EdgeVerdict }[]): string =>
  EDGE_VERDICTS.map((verdict) => `${verdict}=${String(edges.filter((edge) => edge.verdict === verdict).length)}`).join(" ");

// The ports census's rows: the planned count, then each blocker, every kind named so a zero shows.
const portCounts = (ports: readonly { readonly blockedBy: PortBlocker | null }[]): string =>
  [
    `planned=${String(ports.filter(({ blockedBy }) => blockedBy === null).length)}`,
    ...PORT_BLOCKERS.map((kind) => `${kind}=${String(ports.filter(({ blockedBy }) => blockedBy !== null && portBlockerOf(blockedBy) === kind).length)}`),
  ].join(" ");

// Each back-edge scope's sets, edges per slope, planned rows and rows per blocker, every kind named so a zero shows.
const backEdgeCounts = (scopes: readonly ScopeCensus[]): string =>
  scopes
    .map(({ scope, items, sets, greedySets, edges, rows }) =>
      [
        `${scope} (${items.join(",")}): sets=${String(sets.length)} greedy=${String(greedySets)}`,
        ...EDGE_SLOPES.map((slope) => `${slope}=${String(edges.filter((edge) => edge.slope === slope).length)}`),
        `planned=${String(rows.filter(({ to }) => to !== null).length)}`,
        ...BACK_EDGE_BLOCKERS.map((kind) => `${kind}=${String(rows.filter(({ blockedBy }) => blockedBy === kind).length)}`),
      ].join(" "),
    )
    .join("\n  ");
const backEdgePlanOut = (items: readonly string[]): string => `reports/unwired/back-edge-moves-${items.join("-")}.json`;

// The keyed plans the function and ports censuses write beside the shapes report, which `move-declarations` reads as
// its `plan`.
const FUNCTION_PLAN_OUT = "reports/unwired/contracts-function-moves.json";
const PORT_PLAN_OUT = "reports/unwired/contracts-port-moves.json";

// The kind an outside-caller row is recorded under: its deliberate entry holds it whatever the tree calls.
const OUTSIDE_KIND = "outside-caller";

const SCANS: Readonly<Record<ScanLens, Scan>> = {
  // the member scan reports only callable members, so a member row it misses is not gone
  scan: scan({ out: "reports/unwired/unwired.json", family: "members", complete: false }, ({ shared }) => sharedReport(shared, "scan"), {
    recorded: (report) => bucketed(report),
  }),
  fields: scan({ out: "reports/unwired/fields.json", family: "members" }, ({ shared }) => sharedReport(shared, "fields"), {
    recorded: (report) => bucketed(report),
    counts: (report) =>
      ` stored=${String(report.unwired.filter(({ stored }) => stored.length > 0).length)} sent=${Object.entries(report.sentBy)
        .map(([destination, count]) => `${destination}:${String(count)}`)
        .join(",")}\n${literalLine(report.literalStage)}`,
  }),
  params: scan({ out: "reports/unwired/params.json", family: "params" }, ({ shared }) => sharedReport(shared, "params")),
  unions: scan({ out: "reports/unwired/unions.json", family: "unions" }, ({ shared }) => sharedReport(shared, "unions")),
  shapes: scan({ out: "reports/unwired/shapes.json", family: "shapes" }, ({ shared }) => sharedReport(shared, "shapes"), {
    counts: (report) =>
      `\nfunctions: ${report.functionsScope}, blocked ${blockerCounts(report.functions)}\ncompose edges: ${report.composeScope}, ${composeVerdicts(report.composeEdges)}\nports: ${portCounts(report.ports)}\nback edges:\n  ${backEdgeCounts(report.backEdges)}`,
    sidecars: (report) => ({
      [FUNCTION_PLAN_OUT]: report.functionPlan,
      [PORT_PLAN_OUT]: report.portPlan,
      ...Object.fromEntries(report.backEdges.map(({ items, plan }) => [backEdgePlanOut(items), plan])),
    }),
  }),
  procedures: scan({ out: "reports/unwired/procedures.json", family: "procedures" }, ({ shared }) => sharedReport(shared, "procedures"), {
    counts: outsideTable,
    rows: (report) => report.outside.map(({ row }) => ({ key: row.key, kind: OUTSIDE_KIND })),
  }),
  columns: scan({ out: "reports/unwired/columns.json", family: "columns" }, ({ shared }) => sharedReport(shared, "columns")),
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
  const verb = VERBS.find((candidate) => candidate === first);
  if (verb === undefined) {
    throw new UsageError(`${first ?? "no verb"}: unknown argument\n${USAGE}`);
  }
  const flags = new Map<string, string>();
  for (const arg of argv.slice(1)) {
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

// The scans that apply the ledger's covers, by the report each writes unless `--out` moves it.
const DELIBERATE_CONSUMERS: readonly string[] = [LENS_RUNS.graph.out, LENS_RUNS.codes.out, ...SCAN_LENSES.map((lens) => SCANS[lens].out)];

// The commit a root's checkout is at, or empty outside a repository, as a planted tree is.
function headOf(root: string): string {
  const result = runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return result.status === 0 ? result.stdout.trim() : "";
}

/** What a consuming scan records beside its report for the excused-nothing check (ledger/covers.ts excusedNothing): the
 *  covers its rows applied. */
function deliberateRun(root: string, rows: readonly DeliberateMark[]): CoverRun {
  return { root, head: headOf(root), applied: [...new Set(rows.flatMap(({ entry, rule }) => (rule ? [entry] : [])))].toSorted() };
}

// The path a cover names: its directory or its file.
const coverPath = (key: string): string => {
  const cover = coverOf(key);
  return "directory" in cover ? cover.directory : cover.file;
};

// Each cover under `scope` whose file, home or member the tree no longer declares, one line each. A filtered run names
// only the covers under its prefixes.
function writeStaleDeliberate(root: string, ledger: Ledger, scope: WalkScope = null, shared?: SharedRun): number {
  const find = (): readonly StaleCover[] =>
    staleCovers(
      root,
      ledger.filter(isCoverEntry).filter((entry) => inScope(scope, coverPath(entry.key))),
    );
  const stale = shared === undefined ? find() : shared.stale.getOrInsertComputed(JSON.stringify(scope), find);
  for (const { stale: kind, entry } of stale) {
    process.stdout.write(`stale-deliberate\t${kind}\t${entry}\n`);
  }
  return stale.length;
}

// Each verdict to judge again, its row still reporting after its item closed, one line each.
function writeRejudge(rows: readonly Rejudge[]): void {
  for (const { key, item } of rows) {
    process.stdout.write(`rejudge\t${key}\t${String(item)}\n`);
  }
}

// A scan fails while the ledger holds a stale cover, in a tree that holds a ledger. A verdict to judge again is review
// work the run names, never a failure: its row keeps the verdict until a person judges it again.
const ruledExit = (root: string, deliberate: number): number => (deliberate > 0 && holdsLedger(root) ? EXIT.violations : EXIT.clean);

const deliberateRunSchema = z
  .object({
    deliberateRun: z
      .object({ root: z.string(), head: z.string(), applied: z.array(z.string()) })
      .strip()
      .optional(),
  })
  .strip();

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
  const ledger = readLedger(args.root);
  const structural = writeStaleDeliberate(args.root, ledger);
  const reports = (args.reports ?? DELIBERATE_CONSUMERS).map((path) => consumerReport(args.root, path));
  const { stale, unjudged, skipped } = excusedNothing(ledger.filter(isCoverEntry), reports, { root: args.root, head: headOf(args.root) });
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

function writeAt(path: string, body: unknown): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(body, null, 1)}\n`);
  return path;
}

const write = (root: string, out: string, body: unknown): string => writeAt(resolve(checkoutOf(root), out), body);

// --- The ledger and the stored runs --------------------------------------------------------------------------------

const STATE_HOME = "XDG_STATE_HOME";
const STATE_DIR = join("orbweaver", "unwired");
const JSON_FILE = ".json";
// A scoped run is not the tree's: it is kept beside the whole-tree run of its commit, never in its place.
const SCOPED_SUFFIX = ".scoped";

/** Where each commit's runs are kept, outside every repository: `$XDG_STATE_HOME/orbweaver/unwired`, by default under
 *  `~/.local/state`. */
const stateDir = (): string => join(processEnvValue(STATE_HOME) ?? join(homedir(), ".local", "state"), STATE_DIR);

/** What a stored run holds beside its report: the commit, whether the run covered the whole tree, and each ledger
 *  family's rows, which `diff` compares. */
const storedRunSchema = z
  .object({
    run: z
      .object({
        commit: z.string(),
        date: z.string(),
        whole: z.boolean(),
        checkout: z.string().optional(),
        dirty: z.string().nullable().optional(),
        moved: z.boolean().optional(),
      })
      .strip(),
    ledgerRows: z.array(
      z
        .object({
          scan: z.enum(LEDGER_SCANS),
          complete: z.boolean(),
          rows: z.array(z.object({ key: z.string(), kind: z.string(), covered: z.literal(true).optional() }).strip()),
        })
        .strip(),
    ),
  })
  .strip();

// The tree a run read, taken before it builds: its commit, its checkout, and the hash of its uncommitted changes. A run
// files and stamps by this, never by the tree at its end.
interface RunStart {
  readonly seen: Seen | null;
  readonly checkout: string;
  readonly dirty: string | null;
}

function runStart(root: string): RunStart {
  const seen = seenAt(root);
  const checkout = checkoutOf(root);
  return { seen, checkout, dirty: seen === null ? null : dirtyHash(root, checkout) };
}

// Whether the tree moved while the run read it: a commit landed, or the uncommitted changes differ from the start's.
function movedSince(root: string, start: RunStart): boolean {
  const now = runStart(root);
  return now.seen?.commit !== start.seen?.commit || now.dirty !== start.dirty;
}

// After a run at a commit: keep its report under the commit it started at, and on a whole-tree run over a clean tree
// that holds a ledger, record its rows there. A run outside any commit keeps nothing: no commit names it.
interface KeptRun {
  readonly root: string;
  readonly verb: string;
  readonly body: object;
  readonly families: readonly FamilyRows[];
  readonly whole: boolean;
  readonly start: RunStart;
  /** The `--files` prefixes a filtered view kept its rows under; its build walked the whole tree. */
  readonly filteredTo?: WalkScope;
  /** Under `all`, where each verb's ledger rows wait for the one ledger write. */
  readonly stamps?: FamilyRows[];
  /** Under `all`, whether the tree moved while the one build read it. */
  readonly moved?: boolean;
}

function keepRun({ root, verb, body, families, whole, start, filteredTo = null, stamps, moved: movedInBuild }: KeptRun): void {
  const { seen, checkout, dirty } = start;
  if (seen === null) {
    return;
  }
  // checked again as the run is stored: a lens reads the board and the tree after the build, so a move then is the
  // run's too, and a run marked clean is one `storedRuns` trusts as its commit's own
  const moved = movedInBuild === true || movedSince(root, start);
  if (moved) {
    log(`the tree changed while the run read it: kept as no commit's own run, and the ledger is not stamped`);
  }
  const kept = writeAt(join(stateDir(), storeKey(seen.commit, dirty), `${verb}${whole ? "" : SCOPED_SUFFIX}${JSON_FILE}`), {
    ...body,
    run: { ...seen, whole, filteredTo, checkout, dirty, moved },
    ledgerRows: families,
  });
  log(`run kept at ${kept}`);
  if (stamps === undefined) {
    stampLedger(root, families, { whole, start });
  } else {
    stamps.push(...families);
  }
}

// The directory a run is kept under: its commit, and on a dirty tree the hash of its changes too, so a dirty run is
// never filed as the commit's own.
const storeKey = (commit: string, dirty: string | null): string => (dirty === null ? commit : `${commit}${DIRTY_SEPARATOR}${dirty}`);
const DIRTY_SEPARATOR = "+";
const DIRTY_HASH_LENGTH = 16;

// A hash of the checkout's uncommitted changes, tracked and untracked, or null on a clean tree. The ledger a run itself
// writes is left out: stamping it must not make the next run dirty. An untracked symlink hashes as its target's path,
// which may dangle, and an untracked directory (a nested repository) as its name alone.
function dirtyHash(root: string, checkout: string): string | null {
  const ledger = `:(exclude)${relative(checkout, join(root, LEDGER_FILE))}`;
  const status = execGit(checkout, ["status", "--porcelain", "-z", "--untracked-files=all", "--", ".", ledger]);
  if (status === "") {
    return null;
  }
  const hash = createHash("sha256").update(execGit(checkout, ["diff", "HEAD", "--binary", "--", ".", ledger]));
  for (const file of execGit(checkout, ["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ledger])
    .split("\0")
    .filter((name) => name !== "")) {
    const path = join(checkout, file);
    const entry = lstatSync(path);
    hash.update(`\0${file}\0`);
    if (entry.isSymbolicLink()) {
      hash.update(readlinkSync(path));
    } else if (entry.isFile()) {
      hash.update(readFileSync(path));
    }
  }
  return hash.digest("hex").slice(0, DIRTY_HASH_LENGTH);
}

// A whole-tree run on a tree that held a ledger, was clean when the run started and did not change while it ran records
// each family's rows there, in one write. A filtered, dumped, ablated, dirty or moved run leaves the ledger byte for byte.
function stampLedger(root: string, families: readonly FamilyRows[], { whole, start }: { readonly whole: boolean; readonly start: RunStart }): void {
  const { seen } = start;
  if (seen === null || !(whole && holdsLedger(root)) || start.dirty !== null || movedSince(root, start)) {
    return;
  }
  const before = readLedger(root);
  let entries = before;
  const carried: (readonly [string, string])[] = [];
  for (const family of families) {
    const recorded = recordRun(entries, { ...family, seen });
    entries = recorded.entries;
    carried.push(...recorded.carried.map(([from]) => [family.scan, from] as const));
    for (const [from, to] of recorded.moved) {
      process.stdout.write(`moved\t${family.scan}\t${from}\t${to}\n`);
    }
    for (const key of recorded.dropped) {
      process.stdout.write(`dropped\t${family.scan}\t${key}\n`);
    }
    for (const key of recorded.ambiguous) {
      process.stdout.write(`ambiguous\t${family.scan}\t${key}\n`);
    }
    for (const [from, to] of recorded.carried) {
      process.stdout.write(`carried\t${family.scan}\t${from}\t${to}\n`);
    }
    for (const key of recorded.keptUnmapped) {
      process.stdout.write(`kept-unmapped\t${family.scan}\t${key}\n`);
    }
    log(
      `ledger ${family.scan}: rows=${String(family.rows.length)} added=${String(recorded.added.length)} gone=${String(recorded.gone.length)} back=${String(recorded.back.length)} moved=${String(recorded.moved.length)} dropped=${String(recorded.dropped.length)} ambiguous=${String(recorded.ambiguous.length)} carried=${String(recorded.carried.length)} kept-unmapped=${String(recorded.keptUnmapped.length)}`,
    );
  }
  refuseLostJudgements(before, entries, carried);
  writeLedger(root, entries);
  log(`ledger written to ${join(root, LEDGER_FILE)}`);
}

// Count the judged verdicts before and after, and refuse the write, naming each one, when a judged verdict would go with
// no reason the run lists for it.
function refuseLostJudgements(before: Ledger, after: Ledger, carried: readonly (readonly [string, string])[]): void {
  log(`ledger judged before=${String(judgedCount(before))} after=${String(judgedCount(after))}`);
  const lost = lostJudgements(before, after, carried);
  for (const key of lost) {
    process.stdout.write(`lost\t${key.replace(" ", "\t")}\n`);
  }
  if (lost.length > 0) {
    throw new Error(`the ledger is not written: ${String(lost.length)} judged verdicts would go with no carry, keep or gone run to list for them`);
  }
}

// The graph buckets the ledger does not hold: a ruled keep is already judged, and the walked ambient files list no row.
const UNREVIEWED_BUCKETS: ReadonlySet<Bucket> = new Set<Bucket>(["kept-by-ruling", "ambient-files-walked"]);

/** A graph finding as a ledger row: its row key, and its bucket as the reason it reports. */
type GraphRow = Omit<GraphFinding, "key"> & { readonly key: string; readonly kind: Bucket };

// The commit a revision names in `root`.
function commitOf(root: string, revision: string): string {
  const result = runGit(root, ["rev-parse", "--verify", "--quiet", `${revision}^{commit}`]);
  if (result.status !== 0) {
    throw new UsageError(`${revision}: no commit of that name in ${root}`);
  }
  return result.stdout.trim();
}

// Each stored whole-tree run of one commit, by verb: only a run that recorded a clean checkout of that commit.
// @throws UsageError When a run kept under the commit is dirty or records no checkout: it is not the commit's run.
function storedRuns(commit: string): ReadonlyMap<string, z.infer<typeof storedRunSchema>> {
  const dir = join(stateDir(), commit);
  if (!existsSync(dir)) {
    return new Map();
  }
  const runs = readdirSync(dir)
    .filter((name) => name.endsWith(JSON_FILE) && !name.endsWith(`${SCOPED_SUFFIX}${JSON_FILE}`))
    .map((name) => [name, storedRunSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8")))] as const);
  const unclean = runs.filter(([, { run }]) => run.checkout === undefined || run.dirty !== null || run.moved !== false);
  if (unclean.length > 0) {
    throw new UsageError(
      `${unclean.map(([name]) => join(dir, name)).join(", ")}: not a clean run of ${commit} (a dirty tree, a tree that changed during the run, or no checkout recorded); rerun it on a clean checkout`,
    );
  }
  return new Map(runs.map(([name, run]) => [basename(name, JSON_FILE), run] as const));
}

// The rows of one stored run, each as `family key`; a row a cover excuses is no finding, so the diff leaves it out.
const familyKeys = (run: z.infer<typeof storedRunSchema>): ReadonlyMap<string, { readonly scan: string; readonly key: string }> =>
  new Map(
    run.ledgerRows.flatMap(({ scan: family, rows }) =>
      rows.flatMap(({ key, covered }) => (covered === true ? [] : [[`${family} ${key}`, { scan: family, key }] as const])),
    ),
  );

function runDiff(argv: readonly string[]): number {
  const { flags, positional } = splitFlags(argv, DIFF_USAGE);
  const [from, to, verb, ...extra] = positional;
  if (from === undefined || to === undefined || extra.length > 0) {
    throw new UsageError(`usage: ${DIFF_USAGE}`);
  }
  const root = resolve(flags.get("root") ?? process.cwd());
  const [a, b] = [commitOf(root, from), commitOf(root, to)];
  const before = storedRuns(a);
  const after = storedRuns(b);
  const verbs = [...before.keys()].filter((name) => after.has(name) && (verb === undefined || name === verb)).toSorted();
  if (verbs.length === 0) {
    log(`no ${verb ?? ""} run is stored for both ${a} and ${b} under ${stateDir()}`);
    return EXIT.toolError;
  }
  for (const name of verbs) {
    const old = familyKeys(before.get(name) ?? { run: { commit: a, date: "", whole: true }, ledgerRows: [] });
    const now = familyKeys(after.get(name) ?? { run: { commit: b, date: "", whole: true }, ledgerRows: [] });
    const cleared = [...old].filter(([id]) => !now.has(id)).map(([, row]) => row);
    const added = [...now].filter(([id]) => !old.has(id)).map(([, row]) => row);
    const identity = ({ scan: family, key }: { readonly scan: string; readonly key: string }): string => `${family} ${identityOf(key)}`;
    const addedBy = Map.groupBy(added, identity);
    const clearedBy = Map.groupBy(cleared, identity);
    const moved = [...clearedBy].flatMap(([id, [gone, ...more]]) => {
      const [arrived, ...others] = addedBy.get(id) ?? [];
      return gone !== undefined && arrived !== undefined && more.length === 0 && others.length === 0 ? [[gone, arrived] as const] : [];
    });
    const movedKeys = new Set(moved.flatMap(([gone, arrived]) => [`${gone.scan} ${gone.key}`, `${arrived.scan} ${arrived.key}`]));
    const left = (rows: readonly { readonly scan: string; readonly key: string }[]): readonly { readonly scan: string; readonly key: string }[] =>
      rows.filter((row) => !movedKeys.has(`${row.scan} ${row.key}`));
    for (const row of left(added)) {
      process.stdout.write(`added\t${name}\t${row.scan}\t${row.key}\n`);
    }
    for (const row of left(cleared)) {
      process.stdout.write(`cleared\t${name}\t${row.scan}\t${row.key}\n`);
    }
    for (const [gone, arrived] of moved) {
      process.stdout.write(`moved\t${name}\t${gone.scan}\t${gone.key}\t${arrived.key}\n`);
    }
    log(
      `${name} ${a.slice(0, SHORT_SHA)}..${b.slice(0, SHORT_SHA)}: added=${String(left(added).length)} cleared=${String(left(cleared).length)} moved=${String(moved.length)}`,
    );
  }
  return EXIT.clean;
}

const SHORT_SHA = 12;

// A verb's `--root=` flag and its positional arguments; every other flag is refused.
function splitFlags(argv: readonly string[], usage: string): { readonly flags: ReadonlyMap<string, string>; readonly positional: readonly string[] } {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (const arg of argv) {
    const match = /^--(root)=(.+)$/u.exec(arg);
    if (match !== null) {
      flags.set(match[1] ?? "", match[2] ?? "");
    } else if (arg.startsWith(FLAG_PREFIX)) {
      throw new UsageError(`${arg}: unknown argument\nusage: ${usage}`);
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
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
  /** The query `graph-query` asks; null for every other verb. */
  readonly query: Query | null;
  /** The names the query asks about, or the symbols the site plan asks. */
  readonly names: readonly string[];
  /** The types the site plan asks. */
  readonly types: readonly string[];
  /** The names the site plan resolves at each site. */
  readonly inScope: readonly string[];
  /** The file of keys a codemod touched, checked against the site plan. */
  readonly check: string | null;
  /** A codemod dry run's jsonl to trial, and the directory that run targeted. */
  readonly trial: string | null;
  readonly trialTarget: string | null;
  /** Whether the site plan builds the graph and lists each target's coupled declarations. */
  readonly coupled: boolean;
  /** A codemod's keyed dry run to reconcile, and the lane's reasons for one-sided keys. */
  readonly reconcile: string | null;
  readonly explained: string | null;
  /** `--provenance`: the context width and how blame treats sweeps; null blames nothing. */
  readonly provenance: { readonly context: number; readonly ignoreSweeps: boolean; readonly wide: number } | null;
  readonly options: GraphOptions;
}

const GRAPH_FLAG =
  /^--(root|out|bucket|sample|profile|heartbeat|why|files|trace|ablate|ask-order|dump|from|explain-lost|type|in-scope|check|trial|trial-target|coupled|reconcile|explained|provenance|context|no-ignore-sweeps|sweep-files)(?:=(.+))?$/u;
const VERIFY_FLAGS: ReadonlySet<string> = new Set(["bucket", "sample"]);
// The verify flag the census reads too: an even sample of the members it asks.
const SAMPLE_FLAG = "sample";
// The site plan's own flag: a type whose every site it plans.
const TYPE_FLAG = "type";
// The site plan's names to resolve at each site, and the file of keys a codemod touched.
const IN_SCOPE_FLAG = "in-scope";
const CHECK_FLAG = "check";
// The site plan's edit trial: a codemod dry run's jsonl or a checkout it ran on, and the `-t` directory a dry run was given.
const EDIT_TRIAL_FLAG = "trial";
const EDIT_TRIAL_TARGET_FLAG = "trial-target";
// The site plan's coupled closure: it builds the whole graph first.
const COUPLED_FLAG = "coupled";
// The site plan's reconcile: a codemod's keyed dry run, and the lane's file of reasons for one-sided keys.
const RECONCILE_FLAG = "reconcile";
const EXPLAINED_FLAG = "explained";
// The site plan's provenance: blame each hit, with a context window, walking past sweeps unless told not to.
const PROVENANCE_FLAG = "provenance";
const CONTEXT_FLAG = "context";
const NO_IGNORE_SWEEPS_FLAG = "no-ignore-sweeps";
const SWEEP_FILES_FLAG = "sweep-files";
const SITES_FLAGS: ReadonlySet<string> = new Set([
  TYPE_FLAG,
  IN_SCOPE_FLAG,
  CHECK_FLAG,
  EDIT_TRIAL_FLAG,
  EDIT_TRIAL_TARGET_FLAG,
  COUPLED_FLAG,
  RECONCILE_FLAG,
  EXPLAINED_FLAG,
  PROVENANCE_FLAG,
  CONTEXT_FLAG,
  NO_IGNORE_SWEEPS_FLAG,
  SWEEP_FILES_FLAG,
]);
const FILES_FLAG = "files";
const HEARTBEAT_FLAG = "heartbeat";
// A verb that reads the merged program alone builds no graph: it takes its own flags and refuses the rest. The site
// plan reads a dump only for its coupled closure, which reads the graph.
const WORLD_FLAGS: Readonly<Partial<Record<GraphVerb, ReadonlySet<string>>>> = {
  [SITES_VERB]: new Set(["root", "out", "profile", HEARTBEAT_FLAG, FILES_FLAG, "from", ...SITES_FLAGS]),
};
// The verbs `--files` scopes: graph-sites plans and checks sites only in those files, and graph-verify reports only the
// rows whose site falls in them from its whole-tree build. A census and a query answer from the whole build with no per-site rows.
const FILES_VERBS: ReadonlySet<GraphVerb> = new Set<GraphVerb>(["graph-verify", SITES_VERB]);
// The flags a run may repeat; every other flag takes one value.
const REPEATED_FLAGS: ReadonlySet<string> = new Set(["why", "trace", "ablate", TYPE_FLAG]);
const PROFILE_FLAG = "profile";
const EXPLAIN_LOST_FLAG = "explain-lost";
const FLAG_PREFIX = "--";
// What only a build can do: a run whose graph comes from a dump refuses them.
const BUILD_FLAGS = ["why", "ablate", "dump"] as const;
const PROFILE_DIR_SUFFIX = ".profile";
// The profiles the compiler writes while it builds the graph: a run from a dump builds none.
const COMPILER_PROFILES: ReadonlySet<ProfileKind> = new Set<ProfileKind>(["cpu", "heap"]);

// A flag's value when it is given bare: `--profile` profiles wall time, `--explain-lost` and `--coupled` take none.
const BARE_VALUES: ReadonlyMap<string, string> = new Map([
  [PROFILE_FLAG, PROFILES[0]],
  [EXPLAIN_LOST_FLAG, ""],
  [COUPLED_FLAG, ""],
  [PROVENANCE_FLAG, ""],
  [NO_IGNORE_SWEEPS_FLAG, ""],
]);
const VALUELESS_FLAGS: ReadonlySet<string> = new Set([EXPLAIN_LOST_FLAG, COUPLED_FLAG, PROVENANCE_FLAG, NO_IGNORE_SWEEPS_FLAG]);

// Whether `verb` takes the flag `name`.
const takesFlag = (verb: GraphVerb, name: string): boolean =>
  (name !== FILES_FLAG || FILES_VERBS.has(verb) || WORLD_FLAGS[verb] !== undefined) &&
  (!SITES_FLAGS.has(name) || verb === SITES_VERB) &&
  (verb === "graph-verify" || !VERIFY_FLAGS.has(name) || (verb === "graph-census" && name === SAMPLE_FLAG));

// One flag's name and value, refused when the verb takes no such flag, it repeats a single flag, or its value is wrong.
function graphFlag(
  arg: string,
  flags: ReadonlyMap<string, readonly string[]>,
  { takes, usage }: { readonly takes: (name: string) => boolean; readonly usage: string },
): { readonly name: string; readonly given: string } {
  const [, name = "", value] = GRAPH_FLAG.exec(arg) ?? [];
  const given = value ?? BARE_VALUES.get(name);
  if (
    name === "" ||
    !takes(name) ||
    given === undefined ||
    (flags.has(name) && !REPEATED_FLAGS.has(name)) ||
    (VALUELESS_FLAGS.has(name) && value !== undefined)
  ) {
    throw new UsageError(`${arg}: unknown or repeated argument\n${usage}`);
  }
  return { name, given };
}

function graphFlags(verb: GraphVerb, argv: readonly string[]): { readonly flags: ReadonlyMap<string, readonly string[]>; readonly names: readonly string[] } {
  const flags = new Map<string, string[]>();
  const names: string[] = [];
  for (const arg of argv) {
    if (!arg.startsWith(FLAG_PREFIX) && (verb === QUERY_VERB || verb === SITES_VERB)) {
      names.push(arg);
      continue;
    }
    const { name, given } = graphFlag(arg, flags, { takes: (flag) => takesFlag(verb, flag), usage: USAGE });
    flags.set(name, [...(flags.get(name) ?? []), given]);
  }
  if (verb === QUERY_VERB && names.length < 2) {
    throw new UsageError(`${verb} needs a query (${QUERIES.join(", ")}) and a name to ask about\n${USAGE}`);
  }
  if (verb === SITES_VERB && names.length === 0 && !flags.has(TYPE_FLAG)) {
    throw new UsageError(`${verb} needs a <path>#<declaration path> or a --type to plan\n${USAGE}`);
  }
  return { flags, names };
}

const single = (flags: ReadonlyMap<string, readonly string[]>, name: string): string | null => flags.get(name)?.[0] ?? null;

function parsed<T>(flag: string, values: readonly string[], read: (value: string) => T | null, usage: string): readonly T[] {
  return values.map((value) => {
    const found = read(value);
    if (found === null) {
      throw new UsageError(`--${flag}=${value}: not a ${flag} this verb reads\n${usage}`);
    }
    return found;
  });
}

function graphOptions(flags: ReadonlyMap<string, readonly string[]>, profileDir: string, usage: string): GraphOptions {
  const from = single(flags, "from");
  const traces = parsed("trace", flags.get("trace") ?? [], traceOf, usage);
  const built = [...BUILD_FLAGS.filter((name) => flags.has(name)), ...traces.filter(({ kind }) => kind !== "verify-chain").map(() => "trace")];
  if (from !== null && built.length > 0) {
    throw new UsageError(`--from reads a built graph; --${built.join(", --")} act on a build\n${usage}`);
  }
  const kinds = profileKinds(single(flags, PROFILE_FLAG));
  const files = walkScope(single(flags, FILES_FLAG));
  refuseCompilerProfile(from, kinds ?? [], usage);
  return {
    profile: kinds === null ? null : { kinds, dir: profileDir },
    why: parsed("why", flags.get("why") ?? [], whyTarget, usage),
    files,
    traces,
    ablate: new Set(parsed("ablate", flags.get("ablate") ?? [], (value) => oneOf("ablate", value, ABLATIONS), usage)),
    askOrder: oneOf(ASK_ORDER_FLAG, single(flags, ASK_ORDER_FLAG), ASK_ORDERS) ?? FRESH_BUILD.askOrder,
    dump: single(flags, "dump"),
    from,
    explainLost: flags.has(EXPLAIN_LOST_FLAG),
    heartbeatMs: heartbeatMs(single(flags, HEARTBEAT_FLAG)),
  };
}

// A run from a dump builds nothing, so it has no compiler build to profile.
function refuseCompilerProfile(from: string | null, kinds: readonly ProfileKind[], usage: string): void {
  const compiler = kinds.find((kind) => COMPILER_PROFILES.has(kind));
  if (from !== null && compiler !== undefined) {
    throw new UsageError(`--from reads a built graph; --profile=${compiler} profiles the compiler's build\n${usage}`);
  }
}

// `graph-query`'s query, its first name, and the names it asks about; every other verb asks no query.
function queryOf(verb: GraphVerb, names: readonly string[]): { readonly query: Query | null; readonly asked: readonly string[] } {
  if (verb !== QUERY_VERB) {
    return { query: null, asked: names };
  }
  const [named = "", ...asked] = names;
  const query = QUERIES.find((each) => each === named);
  if (query === undefined) {
    throw new UsageError(`${named}: not a query; ${verb} asks one of ${QUERIES.join(", ")}\n${USAGE}`);
  }
  return { query, asked };
}

function parseGraphArgs(verb: GraphVerb, argv: readonly string[]): GraphArgs {
  const { flags, names } = graphFlags(verb, argv);
  const worldFlags = WORLD_FLAGS[verb];
  const unbuilt = worldFlags === undefined ? [] : [...flags.keys()].filter((name) => !worldFlags.has(name));
  if (unbuilt.length > 0) {
    throw new UsageError(`${verb} reads the merged program and builds no graph; drop --${unbuilt.join(", --")}\n${USAGE}`);
  }
  if (verb === SITES_VERB && flags.has("from") && !flags.has(COUPLED_FLAG)) {
    throw new UsageError(`${verb} reads a dump only for --coupled, whose closure reads the graph; add --coupled or drop --from\n${USAGE}`);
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
  const { query, asked } = queryOf(verb, names);
  return {
    verb,
    root,
    out,
    bucket,
    sample: sample === null ? null : Number(sample),
    query,
    names: asked,
    types: flags.get(TYPE_FLAG) ?? [],
    inScope: single(flags, IN_SCOPE_FLAG)?.split(",") ?? [],
    check: single(flags, CHECK_FLAG),
    trial: single(flags, EDIT_TRIAL_FLAG),
    trialTarget: single(flags, EDIT_TRIAL_TARGET_FLAG),
    coupled: flags.has(COUPLED_FLAG),
    reconcile: single(flags, RECONCILE_FLAG),
    explained: single(flags, EXPLAINED_FLAG),
    provenance: provenanceArgs(flags),
    options: graphOptions(flags, profileDirOf(at), USAGE),
  };
}

// The directory a run's profiles go to: beside its report, named for it.
const profileDirOf = (report: string): string => `${report.slice(0, report.length - extname(report).length)}${PROFILE_DIR_SUFFIX}`;

const ms = (value: number): string => `${String(Math.round(value))}ms`;

// What the run ran under, before its tallies: a filtered, ablated or dumped run says so.
function logSession(session: GraphSessionReport): void {
  if (session.ablated.length > 0) {
    log(`ablated ${session.ablated.join(", ")}: these buckets are not the tree's`);
  }
  if (session.files !== null) {
    log(`rows filtered to ${session.files.join(", ")} from a whole-tree build: the rows shown are the whole run's, the rest are not shown`);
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

// A pass whose buckets are entry strings, split by its ledger family: each entry keyed by `rowOf`, its bucket its reason.
function splitEntries<B extends string>(
  args: LensArgs,
  family: RowScan,
  buckets: readonly B[],
  { entries, rowOf, ledger }: { readonly entries: (bucket: B) => readonly string[]; readonly rowOf: (entry: string) => string; readonly ledger: Ledger },
): LedgerSplit<{ readonly key: string; readonly kind: B; readonly entry: string }> {
  const rows = buckets.flatMap((bucket) => entries(bucket).map((entry) => ({ key: rowOf(entry), kind: bucket, entry })));
  return splitRows(rows, { ledger, scan: family, root: args.root, scope: args.options.files });
}

// The rows a split set apart under a verdict, one line each, and its stale verdicts.
function writeReviewed(split: LedgerSplit<{ readonly key: string; readonly kind: string }>): void {
  for (const row of split.deliberate) {
    process.stdout.write(`deliberate\t${row.kind}\t${row.key}\t${row.reason}\n`);
  }
  for (const row of split.judged) {
    process.stdout.write(`judged\t${row.kind}\t${row.key}\t${row.ruling}${row.item === null ? "" : `\t${String(row.item)}`}\n`);
  }
  writeRejudge(split.rejudge);
}

// A codes report's rows under `scope` alone, each judged over the whole build.
function codesView<R extends CodesReport>(report: R, scope: WalkScope): R {
  const keep = <T extends { readonly key: string }>(rows: readonly T[]): readonly T[] => rows.filter(({ key }) => inScope(scope, key));
  return scope === null
    ? report
    : { ...report, unwired: keep(report.unwired), deliberate: keep(report.deliberate), judged: keep(report.judged), rejudge: keep(report.rejudge) };
}

// A css report's entries under `scope` alone: an entry starts with the sheet that declares its property.
function cssView<R extends CssReport>(report: R, scope: WalkScope): R {
  if (scope === null) {
    return report;
  }
  const buckets: { -readonly [B in CssBucket]: readonly string[] } = { ...report.buckets };
  for (const bucket of CSS_BUCKETS) {
    buckets[bucket] = report.buckets[bucket].filter((entry) => inScope(scope, entry));
  }
  return { ...report, buckets };
}

// Whether a graph run reports the whole tree's rows: a filtered, ablated, reordered or dumped run does not.
const wholeGraph = (options: GraphOptions): boolean =>
  options.files === null && options.from === null && options.ablate.size === 0 && options.askOrder === FRESH_BUILD.askOrder;

// What a graph lens's runner reads under `all`: the tree, its report path, the verb its run is kept under, and the
// shared build's options.
interface LensArgs {
  readonly root: string;
  readonly out: string;
  readonly verb: string;
  readonly options: GraphOptions;
}

function runGraphCss(args: LensArgs, shared: SharedRun): number {
  const report = cssView(sharedReport(shared, "css"), args.options.files);
  const split = splitEntries(args, "css", CSS_BUCKETS, {
    entries: (bucket) => report.buckets[bucket],
    rowOf: (entry) => entry,
    ledger: shared.ledger,
  });
  const body = { ...report, review: split };
  const path = write(args.root, args.out, body);
  for (const { kind, entry } of split.unwired) {
    process.stdout.write(`${kind}\t${entry}\n`);
  }
  writeReviewed(split);
  const counts = Object.entries(report.counts).map(([name, count]) => `${name}=${String(count)}`);
  log(
    `${[...CSS_BUCKETS.map((bucket) => `${bucket}=${String(split.unwired.filter(({ kind }) => kind === bucket).length)}`), `deliberate=${String(split.deliberate.length)}`, `judged=${String(split.judged.length)}`, ...counts].join(" ")} written to ${path}`,
  );
  keepRun({
    root: args.root,
    verb: args.verb,
    body,
    families: [{ scan: "css", complete: true, rows: reviewRows(split) }],
    filteredTo: args.options.files,
    ...keptUnder(shared),
  });
  return ruledExit(args.root, 0);
}

function runGraphDom(args: LensArgs, shared: SharedRun): number {
  const report = sharedReport(shared, "dom");
  const split = splitEntries(args, "dom", DOM_BUCKETS, {
    entries: (bucket) => report.buckets[bucket],
    rowOf: (entry) => report.rows[entry] ?? entry,
    ledger: shared.ledger,
  });
  const body = { ...report, review: split };
  const path = write(args.root, args.out, body);
  for (const { kind, entry } of split.unwired) {
    process.stdout.write(`${kind}\t${entry}\n`);
  }
  writeReviewed(split);
  for (const { text, at, world, why } of report.unresolved) {
    process.stdout.write(`unresolved\t${world}\t${text}\t${at}\t${why}\n`);
  }
  for (const at of report.bounded) {
    process.stdout.write(`bounded\t${at}\n`);
  }
  const counts = Object.entries(report.counts).map(([name, count]) => `${name}=${String(count)}`);
  log(
    `${[...DOM_BUCKETS.map((bucket) => `${bucket}=${String(split.unwired.filter(({ kind }) => kind === bucket).length)}`), `deliberate=${String(split.deliberate.length)}`, `judged=${String(split.judged.length)}`, `unresolved=${String(report.unresolved.length)}`, ...counts].join(" ")} written to ${path}`,
  );
  if (report.bounded.length > 0) {
    log(`held walk bounded at ${String(report.bounded.length)} node(s): ${report.bounded.join(" ")}`);
  }
  keepRun({
    root: args.root,
    verb: args.verb,
    body,
    families: [{ scan: "dom", complete: true, rows: reviewRows(split) }],
    filteredTo: args.options.files,
    ...keptUnder(shared),
  });
  return ruledExit(args.root, 0);
}

async function runGraphVerify(args: GraphArgs, bucket: MemberBucket): Promise<number> {
  const { verification, session } = await verifyGraph(args.root, { bucket, sample: args.sample }, log, args.options);
  const path = write(args.root, args.out, { ...verification, session });
  for (const entry of verification.entries.filter(({ verdict }) => verdict !== "no-read-found")) {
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

// `--provenance` and the flags that shape it, each count refused unless it is a whole number.
function provenanceArgs(flags: ReadonlyMap<string, readonly string[]>): GraphArgs["provenance"] {
  const count = (name: string, fallback: number): number => {
    const given = single(flags, name);
    if (given !== null && !WHOLE_COUNT.test(given)) {
      throw new UsageError(`--${name}=${given}: expected a whole number`);
    }
    return given === null ? fallback : Number(given);
  };
  const shaped = [CONTEXT_FLAG, NO_IGNORE_SWEEPS_FLAG, SWEEP_FILES_FLAG].filter((name) => flags.has(name));
  if (!flags.has(PROVENANCE_FLAG)) {
    if (shaped.length > 0) {
      throw new UsageError(`--${shaped.join(", --")} shape --provenance; add it\n${USAGE}`);
    }
    return null;
  }
  return { context: count(CONTEXT_FLAG, DEFAULT_CONTEXT), ignoreSweeps: !flags.has(NO_IGNORE_SWEEPS_FLAG), wide: count(SWEEP_FILES_FLAG, DEFAULT_SWEEP_FILES) };
}
const WHOLE_COUNT = /^\d+$/u;

// A codemod's keyed dry run and the lane's reasons, read from the files the flags name.
function reconcileAsk(args: GraphArgs): ReconcileAsk | null {
  if (args.reconcile === null) {
    if (args.explained !== null) {
      throw new UsageError(`--explained explains a --reconcile; add it\n${USAGE}`);
    }
    return null;
  }
  return {
    keys: readCodemodKeys(readFileSync(resolve(args.root, args.reconcile), "utf8")),
    explained: args.explained === null ? new Map() : readExplained(readFileSync(resolve(args.root, args.explained), "utf8")),
  };
}

// A dry run's edits, its paths read under the run's own target directory.
// A directory is a checkout the codemod ran on for real: its whole changes, never a diff the CLI cut short.
function trialEdits(args: GraphArgs): readonly DryRunEdit[] | null {
  if (args.trial === null) {
    return null;
  }
  const trial = resolve(args.root, args.trial);
  return statSync(trial).isDirectory() ? readAppliedTree(trial) : readDryRun(readFileSync(trial, "utf8"), args.trialTarget ?? ".");
}

// One line per site, then each target's counts by kind.
async function runGraphSites(args: GraphArgs): Promise<number> {
  const check =
    args.check === null
      ? null
      : readFileSync(resolve(args.root, args.check), "utf8")
          .split("\n")
          .filter((line) => line !== "");
  const report = await (args.coupled ? coupledSitesGraph : sitesGraph)(
    args.root,
    {
      root: args.root,
      symbols: args.names,
      types: args.types,
      files: args.options.files,
      inScope: args.inScope,
      check,
      trial: trialEdits(args),
      reconcile: reconcileAsk(args),
      provenance: args.provenance,
    },
    log,
    args.options,
  );
  const path = write(args.root, args.out, report);
  writeSites(report);
  logSession(report.session);
  logSites(report);
  log(`worlds apart, not read: ${report.worldsApart.join(", ") || "none"}; written to ${path}`);
  logLimits(report.limits);
  return sitesExit(report);
}

// One stdout line per site, check verdict and trial row.
function writeSites(report: SitesReport): void {
  for (const { asked, sites } of report.targets) {
    for (const site of sites) {
      process.stdout.write(`${asked}\t${site.key}\t${site.kind}\t${site.path}:${String(site.line)}:${String(site.column)}\t${site.context}\n`);
    }
  }
  for (const { asked, coupled } of report.targets) {
    for (const { rowKey, relation, via } of coupled ?? []) {
      process.stdout.write(`coupled\t${asked}\t${relation}\t${rowKey}\tvia ${via}\n`);
    }
  }
  for (const [verdict, keys] of Object.entries(report.check ?? {})) {
    for (const key of keys) {
      process.stdout.write(`check\t${verdict}\t${key}\n`);
    }
  }
  writeTrial(report.trial);
  writeText(report.targets);
  writeReconcile(report.reconcile);
}

// One stdout line per text-only hit, with its kind and file type, and its origin under `--provenance`.
function writeText(targets: SitesReport["targets"]): void {
  for (const { asked, textOnly } of targets) {
    for (const { at, kind, fileType: type, provenance } of textOnly?.hits ?? []) {
      process.stdout.write(`text\t${asked}\t${at}\t${kind}\t${type}${originText(provenance?.origin)}\n`);
    }
  }
}

const originText = (origin: Origin | null | undefined): string => {
  if (origin === undefined) {
    return "";
  }
  if (origin === null) {
    return "\tnot committed";
  }
  const ids = [...origin.closes.map((id) => `closes ${id}`), ...origin.refs.map((id) => `refs ${id}`)];
  return `\t${origin.sha.slice(0, SHORT_SHA)} ${origin.date.slice(0, DATE_LENGTH)} ${origin.subject}${ids.length === 0 ? "" : ` (${ids.join(", ")})`}`;
};
// An ISO date's `YYYY-MM-DD`.
const DATE_LENGTH = 10;

// The reconcile's three buckets, each one-sided key with its reason or its origin.
function writeReconcile(reconcile: SitesReport["reconcile"]): void {
  if (reconcile === null) {
    return;
  }
  for (const key of reconcile.both) {
    process.stdout.write(`reconcile\tboth\t${key}\n`);
  }
  for (const { key, kind, hides, explained, origin } of reconcile.checkerOnly) {
    process.stdout.write(
      `reconcile\tchecker-only\t${key}\t${kind}\t${hides.join(",") || "no hiding shape"}\t${explained ?? "unexplained"}${originText(origin)}\n`,
    );
  }
  for (const { key, explained } of reconcile.codemodOnly) {
    process.stdout.write(`reconcile\tcodemod-only\t${key}\t${explained ?? "unexplained"}\n`);
  }
}

// One stdout line per trial error, syntax error and refused edit.
function writeTrial(trial: SitesReport["trial"]): void {
  for (const { at, code, kind, cause, site, scope, text } of trial?.errors ?? []) {
    process.stdout.write(`trial-error\t${at}\tTS${String(code)}\t${kind}\t${site ?? scope}\tcaused by ${cause}\t${text}\n`);
  }
  for (const { file, text } of trial?.syntax ?? []) {
    process.stdout.write(`trial-syntax\t${file}\t${text}\n`);
  }
  for (const { file, why } of trial?.refused ?? []) {
    process.stdout.write(`trial-refused\t${file}\t${why}\n`);
  }
}

// A text pass's counts: its receipt, its hits by kind and its other files by extension.
const textSummary = ({ receipt, kinds, byExtension, typescript }: TextOnly): string =>
  [
    `ts:${String(typescript.length)}`,
    ...Object.entries(byExtension).map(([extension, lines]) => `${extension}:${String(lines.length)}`),
    `kinds{${Object.entries(kinds)
      .map(([kind, count]) => `${kind}=${String(count)}`)
      .join(" ")}}`,
    `searched=${String(receipt.searched)} matched=${String(receipt.matched)} ignored=${String(receipt.ignored)} git grep ${receipt.args.join(" ")}`,
  ].join(" ");

// Each target's counts, and the trial's.
function logSites({ targets, trial, coupledLeftOut, reconcile, blame }: SitesReport): void {
  for (const { asked, declared, scanned, sites, kinds, census, unplaced, textOnly, control, stringKeys } of targets) {
    const counts = [...Object.entries(kinds), ...Object.entries(unplaced)].map(([name, count]) => `${name}=${String(count)}`);
    log(
      `${asked} (${declared}) scanned=${String(scanned)} sites=${String(sites.length)} shapes=${String(census.length)} ${counts.join(" ")} text-only=${textOnly === null || textOnly === undefined ? "no git" : textSummary(textOnly)} control=${control ?? "none"} string-keys=${stringKeys}`,
    );
  }
  for (const { relation, why } of coupledLeftOut ?? []) {
    log(`coupled closure leaves ${relation}: ${why}`);
  }
  if (blame !== null) {
    log(
      `profile blame files=${String(blame.files)} untracked-skipped=${String(blame.untracked)} wall=${ms(blame.wallMs)} sweeps-ignored=${String(blame.sweeps.length)}`,
    );
  }
  if (reconcile !== null) {
    const text = Object.entries(reconcile.textOnly).map(([kind, count]) => `${kind}=${String(count)}`);
    log(
      `reconcile codemod-keys=${String(reconcile.codemodKeys)} both=${String(reconcile.both.length)} checker-only=${String(reconcile.checkerOnly.length)} codemod-only=${String(reconcile.codemodOnly.length)} unexplained=${String(reconcile.unexplained)} text-only{${text.join(" ")}}`,
    );
  }
  if (trial !== null) {
    log(
      `trial edited=${String(trial.edited.length)} refused=${String(trial.refused.length)} checked=${String(trial.checked)} snapshots=${String(trial.snapshots)} syntax=${String(trial.syntax.length)} errors=${String(trial.errors.length)} control=${trial.control}`,
    );
  }
}

// A run whose own control missed has no verdict. A check that refutes a key or leaves a planned site unnamed, and a trial
// that refused an edit or found an error, fail the run, so a dry run's reconciliation cannot pass unread.
// A reconcile with no codemod key read no keyed dry run, so it has no verdict either; one with a one-sided key no reason
// covers fails.
function sitesExit({ targets, check, trial, reconcile }: SitesReport): number {
  if (targets.some(({ control }) => control === "declaration-missing") || trial?.control === "missed" || reconcile?.codemodKeys === 0) {
    return EXIT.toolError;
  }
  const checkFailed = check !== null && (check.refuted.length > 0 || check.unresolved.length > 0);
  const trialFailed = trial !== null && (trial.errors.length > 0 || trial.syntax.length > 0 || trial.refused.length > 0);
  const reconcileFailed = reconcile !== null && reconcile.unexplained > 0;
  return checkFailed || trialFailed || reconcileFailed ? EXIT.violations : EXIT.clean;
}

const MEMBER_BUCKET_SET: ReadonlySet<Bucket> = new Set(MEMBER_BUCKETS);
const isMemberBucket = (bucket: Bucket): bucket is MemberBucket => MEMBER_BUCKET_SET.has(bucket);

function runGraphScan(args: LensArgs, shared: SharedRun): number {
  const { ledger } = shared;
  const graph = sharedReport(shared, "graph");
  // The buckets beside the member rows are the `graph` family's rows, each keyed by its line-free row key.
  const graphRows = BUCKETS.filter((bucket) => !(isMemberBucket(bucket) || UNREVIEWED_BUCKETS.has(bucket))).flatMap((bucket) =>
    graph.analysis[bucket].map((finding): GraphRow => ({ ...finding, key: finding.row, kind: bucket })),
  );
  const reviewed = splitRows(graphRows, { ledger, scan: "graph", root: args.root, scope: args.options.files });
  const body = { ...graph, reviewed, deliberateRun: deliberateRun(args.root, graph.members.deliberate) };
  const path = write(args.root, args.out, body);
  const { members } = graph;
  // A bucket lists only the rows no ruling names; the deliberate and judged rows follow it apart.
  const shown = (bucket: Bucket): readonly { readonly label: string; readonly note: string | null }[] => {
    if (!isMemberBucket(bucket)) {
      return UNREVIEWED_BUCKETS.has(bucket) ? graph.analysis[bucket] : reviewed.unwired.filter((row) => row.kind === bucket);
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
    process.stdout.write(`judged\t${row.bucket}\t${row.key}\t${row.ruling}${row.item === null ? "" : `\t${String(row.item)}`}\n`);
  }
  writeReviewed(reviewed);
  const rejudge = [...members.rejudge, ...reviewed.rejudge];
  writeRejudge(rejudge);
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
  for (const call of graph.untiedGuestCalls) {
    process.stdout.write(`guest-call-untied\t${call}\n`);
  }
  log(literalLine(members.literalStage));
  const staleDeliberateRows = writeStaleDeliberate(args.root, ledger, args.options.files, shared);
  const ruled = `deliberate=${String(members.deliberate.length + reviewed.deliberate.length)} judged=${String(members.judged.length + reviewed.judged.length)} rejudge=${String(rejudge.length)} stale-deliberate=${String(staleDeliberateRows)}`;
  const apart = `acknowledged=${String(members.acknowledged.length)} observed=${String(members.observed.length)} received=${String(members.received.length)}`;
  log(
    `files=${String(graph.files)} ${BUCKETS.map((bucket) => `${bucket}=${String(shown(bucket).length)}`).join(" ")} ${ruled} ${apart} lost-reads=${String(graph.lostReads.length)} row-refused=${String(graph.rowRefusals.length)} guest-calls-untied=${String(graph.untiedGuestCalls.length)} written to ${path}`,
  );
  const families: readonly FamilyRows[] = [
    {
      scan: "members",
      complete: true,
      rows: reviewRows(bucketed(members)),
    },
    { scan: "graph", complete: true, rows: reviewRows(reviewed) },
  ];
  keepRun({ root: args.root, verb: args.verb, body, families, filteredTo: args.options.files, ...keptUnder(shared) });
  return ruledExit(args.root, staleDeliberateRows);
}

function runGraphCodes(args: LensArgs, shared: SharedRun): number {
  const { ledger } = shared;
  const report = codesView(sharedReport(shared, "codes"), args.options.files);
  const body = { ...report, deliberateRun: deliberateRun(args.root, report.deliberate) };
  const path = write(args.root, args.out, body);
  for (const finding of report.unwired) {
    process.stdout.write(`${finding.kind}\t${finding.file}:${finding.line}\t${finding.home}.${finding.member}\n`);
  }
  writeRejudge(report.rejudge);
  const stale = writeStaleDeliberate(args.root, ledger, args.options.files, shared);
  log(`scanned=${report.scanned} ${bucketCounts(report)} stale-deliberate=${String(stale)} written to ${path}`);
  logLimits(report.limits);
  keepRun({
    root: args.root,
    verb: args.verb,
    body,
    families: [{ scan: "codes", complete: true, rows: reviewRows(report) }],
    filteredTo: args.options.files,
    ...keptUnder(shared),
  });
  return ruledExit(args.root, stale);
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
  if (args.query !== null) {
    return await runGraphQuery(args, args.query);
  }
  if (args.verb === "graph-worlds-check") {
    return await runGraphWorldsCheck(args);
  }
  if (args.verb === "graph-census") {
    return await runGraphCensus(args);
  }
  if (args.verb === SITES_VERB) {
    return await runGraphSites(args);
  }
  if (args.bucket === null) {
    throw new UsageError(`graph-verify needs --bucket\n${USAGE}`);
  }
  return await runGraphVerify(args, args.bucket);
}

const TRIAL_OUT = "reports/unwired/graph-trial.json";
const TRIAL_USAGE = `usage: ${TRIAL_SYNOPSIS}`;
// Beside the out file: each trial as its group lands, which a rerun of the same commit skips.
const TRIAL_LEDGER_SUFFIX = ".trials.jsonl";
const TRIAL_FLAG = /^--(root|out|bucket|verdict|limit|profile|from)=(.+)$/u;
// A whole-product diagnostics pass that cross-checks the graph's dead units, off unless asked.
const TRIAL_CONTROL_FLAG = "--control";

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
  readonly control: boolean;
  /** An `all --dump` the trial reads its graph from instead of building one. */
  readonly from: string | null;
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
  for (const arg of argv.filter((each) => each !== TRIAL_CONTROL_FLAG)) {
    takeTrialFlag(arg, { buckets, verdicts, flags });
  }
  if (buckets.length === 0) {
    throw new UsageError(`${TRIAL_VERB} needs --bucket\n${TRIAL_USAGE}`);
  }
  refuseUnsortedBuckets(verdicts, buckets);
  const from = flags.get("from") ?? null;
  const profile = profileKinds(flags.get(PROFILE_FLAG) ?? null) ?? [];
  refuseCompilerProfile(from, profile, TRIAL_USAGE);
  return {
    root: resolve(flags.get("root") ?? process.cwd()),
    out: flags.get("out") ?? TRIAL_OUT,
    buckets,
    verdicts,
    limit: trialLimit(flags.get("limit") ?? null),
    profile,
    control: argv.includes(TRIAL_CONTROL_FLAG),
    from,
  };
}

async function runGraphTrial(args: TrialArgs): Promise<number> {
  // A wall profile turns on the compiler's request timing, which the trial's phase table reads, so every trial keeps it.
  const kinds = [...new Set<ProfileKind>([PROFILES[0], ...args.profile])];
  const timed: GraphOptions = { ...FRESH_BUILD, profile: { kinds, dir: `${args.out}${PROFILE_DIR_SUFFIX}` }, from: args.from };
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
    report = await trialGraph(args.root, { buckets: args.buckets, verdicts: args.verdicts, limit: args.limit, ledger, control: args.control }, tracked, timed);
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
  log(`trial proves: ${report.proves}`);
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
      ? "literal search: no git index, so compile-clean is the compile's word alone and no blind read is looked for"
      : `literal search scanned=${String(report.literalFiles)} tracked files`,
  );
  const via = Object.entries(report.reach.via).map(([file, count]) => `${file}=${String(count)}`);
  log(`snapshots=${String(report.reach.snapshots)} everywhere=${String(report.reach.everywhere)}${via.length === 0 ? "" : ` via ${via.join(" ")}`}`);
  log(args.control ? `control ${sides.join(" ")} written to ${path}` : `written to ${path}; no control (--control runs it)`);
  return EXIT.clean;
}

const graphVerb = (verb: string | undefined): GraphVerb | undefined => GRAPH_VERBS.find((candidate) => candidate === verb);

/** The lenses whose rows `--files` scopes; every other lens reports the whole tree's. */
const FILES_LENSES: readonly LensName[] = ["graph", "codes", "css"];
// The build flags `all` takes beside its own: what shapes, dumps, reads, watches or scopes its one build.
const ALL_BUILD_FLAGS: ReadonlySet<string> = new Set([
  PROFILE_FLAG,
  HEARTBEAT_FLAG,
  "why",
  "trace",
  "ablate",
  ASK_ORDER_FLAG,
  "dump",
  "from",
  EXPLAIN_LOST_FLAG,
  FILES_FLAG,
]);
// The flags only a session over a built or dumped graph acts on.
const GRAPH_ONLY_FLAGS = ["why", "trace", "ablate", "dump", "from", EXPLAIN_LOST_FLAG] as const;

// `all`'s own flags and its build's: the root, the lenses asked (every one but the opt-in ones by default), the report directory, and the
// options of the one build.
function parseAllArgs(argv: readonly string[]): {
  readonly root: string;
  readonly lenses: readonly LensName[];
  readonly options: GraphOptions;
  readonly outDir: string | null;
} {
  const own = new Map<string, string>();
  const flags = new Map<string, string[]>();
  for (const arg of argv) {
    const match = ALL_FLAG.exec(arg);
    if (match === null) {
      const { name, given } = graphFlag(arg, flags, { takes: (flag) => ALL_BUILD_FLAGS.has(flag), usage: ALL_USAGE });
      flags.set(name, [...(flags.get(name) ?? []), given]);
    } else {
      own.set(match[1] ?? "", match[2] ?? "");
    }
  }
  const named = own.get("lenses")?.split(",") ?? [...DEFAULT_LENSES];
  const lenses = named.map((name) => oneOf("lenses", name, LENSES) ?? name).filter((name): name is LensName => LENSES.some((lens) => lens === name));
  const paired = BRAND_FLOW_LENSES.filter((name) => lenses.includes(name));
  if (paired.length === 1) {
    throw new UsageError(`--lenses=${named.join(",")}: ${BRAND_FLOW_LENSES.join(" and ")} write one report together; ask both\n${ALL_USAGE}`);
  }
  refuseUnreadFlags(lenses, flags);
  const root = resolve(own.get("root") ?? process.cwd());
  const given = own.get("out-dir");
  const outDir = given === undefined ? null : resolve(given);
  // the profiles go beside the graph report, wherever --out-dir places the reports
  const report = outDir === null ? resolve(checkoutOf(root), LENS_RUNS.graph.out) : join(outDir, basename(LENS_RUNS.graph.out));
  return { root, lenses, options: graphOptions(flags, profileDirOf(report), ALL_USAGE), outDir };
}

// A flag no asked lens acts on is refused: a graph flag when no lens reads the graph, `--files` beside a lens whose rows
// it cannot scope.
function refuseUnreadFlags(lenses: readonly LensName[], flags: ReadonlyMap<string, readonly string[]>): void {
  const acting = GRAPH_ONLY_FLAGS.filter((name) => flags.has(name));
  if (acting.length > 0 && !lenses.some(readsGraph)) {
    throw new UsageError(`--${acting.join(", --")} act on the graph, and no asked lens reads it (${lenses.join(", ")})\n${ALL_USAGE}`);
  }
  const unscoped = lenses.filter((name) => !FILES_LENSES.includes(name));
  if (flags.has(FILES_FLAG) && unscoped.length > 0) {
    throw new UsageError(
      `--files scopes the rows of ${FILES_LENSES.join(", ")} alone; ask only those lenses, or drop --files (asked ${unscoped.join(", ")})\n${ALL_USAGE}`,
    );
  }
}

// One build, every asked lens over it; each lens then writes and keeps its own report, and the ledger
// takes every lens's rows in one write.
async function runAll(argv: readonly string[]): Promise<number> {
  const { root, lenses, options, outDir } = parseAllArgs(argv);
  const start = runStart(root);
  const ledger = readLedger(root);
  const all = await allGraph({ root, ledger, log }, lenses, options);
  const whole = wholeGraph(options);
  const shared: SharedRun = { all, start, moved: movedSince(root, start), ledger, stale: new Map(), stamps: [], outDir, whole };
  let exit: number = EXIT.clean;
  for (const name of lenses) {
    const code = await runLensVerb(name, root, options, shared);
    exit = Math.max(exit, code);
  }
  stampLedger(root, shared.stamps, { whole, start });
  // the one session every lens read, logged once
  logSession(all.session);
  log(`lens times ${lenses.map((name) => `${name}=${ms(all.lensTimes[name] ?? 0)}`).join(" ")}`);
  for (const name of lenses) {
    const cost = all.lensStats[name];
    if (cost !== undefined) {
      log(
        `lens cost ${name} rounds=${String(cost.rounds)} sent=${String(cost.sent)} memo-hits=${String(cost.memoHits)} requests=${String(cost.requests)} server=${ms(cost.serverMs)} files=${String(cost.filesFetched)} nodes=${String(cost.nodesFetched)}`,
      );
    }
  }
  return exit;
}

// One lens's report written and kept by its runner, from the shared run.
function runLensVerb(name: LensName, root: string, options: GraphOptions, shared: SharedRun): Promise<number> {
  switch (name) {
    case "graph":
    case "codes":
    case "css":
    case "dom": {
      const runner = { graph: runGraphScan, codes: runGraphCodes, css: runGraphCss, dom: runGraphDom }[name];
      return Promise.resolve(runner({ root, out: placedOut(shared, LENS_RUNS[name].out), verb: name, options }, shared));
    }
    case "scan":
    case "fields":
    case "params":
    case "unions":
    case "shapes":
    case "procedures":
    case "columns":
      return runScan(root, name, shared);
    case "brand-flow":
      return Promise.resolve(writeBrandFlowLenses(root, shared));
    case "optional-pairs":
      // its rows are written with brand-flow's, into one report
      return Promise.resolve(EXIT.clean);
  }
}

// The brand-flow reports from the shared run's two lenses.
function writeBrandFlowLenses(root: string, shared: SharedRun): number {
  const { "brand-flow": edges, "optional-pairs": inventory } = shared.all.reports;
  if (edges === undefined || inventory === undefined) {
    throw new Error(`the shared run holds no ${BRAND_FLOW_LENSES.join(" and ")} reports`);
  }
  writeBrandFlow(shared.outDir ?? join(root, BRAND_FLOW_OUT), edges, inventory, log);
  return EXIT.clean;
}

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
  if (argv[0] === REVIEW_VERB) {
    return runReview(argv.slice(1), log);
  }
  if (argv[0] === JUDGE_VERB) {
    return runJudge(argv.slice(1), log);
  }
  if (argv[0] === DIFF_VERB) {
    return runDiff(argv.slice(1));
  }
  if (argv[0] === ALL_VERB) {
    return runAll(argv.slice(1));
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
  return runPorts(args);
}

// The ports census and its targets run on the TypeScript 6 compiler (D357), so only this verb loads them.
async function runPorts(args: Args): Promise<number> {
  const { CLUSTER_GROUPS, INFORMATIONAL_KINDS, LEGS } = await import("./ports/targets.ts");
  const leg = oneOf("leg", args.leg, LEGS);
  const cluster = oneOf("cluster", args.cluster, CLUSTER_GROUPS);
  const census = await loadedPortCensus(args.root, log);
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

async function runScan(root: string, lens: ScanLens, shared: SharedRun): Promise<number> {
  const chosen = SCANS[lens];
  const { report, counts, rows, sidecars } = await chosen.execute({ shared });
  const body = { ...report, deliberateRun: deliberateRun(root, report.deliberate) };
  const path = write(root, placedOut(shared, chosen.out), body);
  for (const [out, sidecar] of Object.entries(sidecars)) {
    log(`written to ${write(root, placedOut(shared, out), sidecar)}`);
  }
  for (const finding of report.unwired) {
    process.stdout.write(`${finding.kind}\t${finding.file}:${finding.line}\t${finding.home}.${finding.member}\n`);
  }
  writeRejudge(report.rejudge);
  const stale = writeStaleDeliberate(root, shared.ledger, null, shared);
  log(`scanned=${report.scanned} ${bucketCounts(report)} stale-deliberate=${String(stale)}${counts} written to ${path}`);
  if (report.limits !== undefined) {
    logLimits(report.limits);
  }
  keepRun({
    root,
    verb: lens,
    body,
    families: [{ scan: chosen.family, complete: chosen.complete, rows }],
    ...keptUnder(shared),
  });
  return ruledExit(root, stale);
}
