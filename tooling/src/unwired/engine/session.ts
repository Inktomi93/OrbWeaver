// One graph session: the roots, the merged program and the build (or a dump's graph), then the verb's work over it.
// Every result carries what the session ran under, so a filtered, ablated or dumped run is never read as a
// whole-tree report. A session over the merged program alone loads no roots and builds no graph.
//
// A session watches every compiler process its worlds start (./native.ts COMPILER_CHANNEL). When the run fails and a
// compiler had ended on its own, never closed by its world, the session logs its exit code or signal, when the run
// failed and the step it was in, so a compiler death is never only a dead pipe.

import { mkdirSync, writeFileSync } from "node:fs";
import { Session as InspectorSession } from "node:inspector/promises";
import { join } from "node:path";
import process from "node:process";
import { errorMessage } from "@orb/kit/error-message";
import type { Graph } from "./build.ts";
import { buildGraph, openGraphWorld } from "./build.ts";
import { CompilerWatch } from "./compiler-watch.ts";
import type { DumpStamp, KeptSites } from "./dump.ts";
import { readDump, writeDump } from "./dump.ts";
import type { WalkScope } from "./files-scope.ts";
import type { LostBreakdown } from "./lost.ts";
import { explainLost } from "./lost.ts";
import type { NativeWorld, WorldStats } from "./native.ts";
import type { Ablation, AskOrder, GraphLog, GraphOptions } from "./options.ts";
import { FRESH_BUILD, profiling } from "./options.ts";
import { readPprof } from "./pprof.ts";
import type { BuildMeasures, CompilerProfile, GraphProfileReport, NodeHeapProfile, ProfilePhase } from "./profile.ts";
import { GraphProfile, summarizeNodeHeap } from "./profile.ts";
import type { CarrySink, CarryStep } from "./roles.ts";
import { loadRoots } from "./roots.ts";
import { productReader } from "./state.ts";
import type { AnyWalk, LensWalk } from "./walk.ts";
import { walkVisitors } from "./walk.ts";
import type { ScanRecord } from "./watch.ts";
import { armHeapSnapshot, MEMORY_AT_FAILURE, memoryText, RunWatch } from "./watch.ts";
import type { WhyEntry } from "./why.ts";
import { carriedEntries } from "./why.ts";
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

export const NO_COST: LensCost = { batches: 0, rounds: 0, sent: 0, memoHits: 0, ms: 0, requests: 0 };

export const costOf = (world: NativeWorld): LensCost => ({ ...world.stats, requests: world.timing().requestCount });

// The world's cost between two readings of its counters.
export const costSince = (before: LensCost, after: LensCost): LensCost => ({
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
export interface SessionWork {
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
export type WorldWork = Pick<SessionWork, "world" | "time" | "walked" | "scan">;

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
    // Writing a snapshot of a heap near its limit takes about that heap again in memory, so a run near a 17 GB limit
    // nearly took the box down: only a run that asked for the heap profile pays it.
    if (profiling(options, "heap")) {
      armHeapSnapshot();
    }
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

  async run<T>(hooks: BuildHooks, use: (work: SessionWork) => T | Promise<T>): Promise<WithSession<T>> {
    return await this.#guarded(() => this.#run(hooks, use));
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

  async #run<T>(hooks: BuildHooks, use: (work: SessionWork) => T | Promise<T>): Promise<WithSession<T>> {
    const options = this.#options;
    const source = options.from === null ? await this.scan(BUILD_STEP, () => this.#build(hooks)) : this.#read(options.from);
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

  async #build(hooks: BuildHooks): Promise<GraphSource> {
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
        attributes: () => hooks.attributes(this),
        visitors: [...new Set([...this.#walks, hooks.walk])].map((walk) => walk.begin(this, world)),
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

/** Which role sites a session's build keeps. */
export type SitePlan = KeptSites;

/** What a session builds under: its options, the role sites it keeps and the walks its lenses ride. */
export interface SessionPlan extends SitePlan {
  readonly options: GraphOptions;
  readonly walks?: readonly AnyWalk[];
}

/** The walk every build rides, and the data-* names a counted reader reads by attribute name, from what it collected.
 *  @remarks The DOM hook walk is a scan's; its caller hands it in, so the engine reads no scan. */
export interface BuildHooks {
  readonly walk: AnyWalk;
  readonly attributes: (run: object) => (name: string) => boolean;
}

/** Only a verb that reads role sites keeps any, and only one that judges what a home declares names that home. */
export const NO_SITES: SitePlan = { siteFiles: [], memberSites: false, declaringHomes: [] };
/** The member scan's sort and literal search read each reported member's own sites. */
export const MEMBER_SITES: SitePlan = { ...NO_SITES, memberSites: true };

/** Build the graph under `plan`, or read it from a dump, then run `use` over it. */
export async function session<T>(
  root: string,
  log: GraphLog,
  { hooks, ...plan }: SessionPlan & { readonly hooks: BuildHooks },
  use: (work: SessionWork) => T | Promise<T>,
): Promise<WithSession<T>> {
  await using running = new Session(root, log, plan);
  return await running.run(hooks, use);
}

/** What a session that reads the merged program alone takes: the profile, and the heartbeat when not the default. */
export type WorldOptions = Pick<GraphOptions, "profile"> & Partial<Pick<GraphOptions, "heartbeatMs" | "askOrder">>;

/** A session for a verb that reads the merged program alone. Only the profile and the heartbeat apply: no walk is
 *  narrowed, ablated, dumped or asked why. */
export async function worldSession<T>(
  root: string,
  log: GraphLog,
  { profile, heartbeatMs = FRESH_BUILD.heartbeatMs, askOrder = FRESH_BUILD.askOrder, walks = [] }: WorldOptions & { readonly walks?: readonly AnyWalk[] },
  use: (work: WorldWork) => T | Promise<T>,
): Promise<WithSession<T>> {
  await using running = new Session(root, log, { options: { ...FRESH_BUILD, profile, heartbeatMs, askOrder }, ...NO_SITES, walks });
  return await running.runOnWorld(use);
}
