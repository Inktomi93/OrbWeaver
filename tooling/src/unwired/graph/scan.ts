// One graph session: the roots, the merged program and the build (or a dump's graph), then the analysis, the
// find-references check of a member bucket, the delete trial of named buckets, the custom-property pass, the codes
// scan, the fields report, the member scan, the columns scan or the reference census over it. Every result carries what
// the session ran under, so a filtered, ablated or dumped run is never read as a whole-tree report.
//
// The DOM-hook pass, the unions scan, the removed-keys check, the shapes scan and the site plan read the merged program alone, so
// their session loads no roots and builds no graph; only the profile option applies to them.
//
// Each usage verb is a lens (LENSES): the role sites its build keeps and the rows it computes from a session's state. A
// verb runs its one lens over its own session; `allGraph` builds once with every lens's sites kept and runs each lens
// over that state. What a build keeps changes no lens's rows, so the two give the same rows.
//
// A session watches every compiler process its worlds start (../native.ts COMPILER_CHANNEL). When the run fails and a
// compiler had ended on its own, never closed by its world, the session logs its exit code or signal, when the run
// failed and the step it was in, so a compiler death is never only a dead pipe.

import { mkdirSync, writeFileSync } from "node:fs";
import { Session as InspectorSession } from "node:inspector/promises";
import { join } from "node:path";
import process from "node:process";
import { errorMessage } from "@orb/kit/error-message";
import type { APIRequestGenerator } from "@typescript/native/sync";
import { BRAND_WALK } from "../brand-flow/collect.ts";
import type { BrandEdgeReport } from "../brand-flow/scan.ts";
import { brandFlowDeclarations, brandFlowOf } from "../brand-flow/scan.ts";
import type { Verdict } from "../field-sort.ts";
import type { WalkScope } from "../files-scope.ts";
import { inScope } from "../files-scope.ts";
import type { Ledger } from "../ledger.ts";
import type { NativeWorld, ShareCost, WorldStats } from "../native.ts";
import { Flight } from "../native.ts";
import type { PluginSources } from "../plugin-surface.ts";
import { readPluginSources } from "../plugin-surface.ts";
import type { Analysis, Bucket, Finding, MemberBucket } from "./analyse.ts";
import { analyse, BUCKETS } from "./analyse.ts";
import type { Graph } from "./build.ts";
import { buildGraph, openGraphWorld } from "./build.ts";
import type { CensusReport } from "./census.ts";
import { censusPass } from "./census.ts";
import type { CodesJudging, CodesReport } from "./codes.ts";
import { CODES_WALK, codesOf } from "./codes.ts";
import type { ColumnsReport } from "./columns.ts";
import { COLUMN_HOMES, columnsPass } from "./columns.ts";
import { CompilerWatch } from "./compiler-watch.ts";
import type { CssReport } from "./css.ts";
import { cssPass } from "./css.ts";
import type { DomReport } from "./dom.ts";
import { attributeReads, DOM_WALK, domPass } from "./dom.ts";
import type { DumpStamp, KeptSites } from "./dump.ts";
import { readDump, writeDump } from "./dump.ts";
import type { FieldsReport } from "./fields.ts";
import { fieldsOf } from "./fields.ts";
import type { JudgedMembers, MemberRulings } from "./judge.ts";
import { judgeMembersOf, NO_RULINGS } from "./judge.ts";
import type { LostBreakdown } from "./lost.ts";
import { explainLost } from "./lost.ts";
import type { MemberScanReport } from "./members.ts";
import { memberScanOf } from "./members.ts";
import type { OptionalInventory } from "./optional-pairs.ts";
import { OPTIONAL_PAIRS_WALK, optionalPairsOf } from "./optional-pairs.ts";
import type { Ablation, AskOrder, GraphLog, GraphOptions } from "./options.ts";
import { FRESH_BUILD, profiling, tracing } from "./options.ts";
import type { ParamsReport } from "./params.ts";
import { PARAMS_HOMES, paramsPass } from "./params.ts";
import { readPprof } from "./pprof.ts";
import type { ProceduresReport } from "./procedures.ts";
import { PROCEDURE_HOMES, PROCEDURES_WALK, proceduresOf } from "./procedures.ts";
import type { BuildMeasures, CompilerProfile, GraphProfileReport, NodeHeapProfile, ProfilePhase } from "./profile.ts";
import { GraphProfile, summarizeNodeHeap } from "./profile.ts";
import type { Query, QueryAnswer } from "./query.ts";
import { GraphQueries } from "./query.ts";
import type { RemovedKeysOptions, RemovedKeysReport } from "./removed-keys.ts";
import { nothingRemoved, removedKeysPass, removedKeysPlan } from "./removed-keys.ts";
import { Resolver } from "./resolve.ts";
import type { CarrySink, CarryStep } from "./roles.ts";
import { loadRoots } from "./roots.ts";
import type { ShapesReport } from "./shapes.ts";
import { SHAPES_WALK, shapesPass } from "./shapes.ts";
import type { SitesAsk, SitesReport } from "./site-plan.ts";
import { sitesPass, withProvenance } from "./site-plan.ts";
import { productReader } from "./state.ts";
import type { TrialBucket, TrialLedger, TrialReport } from "./trial.ts";
import { runTrials } from "./trial.ts";
import type { UnionsReport } from "./unions.ts";
import { scanUnionsOnGraph, UNIONS_WALK } from "./unions.ts";
import { URLS_WALK } from "./urls.ts";
import type { Verified } from "./verify.ts";
import { evenSample, verifyFindings } from "./verify.ts";
import type { AnyWalk, LensWalk } from "./walk.ts";
import { walkVisitors } from "./walk.ts";
import type { ScanRecord } from "./watch.ts";
import { MEMORY_AT_FAILURE, memoryText, RunWatch } from "./watch.ts";
import type { WhyEntry } from "./why.ts";
import { carriedEntries } from "./why.ts";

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
}

/** A member bucket's sampled findings, each with its find-references verdict. */
export interface GraphVerification {
  readonly bucket: MemberBucket;
  readonly total: number;
  readonly entries: readonly Verified[];
}

/** What a session ran under and what it measured. */
export interface GraphSessionReport {
  readonly ablated: readonly Ablation[];
  /** The prefixes the walk was narrowed to. */
  readonly files: WalkScope;
  /** The dump the graph came from instead of a build. */
  readonly from: DumpStamp | null;
  /** The dump this session's build was written to. */
  readonly dumped: DumpStamp | null;
  readonly why: readonly WhyEntry[];
  readonly profile: GraphProfileReport | null;
  /** Under `--explain-lost`: the lost reads by where their key came from. */
  readonly lost: LostBreakdown | null;
  /** What opening the world and building the graph cost it; nothing when the graph came from a dump. */
  readonly buildStats: LensCost;
  /** What the verb's own work cost the world after the build. */
  readonly verbStats: LensCost;
  /** Each scan the session ran: its wall time, steps and compiler totals. */
  readonly scans: readonly ScanRecord[];
}

/** A stretch of a world's work: its batches, and every request that crossed to the compiler, a call outside a batch
 *  included. The request count is the compiler's own and reads zero unless the session profiles. */
export interface LensCost extends WorldStats {
  readonly requests: number;
}

const NO_COST: LensCost = { batches: 0, rounds: 0, sent: 0, memoHits: 0, ms: 0, requests: 0 };

const costOf = (world: NativeWorld): LensCost => ({ ...world.stats, requests: world.timing().requestCount });

// The world's cost between two readings of its counters.
const costSince = (before: LensCost, after: LensCost): LensCost => ({
  batches: after.batches - before.batches,
  rounds: after.rounds - before.rounds,
  sent: after.sent - before.sent,
  memoHits: after.memoHits - before.memoHits,
  ms: after.ms - before.ms,
  requests: after.requests - before.requests,
});

/** A session's result and what it ran under. */
export type WithSession<T> = T & { readonly session: GraphSessionReport };

// What a session's work is handed: the graph, the world (opened on first ask when the graph came from a dump), and a
// timer for the work's own phases.
interface SessionWork {
  readonly graph: Graph;
  /** Where an analysis names each role its carry gives, for the `--why` record. */
  readonly carried: CarrySink;
  readonly world: () => NativeWorld;
  readonly time: <R>(phase: ProfilePhase, work: () => R) => R;
  /** What a walk the session's plan names kept from the one walk of the merged program's files. */
  readonly walked: <C>(walk: LensWalk<C>) => C;
  /** Run one scan, its start and end logged and its cost recorded in the session report. */
  readonly scan: <R>(name: string, work: () => Promise<R>) => Promise<R>;
}

// What the work of a verb that reads only the merged program is handed: no graph is built for it.
type WorldWork = Pick<SessionWork, "world" | "time" | "walked" | "scan">;

// What a session without a build measured: no graph counted anything.
const NO_MEASURES: BuildMeasures = { counts: new Map(), peaks: new Map(), dynamicAxes: [] };

// Where a session's graph came from: a build (with its why roles and the dump it wrote) or a dump.
interface GraphSource {
  readonly graph: Graph;
  readonly why: readonly WhyEntry[];
  readonly dumped: DumpStamp | null;
  readonly from: DumpStamp | null;
}

const HEAP_SAMPLES = "inuse_space";
const CPU_SAMPLES = "cpu";
// V8's default sampling interval: one sample per 32 KiB allocated on average.
const NODE_HEAP_INTERVAL = 32_768;
// The steps outside a profile phase: the build's own work, and what the verb does with the graph after it.
const BUILD_STEP = "build";
// Where a run's diagnostic report goes when it profiles nothing.
const REPORT_DIR = "reports/unwired";
const WORK_STEP = "work";

class Session implements Disposable, AsyncDisposable {
  readonly #root: string;
  readonly #options: GraphOptions;
  readonly #log: GraphLog;
  readonly #profile: GraphProfile | null;
  readonly #sites: SitePlan;
  readonly #walks: readonly AnyWalk[];
  #world: NativeWorld | null = null;
  readonly #compilers: CompilerProfile[] = [];
  #nodeHeap: NodeHeapProfile | null = null;
  #cpuStopped = false;
  readonly #steps: string[] = [];
  #failedIn: string | null = null;
  #inspector: InspectorSession | null = null;
  readonly #compilerWatch: CompilerWatch;
  readonly #watch: RunWatch;
  // How many phases and steps enclose the one running: the watch logs the outer ones.
  #depth = 0;

  constructor(root: string, log: GraphLog, { options, walks = [], ...sites }: SessionPlan) {
    this.#root = root;
    this.#options = options;
    this.#log = log;
    this.#sites = sites;
    this.#walks = walks;
    this.#profile = options.profile === null ? null : new GraphProfile();
    const dir = options.profile?.dir ?? null;
    this.#watch = new RunWatch(log, {
      cpuDir: profiling(options, "cpu") ? dir : null,
      gcDir: profiling(options, "gc") ? dir : null,
      reportDir: dir ?? join(root, REPORT_DIR),
      heartbeatMs: options.heartbeatMs,
      compilerCpu: (): string | null => this.#cpuSoFar(),
    });
    this.#compilerWatch = new CompilerWatch(
      () => this.#step(),
      (start) => this.#profile?.watch(start),
      () => this.#profile?.beforeClose(),
    );
  }

  // The innermost step running: a profiled phase inside the build, else the session's own.
  #step(): string {
    return this.#profile?.phase ?? this.#steps.at(-1) ?? WORK_STEP;
  }

  // The first step to see a failure is the innermost one, so it keeps the place.
  #within<R>(step: string, work: () => R): R {
    this.#steps.push(step);
    try {
      return this.watched(step, work);
    } catch (error) {
      this.#failedIn ??= this.#profile?.failedIn ?? step;
      throw error;
    } finally {
      this.#steps.pop();
    }
  }

  time<R>(phase: ProfilePhase, work: () => R): R {
    this.#steps.push(phase);
    try {
      return this.phase(phase, work);
    } catch (error) {
      this.#failedIn ??= this.#profile?.failedIn ?? phase;
      throw error;
    } finally {
      this.#steps.pop();
    }
  }

  /** Run `work` as `phase`: watched, and timed when the session profiles. The build's own phases run here too. */
  phase<R>(phase: ProfilePhase, work: () => R): R {
    return this.watched(phase, () => (this.#profile === null ? work() : this.#profile.time(phase, work)));
  }

  /** Run `work` as a watched phase `name`, untimed: a lens's own step inside a timed phase. */
  watched<R>(name: string, work: () => R): R {
    const depth = this.#depth;
    this.#depth += 1;
    try {
      return this.#watch.phase(name, work, depth);
    } finally {
      this.#depth = depth;
    }
  }

  scan<R>(name: string, work: () => Promise<R>): Promise<R> {
    return this.#watch.scan(name, work);
  }

  noted(name: string, read: () => string): void {
    this.#watch.note(name, read);
  }

  warned(line: string): void {
    this.#watch.warn(line);
  }

  get askOrder(): AskOrder {
    return this.#options.askOrder;
  }

  world(): NativeWorld {
    if (this.#world !== null) {
      return this.#world;
    }
    const world = this.time("open", () => openGraphWorld(this.#root, this.#profile !== null));
    // the profile starts once, when the world opens; every later ask for the world reuses it
    if (this.#options.profile !== null && profiling(this.#options, "cpu")) {
      mkdirSync(this.#options.profile.dir, { recursive: true });
      world.debug.startCPUProfile(this.#options.profile.dir);
    }
    this.#world = world;
    this.#watch.attach(world);
    return world;
  }

  async run<T>(use: (work: SessionWork) => T | Promise<T>): Promise<WithSession<T>> {
    return await this.#guarded(() => this.#run(use));
  }

  /** The verb's work over the merged program alone: no roots are loaded and no graph is built. */
  async runOnWorld<T>(use: (work: WorldWork) => T | Promise<T>): Promise<WithSession<T>> {
    return await this.#guarded(() => this.#runOnWorld(use));
  }

  async #guarded<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      const failedAt = new Date();
      await this.#compilerWatch.noteEnds(failedAt, this.#failedIn ?? this.#profile?.failedIn ?? this.#step(), this.#log);
      this.#saveProfilesAtFailure();
      this.#watch.finish();
      throw error;
    }
  }

  // The verb's own work over the graph, as the step a failure in it names.
  async #working<T>(work: () => T | Promise<T>): Promise<T> {
    this.#steps.push(WORK_STEP);
    try {
      return await work();
    } catch (error) {
      this.#failedIn ??= this.#profile?.failedIn ?? WORK_STEP;
      throw error;
    } finally {
      this.#steps.pop();
    }
  }

  // A run that failed keeps what the compiler profiles can still say: the heap as it stands now, and the CPU samples so
  // far. A compiler that already died has nothing to save, and that is logged, never thrown over the run's own error.
  #saveProfilesAtFailure(): void {
    // the split between heap and off-heap memory, for a failure the heap profile alone cannot explain
    this.#log(`${MEMORY_AT_FAILURE}${memoryText()}`);
    const { profile } = this.#options;
    if (profile === null || this.#world === null) {
      return;
    }
    const world = this.#world;
    const saves = [
      ["heap", (): string => String(world.debug.saveHeapProfile(profile.dir))],
      ["cpu", (): string | undefined => (this.#cpuStopped ? undefined : String(world.debug.stopCPUProfile()))],
    ] as const;
    for (const [kind, save] of saves) {
      if (!profiling(this.#options, kind)) {
        continue;
      }
      try {
        const path = save();
        if (path !== undefined) {
          this.#log(`${kind} profile saved at failure: ${path}`);
        }
      } catch (error) {
        this.#log(`${kind} profile not saved at failure: ${errorMessage(error)}`);
      }
    }
    this.#cpuStopped = true;
  }

  async #run<T>(use: (work: SessionWork) => T | Promise<T>): Promise<WithSession<T>> {
    const options = this.#options;
    const source = options.from === null ? await this.scan(BUILD_STEP, () => this.#build()) : this.#read(options.from);
    const { graph } = source;
    const steps: CarryStep[] = [];
    // only a session that asks why keeps the carry's steps
    const carried: CarrySink =
      options.why.length === 0
        ? (): undefined => undefined
        : (step): void => {
            steps.push(step);
          };
    const buildStats = this.#cost();
    const value = await this.#working(() =>
      use({
        graph,
        carried,
        world: () => this.world(),
        time: (phase, work) => this.time(phase, work),
        walked: (walk) => walk.read(this),
        scan: (name, work) => this.scan(name, work),
      }),
    );
    const verbStats = costSince(buildStats, this.#cost());
    this.#stopCpu();
    const measures = {
      counts: graph.facts.counts,
      peaks: graph.facts.peaks,
      dynamicAxes: graph.variants.filter(({ dynamic }) => dynamic).map(({ name, file, causes }) => ({ axis: name, file, causes })),
    };
    const report: GraphSessionReport = {
      ablated: [...options.ablate],
      files: options.files,
      from: source.from,
      dumped: source.dumped,
      why: [
        ...source.why,
        ...carriedEntries(options.why, graph.facts.decls, steps, { sites: graph.facts.roleSites, product: productReader, world: this.#world }),
      ],
      lost: options.explainLost ? explainLost(graph.facts) : null,
      profile: this.#profileReport(measures),
      buildStats,
      verbStats,
      scans: this.#watch.scans,
    };
    return { ...value, session: report };
  }

  // The heap profiles cover the work itself here, since no build runs before it.
  async #runOnWorld<T>(use: (work: WorldWork) => T | Promise<T>): Promise<WithSession<T>> {
    const heap = await this.#startHeap();
    const world = await this.scan(BUILD_STEP, () => {
      const opened = this.world();
      this.#walkAlone(opened);
      return Promise.resolve(opened);
    });
    const buildStats = costOf(world);
    const value = await this.#working(() =>
      use({
        world: () => world,
        time: (phase, work) => this.time(phase, work),
        walked: (walk) => walk.read(this),
        scan: (name, work) => this.scan(name, work),
      }),
    );
    const verbStats = costSince(buildStats, costOf(world));
    await this.#saveHeap(heap, world);
    this.#stopCpu();
    const report: GraphSessionReport = {
      ablated: [],
      files: null,
      from: null,
      dumped: null,
      why: [],
      lost: null,
      profile: this.#profileReport(NO_MEASURES),
      buildStats,
      verbStats,
      scans: this.#watch.scans,
    };
    return { ...value, session: report };
  }

  // The world's counters so far; a session whose graph came from a dump and never opened its world has spent nothing.
  #cost(): LensCost {
    return this.#world === null ? NO_COST : costOf(this.#world);
  }

  #profileReport(measures: BuildMeasures): GraphProfileReport | null {
    const world = this.#world;
    const { cpu, gc } = this.#watch.finish();
    return (
      this.#profile?.report(measures, world === null ? null : { stats: world.stats, timing: world.timing() }, {
        compilers: this.#compilers,
        nodeHeap: this.#nodeHeap,
        nodeCpu: cpu,
        gc,
      }) ?? null
    );
  }

  // The plan's walks over the merged program's files, for a run that builds no graph for them to ride.
  #walkAlone(world: NativeWorld): void {
    if (this.#walks.length === 0) {
      return;
    }
    const visitors = this.#walks.map((walk) => walk.begin(this, world));
    this.time("walk", () =>
      walkVisitors(
        world.files.map((source) => ({ file: world.fileOfSource(source), source })),
        visitors,
      ),
    );
  }

  #read(path: string): GraphSource {
    const { graph, stamp } = readDump(path, this.#sites);
    if (this.#walks.length > 0) {
      this.#walkAlone(this.world());
    }
    this.#log(`answers come from a dump built at ${stamp.builtAt} from ${stamp.head ?? "no git checkout"}`);
    return { graph, why: [], dumped: null, from: stamp };
  }

  async #build(): Promise<GraphSource> {
    const options = this.#options;
    const heap = await this.#startHeap();
    const roots = this.#profile === null ? await loadRoots(this.#root) : await this.#profile.timeAsync("open", () => loadRoots(this.#root));
    const world = this.world();
    const { graph, why } = this.#within(BUILD_STEP, () =>
      buildGraph(this.#root, world, roots, {
        options,
        log: this.#log,
        profile: this.#profile,
        phase: (phase, work) => this.phase(phase, work),
        ...this.#sites,
        // the build's data-* reads come from the DOM hook walk, which rides the build whether or not the dom lens is asked
        attributes: () => attributeReads(DOM_WALK.read(this)),
        visitors: [...new Set([...this.#walks, DOM_WALK])].map((walk) => walk.begin(this, world)),
      }),
    );
    await this.#saveHeap(heap, world);
    const dumped = options.dump === null ? null : writeDump(options.dump, this.#root, graph, { at: new Date(), sites: this.#sites });
    return { graph, why, dumped, from: null };
  }

  // Starts Node's heap sampling when the run profiles the heap, and names the folder its profiles go to.
  async #startHeap(): Promise<string | null> {
    const options = this.#options;
    const heap = options.profile !== null && profiling(options, "heap") ? options.profile.dir : null;
    if (heap !== null) {
      this.#inspector = new InspectorSession();
      this.#inspector.connect();
      await this.#inspector.post("HeapProfiler.startSampling", { samplingInterval: NODE_HEAP_INTERVAL });
    }
    return heap;
  }

  async #saveHeap(heap: string | null, world: NativeWorld): Promise<void> {
    if (heap === null) {
      return;
    }
    mkdirSync(heap, { recursive: true });
    const path = String(world.debug.saveHeapProfile(heap));
    this.#compilers.push({ kind: "heap", path, summary: readPprof(path, HEAP_SAMPLES) });
    this.#nodeHeap = await this.#saveNodeHeap(heap);
  }

  // Node's live heap by allocating function, saved as a .heapprofile DevTools opens.
  async #saveNodeHeap(dir: string): Promise<NodeHeapProfile | null> {
    if (this.#inspector === null) {
      return null;
    }
    const { profile } = await this.#inspector.post("HeapProfiler.stopSampling");
    this.#inspector.disconnect();
    this.#inspector = null;
    const path = join(dir, `node-heap-${String(process.pid)}-${String(Math.round(performance.now()))}.heapprofile`);
    writeFileSync(path, JSON.stringify(profile));
    return { path, summary: summarizeNodeHeap(profile, this.#root) };
  }

  // The compiler's CPU profile so far, for a SIGUSR2: stopped and kept like the final one, then started again, so the
  // session's own stop finds it running.
  #cpuSoFar(): string | null {
    const world = this.#world;
    const dir = this.#options.profile?.dir;
    if (dir === undefined || world === null || !profiling(this.#options, "cpu") || this.#cpuStopped) {
      return null;
    }
    this.#stopCpu();
    this.#cpuStopped = false;
    world.debug.startCPUProfile(dir);
    return this.#compilers.at(-1)?.path ?? null;
  }

  #stopCpu(): void {
    if (profiling(this.#options, "cpu") && this.#world !== null && !this.#cpuStopped) {
      this.#cpuStopped = true;
      const path = String(this.#world.debug.stopCPUProfile());
      this.#compilers.push({ kind: "cpu", path, summary: readPprof(path, CPU_SAMPLES) });
    }
  }

  // A compiler process that already exited cannot take the releases its leases and snapshots send (EPIPE), so disposing
  // its world throws; thrown out of `using`, that failure would bury the run's own error as a SuppressedError.
  /** Dispose, then wait until every compiler the session started is reaped, so none outlives it as a defunct child. */
  async [Symbol.asyncDispose](): Promise<void> {
    this[Symbol.dispose]();
    await this.#compilerWatch.reaped(this.#log);
  }

  [Symbol.dispose](): void {
    this.#watch[Symbol.dispose]();
    this.#compilerWatch[Symbol.dispose]();
    this.#inspector?.disconnect();
    try {
      this.#world?.[Symbol.dispose]();
    } catch (error) {
      this.#log(`the compiler session did not dispose cleanly: ${errorMessage(error)}`);
    }
  }
}

type SitePlan = KeptSites;

// What a session builds under: its options, the role sites it keeps and the walks its lenses ride.
interface SessionPlan extends SitePlan {
  readonly options: GraphOptions;
  readonly walks?: readonly AnyWalk[];
}

// Only a verb that reads role sites keeps any, and only one that judges what a home declares names that home.
const NO_SITES: SitePlan = { siteFiles: [], memberSites: false, declaringHomes: [] };
// The member scan's sort and literal search read each reported member's own sites.
const MEMBER_SITES: SitePlan = { ...NO_SITES, memberSites: true };

async function session<T>(root: string, log: GraphLog, plan: SessionPlan, use: (work: SessionWork) => T | Promise<T>): Promise<WithSession<T>> {
  await using running = new Session(root, log, plan);
  return await running.run(use);
}

/** What a session that reads the merged program alone takes: the profile, and the heartbeat when not the default. */
export type WorldOptions = Pick<GraphOptions, "profile"> & Partial<Pick<GraphOptions, "heartbeatMs" | "askOrder">>;

// A session for a verb that reads the merged program alone. Only the profile and the heartbeat apply: no walk is
// narrowed, ablated, dumped or asked why.
async function worldSession<T>(
  root: string,
  log: GraphLog,
  { profile, heartbeatMs = FRESH_BUILD.heartbeatMs, askOrder = FRESH_BUILD.askOrder, walks = [] }: WorldOptions & { readonly walks?: readonly AnyWalk[] },
  use: (work: WorldWork) => T | Promise<T>,
): Promise<WithSession<T>> {
  await using running = new Session(root, log, { options: { ...FRESH_BUILD, profile, heartbeatMs, askOrder }, ...NO_SITES, walks });
  return await running.runOnWorld(use);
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

// What the member scan judges by: the review rulings, the prefixes the run reports, and the run's one plugin read,
// which its literal search reads, else its own.
interface MemberJudgingPlan {
  readonly rulings: MemberRulings;
  readonly scope: WalkScope;
  readonly plugins?: () => PluginSources;
}

// The member scan in one batch of its own.
const scanOf = (root: string, work: SessionWork, judging: MemberJudgingPlan): GraphScan =>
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

// One lens over its own session: a build that keeps its sites, or the merged program alone.
function lensSession<L extends LensName>(name: L, ask: LensAsk, options: GraphOptions): Promise<WithSession<LensReports[L]>> {
  const lens: Lens<LensReports[L]> = LENS[name];
  const context = contextOf(ask);
  if (!lens.graph) {
    return worldSession(
      ask.root,
      ask.log,
      { profile: options.profile, heartbeatMs: options.heartbeatMs, askOrder: options.askOrder, walks: lens.walks ?? [] },
      (work) => work.scan(name, async () => await computed(lens, work, context)),
    );
  }
  return session(ask.root, ask.log, { options, ...lens.sites, walks: lens.walks ?? [] }, (work) =>
    work.scan(
      name,
      async () => await computed(lens, lensWork(ask.root, work, { rulings: { ledger: ask.ledger }, scope: options.files, plugins: context.plugins }), context),
    ),
  );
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
const shareCost = ({ steps, requests, sent, memoHits, ms }: ShareCost): LensCost => ({ batches: 1, rounds: steps, sent, memoHits, ms, requests });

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
    return worldSession(ask.root, ask.log, { profile: built.profile, heartbeatMs: built.heartbeatMs, walks }, (work) => lensesOver(asked, work, null, context));
  }
  return session(ask.root, ask.log, { options: built, ...sitesOf(lenses), walks }, (work) =>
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
      // each lens's setup, a resolver or a pre-read, runs as its generator is made, before the shared batch starts
      const { results, costs } = work.time("analyse", () =>
        work.world().batchShares(
          stepped.flatMap((name) => lensSteps(name, work, shared, context) ?? []),
          LENS_ANSWERS,
        ),
      );
      for (const [at, name] of stepped.entries()) {
        const cost = costs[at];
        Object.assign(reports, { [name]: results[at] });
        lensTimes[name] = cost?.ms ?? 0;
        lensStats[name] = cost === undefined ? NO_COST : shareCost(cost);
      }
      return Promise.resolve();
    });
  }
  return { reports, lensTimes, buildStats, lensStats, lensesStats: costSince(buildStats, costOf(work.world())) };
}

/** Build and analyse the graph of the tree at `root`, its member rows split by `rulings`. */
export function scanGraph(
  root: string,
  log: GraphLog,
  options: GraphOptions = FRESH_BUILD,
  rulings: MemberRulings = NO_RULINGS,
): Promise<WithSession<GraphScan>> {
  return session(root, log, { options, ...MEMBER_SITES }, (work) => scanOf(root, work, { rulings, scope: options.files }));
}

/** Build and analyse the graph, then check an even sample of one member bucket against find-references. */
export function verifyGraph(
  root: string,
  check: { readonly bucket: MemberBucket; readonly sample: number | null },
  log: GraphLog,
  options: GraphOptions = FRESH_BUILD,
): Promise<WithSession<{ readonly scan: GraphScan; readonly verification: GraphVerification }>> {
  const { bucket, sample } = check;
  return session(root, log, { options, ...MEMBER_SITES }, (work) => {
    const scan = scanOf(root, work, { rulings: NO_RULINGS, scope: options.files });
    const findings = scan.analysis[bucket];
    const chains = tracing(options, "verify-chain") !== undefined;
    const entries = work.time("verify", () => verifyFindings(work.world(), evenSample(findings, sample), chains));
    return { scan, verification: { bucket, total: findings.length, entries } };
  });
}

/** Answer one query for each name, over a fresh build or a dump. */
export function queryGraph(
  root: string,
  ask: { readonly query: Query; readonly names: readonly string[] },
  log: GraphLog,
  options: GraphOptions = FRESH_BUILD,
): Promise<WithSession<{ readonly answers: readonly QueryAnswer[] }>> {
  return session(root, log, { options, ...NO_SITES }, ({ graph, time }) => ({
    answers: time("analyse", () => new GraphQueries(graph).answer(ask.query, ask.names)),
  }));
}

/** Build the graph, then report the custom properties nothing reads. */
export function cssGraph(root: string, log: GraphLog, options: GraphOptions = FRESH_BUILD): Promise<WithSession<CssReport>> {
  return lensSession("css", { root, ledger: [], log }, options);
}

/** Build the graph, then report the error and refusal codes nothing throws or no client branch names. */
export function codesGraph(root: string, judging: CodesJudging, log: GraphLog, options: GraphOptions = FRESH_BUILD): Promise<WithSession<CodesReport>> {
  return lensSession("codes", { root, ledger: judging.ledger, log }, options);
}

/** Report the class and data-* hooks with no partner over the merged program's source; no graph is built. */
export function domGraph(root: string, log: GraphLog, options: WorldOptions = FRESH_BUILD): Promise<WithSession<DomReport>> {
  return lensSession("dom", { root, ledger: [], log }, { ...FRESH_BUILD, ...options });
}

/** Build and analyse the graph, then delete each finding of the named buckets in a throwaway snapshot, and with
 *  `control` run the unused-diagnostics control (./trial.ts); `limit` takes an even sample of the findings instead of
 *  all of them, `verdicts` keeps only the member findings the judge sorted to one of them (the build then keeps member
 *  sites, which the sort reads) and `ledger` keeps each trial as it lands and skips the ones an earlier run kept. */
export function trialGraph(
  root: string,
  ask: {
    readonly buckets: readonly TrialBucket[];
    readonly limit: number | null;
    readonly verdicts?: readonly Verdict[];
    readonly ledger?: TrialLedger;
    /** Run the unused-diagnostics control beside the trials. */
    readonly control?: boolean;
  },
  log: GraphLog,
  options: GraphOptions = FRESH_BUILD,
): Promise<WithSession<TrialReport>> {
  const verdicts = ask.verdicts ?? [];
  return session(root, log, { options, ...(verdicts.length === 0 ? NO_SITES : MEMBER_SITES) }, (work) => {
    const analysis = work.time("analyse", () => analyse(work.graph));
    return runTrials(
      work.graph,
      work.world(),
      {
        root,
        analysis,
        buckets: ask.buckets,
        limit: ask.limit,
        verdicts,
        control: ask.control === true,
        ...(ask.ledger === undefined ? {} : { ledger: ask.ledger }),
      },
      log,
    );
  });
}

/** Build and analyse the graph with every product member's role sites kept, or read a dump that kept them, then count
 *  the compiler's references to each product member, or to an even sample of them, by the context each sits in and the
 *  role the graph gave it (./census.ts). */
export function censusGraph(
  root: string,
  ask: { readonly sample: number | null },
  log: GraphLog,
  options: GraphOptions = FRESH_BUILD,
): Promise<WithSession<CensusReport>> {
  return session(root, log, { options, ...MEMBER_SITES }, (work) => {
    const analysis = work.time("analyse", () => analyse(work.graph, work.carried));
    return work.time("verify", () => censusPass(work.graph, work.world(), { analysis, sample: ask.sample }, log));
  });
}

/** Check a deletion branch, then resolve every receiver site of a key it removes over the session's merged program; no
 *  graph is built. A branch that removes no key opens no session.
 *  @throws When `head` is not the clean checked-out commit. */
export async function removedKeysGraph(
  options: RemovedKeysOptions,
  log: GraphLog,
): Promise<RemovedKeysReport & { readonly session: GraphSessionReport | null }> {
  const plan = removedKeysPlan(options);
  if (plan.removed.size === 0) {
    return { ...nothingRemoved(plan), session: null };
  }
  return await worldSession(options.root, log, FRESH_BUILD, ({ world, time }) => time("analyse", () => removedKeysPass(world(), plan)));
}

/** Plan the sites of each asked symbol and type over the session's merged program (./site-plan.ts); no graph is built. */
export function sitesGraph(root: string, ask: SitesAsk, log: GraphLog, options: WorldOptions = FRESH_BUILD): Promise<WithSession<SitesReport>> {
  return worldSession(
    root,
    log,
    options,
    async ({ world, time }) =>
      await withProvenance(
        world(),
        time("analyse", () => sitesPass(world(), ask)),
        ask,
      ),
  );
}

/** Build the graph, or read it from `options.from`, then plan the sites of each asked symbol and type with the
 *  declarations the graph ties each to (./coupled.ts). The closure reads relations across the whole tree, so the build
 *  walks all of it. */
export function coupledSitesGraph(
  root: string,
  ask: SitesAsk,
  log: GraphLog,
  options: WorldOptions & Partial<Pick<GraphOptions, "from">> = FRESH_BUILD,
): Promise<WithSession<SitesReport>> {
  return session(root, log, { options: { ...FRESH_BUILD, ...options }, ...NO_SITES }, ({ graph, world, time }) =>
    withProvenance(
      world(),
      time("analyse", () => sitesPass(world(), ask, graph.facts)),
      ask,
    ),
  );
}
