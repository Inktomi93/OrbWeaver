// `pnpm unwired all`: one graph session (../engine/session.ts) with every asked scan's role sites kept, then each scan
// (LENSES) over that state: the role sites its build keeps and the rows it computes. What a build keeps changes no
// scan's rows, so a scan run alone and one run beside others give the same rows.
//
// The DOM-hook pass, the unions scan and the shapes scan read the merged program alone, so a run of only those loads
// no roots and builds no graph; only the profile option applies to it.

import type { APIRequestGenerator } from "@typescript/native/sync";
import type { Analysis, Bucket, Finding } from "../engine/analyse.ts";
import { analyse, BUCKETS } from "../engine/analyse.ts";
import type { WalkScope } from "../engine/files-scope.ts";
import { inScope } from "../engine/files-scope.ts";
import type { ShareCost } from "../engine/native.ts";
import { Flight } from "../engine/native.ts";
import type { GraphLog, GraphOptions } from "../engine/options.ts";
import { FRESH_BUILD } from "../engine/options.ts";
import type { PluginSources } from "../engine/plugin-surface.ts";
import { readPluginSources } from "../engine/plugin-surface.ts";
import { Resolver } from "../engine/resolve.ts";
import type { LensCost, SessionWork, SitePlan, WithSession, WorldWork } from "../engine/session.ts";
import { costOf, costSince, MEMBER_SITES, NO_COST, NO_SITES, session, worldSession } from "../engine/session.ts";
import { URLS_WALK } from "../engine/urls.ts";
import type { AnyWalk } from "../engine/walk.ts";
import { OPEN_PASSES, PASS_JOIN } from "../engine/watch.ts";
import type { Ledger } from "../ledger/ledger.ts";
import { BRAND_WALK } from "./brand-flow/collect.ts";
import type { BrandEdgeReport } from "./brand-flow/scan.ts";
import { brandFlowDeclarations, brandFlowOf } from "./brand-flow/scan.ts";
import type { CodesReport } from "./codes/codes.ts";
import { CODES_WALK, codesOf } from "./codes/codes.ts";
import type { ColumnsReport } from "./columns/columns.ts";
import { COLUMN_HOMES, columnsPass } from "./columns/columns.ts";
import type { CssReport } from "./css/css.ts";
import { cssPass } from "./css/css.ts";
import type { DomReport } from "./dom/dom.ts";
import { DOM_BUILD, DOM_WALK, domPass } from "./dom/dom.ts";
import type { FieldsReport } from "./fields/fields.ts";
import { fieldsOf } from "./fields/fields.ts";
import type { OptionalInventory } from "./optional-pairs/optional-pairs.ts";
import { OPTIONAL_PAIRS_WALK, optionalPairsOf } from "./optional-pairs/optional-pairs.ts";
import type { ParamsReport } from "./params/params.ts";
import { PARAMS_HOMES, paramsPass } from "./params/params.ts";
import type { ProceduresReport } from "./procedures/procedures.ts";
import { PROCEDURE_HOMES, PROCEDURES_WALK, proceduresOf } from "./procedures/procedures.ts";
import type { JudgedMembers, MemberRulings } from "./scan/judge.ts";
import { judgeMembersOf } from "./scan/judge.ts";
import type { MemberScanReport } from "./scan/members.ts";
import { memberScanOf } from "./scan/members.ts";
import type { ShapesReport } from "./shapes/shapes.ts";
import { SHAPES_WALK, shapesPass } from "./shapes/shapes.ts";
import type { UnionsReport } from "./unions/unions.ts";
import { scanUnionsOnGraph, UNIONS_WALK } from "./unions/unions.ts";
/** A graph scan's buckets and what the build counted on the way. */
export interface GraphScan {
  readonly files: number;
  readonly analysis: Analysis;
  /** The member buckets split by the review ledger. */
  readonly members: JudgedMembers;
  readonly counts: readonly { readonly name: string; readonly count: number }[];
  /** Property reads no origin walk, declaration or by-design reason placed, as `file:pos .name`. */
  readonly lostReads: readonly string[];
  /** Types whose member names spell a Drizzle table's columns that the checker ties to no table, as `file\ttype`. */
  readonly rowRefusals: readonly string[];
  /** Guest calls no typed binding ties to a handler, as `type\tcall`. */
  readonly untiedGuestCalls: readonly string[];
}

// The rows under `scope` alone, each judged over the whole build: a row's key starts with its file.
function viewOf(analysis: Analysis, members: JudgedMembers, scope: WalkScope): { readonly analysis: Analysis; readonly members: JudgedMembers } {
  if (scope === null) {
    return { analysis, members };
  }
  const keep = <T extends { readonly key: string }>(rows: readonly T[]): readonly T[] => rows.filter(({ key }) => inScope(scope, key));
  const found = (findings: readonly Finding[]): readonly Finding[] => findings.filter(({ row }) => inScope(scope, row));
  return {
    analysis: {
      ...(Object.fromEntries(BUCKETS.map((bucket) => [bucket, found(analysis[bucket])])) as Record<Bucket, readonly Finding[]>),
      published: found(analysis.published),
    },
    members: {
      ...members,
      unwired: keep(members.unwired),
      deliberate: keep(members.deliberate),
      judged: keep(members.judged),
      rejudge: keep(members.rejudge),
      validated: keep(members.validated),
      acknowledged: keep(members.acknowledged),
      observed: keep(members.observed),
      received: keep(members.received),
    },
  };
}

/** What the member scan judges by: the review rulings, the prefixes the run reports, and the run's one plugin read,
 *  which its literal search reads, else its own. */
export interface MemberJudgingPlan {
  readonly rulings: MemberRulings;
  readonly scope: WalkScope;
  readonly plugins?: () => PluginSources;
}

/** The member scan in one batch of its own. */
export const scanOf = (root: string, work: SessionWork, judging: MemberJudgingPlan): GraphScan =>
  work.time("analyse", () => {
    const world = work.world();
    const [scan] = world.batch([scanSteps({ root, work, judging, resolver: new Resolver(world) })]);
    if (scan === undefined) {
      throw new Error("the member scan's batch settled no scan");
    }
    return scan;
  });

function* scanSteps({
  root,
  work,
  judging: { rulings, scope, plugins },
  resolver,
}: {
  readonly root: string;
  readonly work: SessionWork;
  readonly judging: MemberJudgingPlan;
  readonly resolver: Resolver;
}): APIRequestGenerator<GraphScan> {
  const { graph, carried, world } = work;
  const whole = analyse(graph, carried);
  const judged = yield* judgeMembersOf(
    { root, graph, analysis: whole, world: world(), scope, resolver, ...(plugins === undefined ? {} : { plugins }) },
    rulings,
  );
  const { analysis, members } = viewOf(whole, judged, scope);
  return {
    files: graph.files.length,
    analysis,
    members,
    counts: [...graph.facts.counts].sort(([a], [b]) => a.localeCompare(b)).map(([name, count]) => ({ name, count })),
    lostReads: graph.facts.lostReads,
    rowRefusals: graph.facts.rowRefusals,
    untiedGuestCalls: graph.facts.untiedGuestCalls,
  };
}

/** The usage lenses `all` runs over one build. */
export const LENSES = [
  "scan",
  "fields",
  "graph",
  "params",
  "unions",
  "shapes",
  "procedures",
  "columns",
  "codes",
  "css",
  "dom",
  "optional-pairs",
  "brand-flow",
] as const;
export type LensName = (typeof LENSES)[number];

/** The lenses `all` runs only when `--lenses` names them. The dom lens walks its own held names on the compiler for
 *  most of a whole-tree run's wall time, and its rows have never been judged, so a default run leaves it out. */
export const OPT_IN_LENSES: readonly LensName[] = ["dom"];

/** The lenses `all` runs when `--lenses` names none. */
export const DEFAULT_LENSES: readonly LensName[] = LENSES.filter((name) => !OPT_IN_LENSES.includes(name));

/** What each lens computes. */
export interface LensReports {
  readonly scan: MemberScanReport;
  readonly fields: FieldsReport;
  readonly graph: GraphScan;
  readonly params: ParamsReport;
  readonly unions: UnionsReport;
  readonly shapes: ShapesReport;
  readonly procedures: ProceduresReport;
  readonly columns: ColumnsReport;
  readonly codes: CodesReport;
  readonly css: CssReport;
  readonly dom: DomReport;
  readonly "optional-pairs": OptionalInventory;
  readonly "brand-flow": BrandEdgeReport;
}

/** What every lens is asked with: the tree, its review ledger and the progress log. */
export interface LensAsk {
  readonly root: string;
  readonly ledger: Ledger;
  readonly log: GraphLog;
}

// What a lens computes with beyond the ask: the plugin sources of the tree's author worlds, read once on first need.
interface LensContext extends LensAsk {
  readonly plugins: () => PluginSources;
}

function contextOf(ask: LensAsk): LensContext {
  let plugins: PluginSources | null = null;
  return {
    ...ask,
    plugins: (): PluginSources => {
      plugins ??= readPluginSources(ask.root);
      return plugins;
    },
  };
}

// A lens's work over a built graph: the session's, and the analysed scan the member lenses share, made once.
interface GraphLensWork extends SessionWork {
  /** A join of the member scan; the first call builds its resolver, so make it before the batch that joins. */
  readonly scanned: () => APIRequestGenerator<GraphScan>;
}

// How a lens reaches its report: a computation that asks the world in batches of its own, or one request generator,
// which `all` steps beside every other lens's so asks of different lenses share rounds.
type Computed<W, T> =
  | { readonly compute: (work: W, ask: LensContext) => T | Promise<T>; readonly steps?: never }
  | { readonly steps: (work: W, ask: LensContext) => APIRequestGenerator<T>; readonly compute?: never };

// A lens over a built graph, with the sites its build keeps; or one over the merged program alone.
type Lens<T> =
  | ({ readonly graph: true; readonly sites: SitePlan; readonly walks?: readonly AnyWalk[] } & Computed<GraphLensWork, T>)
  | ({ readonly graph: false; readonly walks?: readonly AnyWalk[] } & Computed<WorldWork, T>);

// A lens's report asked alone: a request generator settles in one batch of its own.
async function computed<W extends WorldWork, T>(lens: Computed<W, T>, work: W, ask: LensContext): Promise<T> {
  if (lens.compute !== undefined) {
    return await lens.compute(work, ask);
  }
  const { steps } = lens;
  return work.time("analyse", () => {
    const [report] = work.world().batch([steps(work, ask)]);
    if (report === undefined) {
      throw new Error("a lens's request generator settled no report");
    }
    return report;
  });
}

const LENS: { readonly [L in LensName]: Lens<LensReports[L]> } = {
  scan: { graph: true, sites: MEMBER_SITES, steps: (work) => memberScanSteps(work, work.scanned()) },
  fields: { graph: true, sites: MEMBER_SITES, steps: (work) => fieldsSteps(work, work.scanned()) },
  graph: { graph: true, sites: MEMBER_SITES, steps: (work) => work.scanned() },
  params: {
    graph: true,
    sites: { ...NO_SITES, siteFiles: PARAMS_HOMES },
    steps: ({ graph, world }, { root, ledger }) => paramsPass(graph, world(), { root, ledger }, new Resolver(world())),
  },
  unions: {
    graph: false,
    walks: [UNIONS_WALK],
    steps: ({ world, walked }, ask) => scanUnionsOnGraph(world(), ask, walked(UNIONS_WALK), new Resolver(world())),
  },
  shapes: {
    graph: false,
    walks: [SHAPES_WALK],
    steps: ({ world, walked }, { root, ledger }) => shapesPass(world(), { root, ledger }, walked(SHAPES_WALK)),
  },
  procedures: {
    graph: true,
    sites: { ...NO_SITES, siteFiles: PROCEDURE_HOMES },
    walks: [PROCEDURES_WALK, URLS_WALK],
    steps: ({ graph, world, walked }, { root, ledger }) => proceduresOf(graph, world(), { root, ledger, urls: walked(URLS_WALK) }, walked(PROCEDURES_WALK)),
  },
  columns: {
    graph: true,
    sites: { ...NO_SITES, siteFiles: COLUMN_HOMES, declaringHomes: COLUMN_HOMES },
    steps: ({ graph, world }, { root, ledger }) => columnsPass(graph, world(), { root, ledger }),
  },
  codes: {
    graph: false,
    walks: [CODES_WALK, UNIONS_WALK],
    steps: ({ world, walked }, { root, ledger, log }) =>
      codesOf(world(), { root, ledger, walked: { codes: walked(CODES_WALK), unions: walked(UNIONS_WALK) } }, { log, resolver: new Resolver(world()) }),
  },
  css: { graph: true, sites: NO_SITES, compute: ({ graph, time }, { root }) => time("analyse", () => cssPass(root, graph)) },
  dom: { graph: false, walks: [DOM_WALK], compute: ({ world, time, walked }) => time("analyse", () => domPass(world(), walked(DOM_WALK))) },
  "optional-pairs": {
    graph: true,
    sites: MEMBER_SITES,
    walks: [OPTIONAL_PAIRS_WALK],
    steps: ({ graph, world, walked }, { plugins }) =>
      optionalPairsOf(graph.facts, world(), { plugins: plugins(), syntax: walked(OPTIONAL_PAIRS_WALK), resolver: new Resolver(world()) }),
  },
  "brand-flow": {
    graph: false,
    walks: [BRAND_WALK],
    steps: ({ world, walked }, { root, log, plugins }) =>
      brandFlowOf(root, world(), { plugins: plugins(), log, syntax: walked(BRAND_WALK), declarations: brandFlowDeclarations(root, world()) }),
  },
};

// The session's work with the member scan made once, judged over `scope`, its literal search reading the lens
// context's one plugin read: the first member lens to join it in a batch makes it, and every other waits for it.
const lensWork = (root: string, work: SessionWork, judging: MemberJudgingPlan): GraphLensWork => {
  let scanned: Flight<GraphScan> | null = null;
  return {
    ...work,
    scanned: (): APIRequestGenerator<GraphScan> => {
      if (scanned === null) {
        const resolver = new Resolver(work.world());
        scanned = new Flight(() => scanSteps({ root, work, judging, resolver }));
      }
      return scanned.join();
    },
  };
};

function* memberScanSteps(work: GraphLensWork, scanned: APIRequestGenerator<GraphScan>): APIRequestGenerator<MemberScanReport> {
  const { members } = yield* scanned;
  return yield* memberScanOf(work.world(), work.graph.facts, members);
}

function* fieldsSteps(work: GraphLensWork, scanned: APIRequestGenerator<GraphScan>): APIRequestGenerator<FieldsReport> {
  return fieldsOf(work.graph.facts, (yield* scanned).members);
}

// The sites every asked lens keeps, together.
const sitesOf = (lenses: readonly Lens<unknown>[]): SitePlan => {
  const plans = lenses.flatMap((lens) => (lens.graph ? [lens.sites] : []));
  return {
    memberSites: plans.some(({ memberSites }) => memberSites),
    siteFiles: [...new Set(plans.flatMap(({ siteFiles }) => siteFiles))],
    declaringHomes: [...new Set(plans.flatMap(({ declaringHomes }) => declaringHomes))],
  };
};

// The answers the lens phase keeps before it drops them between lenses: enough that the lenses share the common
// asks, few enough that the kept responses stay a small share of the heap.
const LENS_ANSWERS = 200_000;

/** Every asked lens's rows, and the milliseconds and compiler batches each took, from one build. */
export interface AllReport {
  readonly reports: { readonly [L in LensName]?: LensReports[L] };
  readonly lensTimes: Readonly<Partial<Record<LensName, number>>>;
  /** What the build cost the world before any lens ran. */
  readonly buildStats: LensCost;
  /** What each lens cost the world, the first member lens carrying the member scan the others share. A lens stepped
   *  beside the others counts its own share: `rounds` are the steps it asked in, `requests` the pages that carried its
   *  asks, and `ms` the time from the shared start to its finish. */
  readonly lensStats: Readonly<Partial<Record<LensName, LensCost>>>;
  /** What every lens together cost the world after the build: the rounds of the whole lens phase. */
  readonly lensesStats: LensCost;
}

// A graph lens needs the session's built graph, which a session over the merged program alone does not hold.
function graphOf(name: LensName, graph: GraphLensWork | null): GraphLensWork {
  if (graph === null) {
    throw new Error(`the ${name} lens reads a built graph, and this session built none`);
  }
  return graph;
}

// One lens over the shared session's state, asking in batches of its own.
async function runLens<L extends LensName>(name: L, work: WorldWork, graph: GraphLensWork | null, ask: LensContext): Promise<LensReports[L]> {
  const lens: Lens<LensReports[L]> = LENS[name];
  return lens.graph ? await computed(lens, graphOf(name, graph), ask) : await computed(lens, work, ask);
}

// One stepped lens's request generator over the shared session's state.
function lensSteps<L extends LensName>(name: L, work: WorldWork, graph: GraphLensWork | null, ask: LensContext): APIRequestGenerator<LensReports[L]> | null {
  const lens: Lens<LensReports[L]> = LENS[name];
  if (lens.steps === undefined) {
    return null;
  }
  return lens.graph ? lens.steps(graphOf(name, graph), ask) : lens.steps(work, ask);
}

// A stepped lens's share as a lens cost.
const shareCost = ({ steps, requests, sent, memoHits, ms, serverMs, filesFetched, nodesFetched }: ShareCost): LensCost => ({
  batches: 1,
  rounds: steps,
  sent,
  memoHits,
  ms,
  requests,
  serverMs,
  filesFetched,
  nodesFetched,
});

// A lens's steps that call `done` once they finish or throw.
function* untilDone<T>(steps: APIRequestGenerator<T>, done: () => void): APIRequestGenerator<T> {
  try {
    return yield* steps;
  } finally {
    done();
  }
}

// A stepped lens's share with the compiler work its setup did before the batch: its requests and fetches, and the
// batches and rounds a setup that settles data first ran.
const withSetup = (setup: LensCost, share: LensCost): LensCost => ({
  batches: share.batches + setup.batches,
  rounds: share.rounds + setup.rounds,
  sent: share.sent + setup.sent,
  memoHits: share.memoHits + setup.memoHits,
  ms: share.ms,
  requests: share.requests + setup.requests,
  serverMs: share.serverMs + setup.serverMs,
  filesFetched: share.filesFetched + setup.filesFetched,
  nodesFetched: share.nodesFetched + setup.nodesFetched,
});

/** Whether the lens reads a built graph; the others read the merged program alone. */
export const readsGraph = (name: LensName): boolean => LENS[name].graph;

/** Build the graph once with every asked lens's sites kept, or read it from `options.from`, then run each lens over that
 *  one session's state; the member rows are judged over the whole build and reported under `options.files`. When no
 *  asked lens reads the graph, the session reads the merged program alone and builds none. */
export function allGraph(ask: LensAsk, names: readonly LensName[], options: Partial<GraphOptions> = FRESH_BUILD): Promise<WithSession<AllReport>> {
  const asked = LENSES.filter((name) => names.includes(name));
  const lenses = asked.map((name): Lens<unknown> => LENS[name]);
  const walks = [...new Set(lenses.flatMap((lens) => lens.walks ?? []))];
  const context = contextOf(ask);
  const built: GraphOptions = { ...FRESH_BUILD, ...options };
  if (lenses.every((lens) => !lens.graph)) {
    return worldSession(ask.root, ask.log, { profile: built.profile, heartbeatMs: built.heartbeatMs, askOrder: built.askOrder, walks }, (work) =>
      lensesOver(asked, work, null, context),
    );
  }
  return session(ask.root, ask.log, { options: built, ...sitesOf(lenses), walks, hooks: DOM_BUILD }, (work) =>
    lensesOver(asked, work, lensWork(ask.root, work, { rulings: { ledger: ask.ledger }, scope: built.files, plugins: context.plugins }), context),
  );
}

// The stepped lenses' scan: one batch that steps every one of them together.
const STEPPED_SCAN = "lenses";

// Each asked lens over one session, timed and counted apart: the lenses that ask in batches of their own in LENSES
// order, then every stepped lens in one batch, so independent steps of different lenses share a round.
async function lensesOver(asked: readonly LensName[], work: WorldWork, shared: GraphLensWork | null, context: LensContext): Promise<AllReport> {
  const reports: { -readonly [L in LensName]?: LensReports[L] } = {};
  const lensTimes: Partial<Record<LensName, number>> = {};
  const lensStats: Partial<Record<LensName, LensCost>> = {};
  const buildStats = costOf(work.world());
  // each lens's report goes in under its own name, timed and counted apart
  const into = async <L extends LensName>(name: L): Promise<LensReports[L]> => {
    const started = performance.now();
    const before = costOf(work.world());
    const report = await work.scan(name, () => runLens(name, work, shared, context));
    reports[name] = report;
    lensTimes[name] = performance.now() - started;
    lensStats[name] = costSince(before, costOf(work.world()));
    // a later lens re-asks much of what an earlier one asked, so the answers stay until they outgrow their use
    work.world().releaseAnswersPast(LENS_ANSWERS);
    return report;
  };
  const stepped = asked.filter((name) => LENS[name].steps !== undefined);
  for (const name of asked.filter((each) => !stepped.includes(each))) {
    await into(name);
  }
  if (stepped.length > 0) {
    await work.scan(STEPPED_SCAN, () => {
      // each lens's setup, a resolver or a pre-read, runs as its generator is made, before the shared batch starts, and
      // counts toward that lens
      const setups = new Map<LensName, LensCost>();
      const world = work.world();
      const { results, costs } = work.time("analyse", () => {
        const open = new Set<LensName>();
        const generators = stepped.flatMap((name) => {
          const before = costOf(world);
          const steps = lensSteps(name, work, shared, context);
          setups.set(name, costSince(before, costOf(world)));
          if (steps === null) {
            return [];
          }
          open.add(name);
          return [untilDone(steps, () => open.delete(name))];
        });
        // the heartbeat and a stall line name the lenses still stepping, as a walk's lines name its open passes
        const outer = world.activity.get(OPEN_PASSES);
        world.activity.set(OPEN_PASSES, () => `${STEPPED_SCAN}${PASS_JOIN}${[...open].join(",")}`);
        try {
          return world.batchShares(generators, LENS_ANSWERS);
        } finally {
          if (outer === undefined) {
            world.activity.delete(OPEN_PASSES);
          } else {
            world.activity.set(OPEN_PASSES, outer);
          }
        }
      });
      for (const [at, name] of stepped.entries()) {
        const cost = costs[at];
        Object.assign(reports, { [name]: results[at] });
        lensTimes[name] = cost?.ms ?? 0;
        lensStats[name] = withSetup(setups.get(name) ?? NO_COST, cost === undefined ? NO_COST : shareCost(cost));
      }
      return Promise.resolve();
    });
  }
  return { reports, lensTimes, buildStats, lensStats, lensesStats: costSince(buildStats, costOf(work.world())) };
}
