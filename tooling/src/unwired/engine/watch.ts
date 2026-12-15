// What a graph session says while it runs: a line as each phase and scan starts and ends, with wall time and memory, a
// heartbeat while one runs (`--heartbeat`), Node's CPU profile kept on disk as the run goes, and the collector's
// passes. A scan is one lens's work over the session.
//
// Node runs no timer and no signal handler during a synchronous stretch, and the compiler API is synchronous, so a
// whole world batch is one such stretch. The heartbeat therefore also rides the world's rounds (NativeWorld.onTick), and
// the CPU profile is written at every heartbeat: a run killed in any way leaves the newest part on disk, beside a summary
// of every part so far. Each part is folded into that summary as it is written, so the disk holds one part, never the
// run's history. A part and the summary are written beside their path and renamed over it, so a kill mid-write leaves
// the one before.
//
// Off-heap memory (Node's `external`, which counts every ArrayBuffer and Buffer too) stays outside the heap limit, so a
// run that grows it dies without a heap snapshot: the watch names it beside rss and heap, and warns once it is most of
// rss. The collector's share of each beat comes from a GCProfiler, which records inside a synchronous stretch where a
// perf_hooks observer would deliver nothing until the stretch ends.
//
// Under a heap profile, Node's live heap is sampled for the whole session and written over one file at each phase end,
// at the run's end, and once the heap passes HEAP_HIGH_SHARE of its limit, at that crossing and at every beat after it:
// a run that dies out of memory leaves the profile from just before. An inspector session on the main thread answers
// synchronously, so the write works inside a synchronous batch, riding its rounds as the heartbeat does.
//
// Only SIGUSR2 has a listener: it writes the profiles so far and a diagnostic report when the event loop next turns. A
// SIGTERM or SIGINT listener would wait for that turn, up to a whole synchronous phase, and could lose the signal; with
// none, a kill ends the run at once, and `--trace-sigint` prints the interrupted stack.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import type { HeapProfiler } from "node:inspector";
import { Session as InspectorSession } from "node:inspector";
import { join } from "node:path";
import { eventLoopUtilization } from "node:perf_hooks";
import process from "node:process";
import type { SyncCPUProfileHandle } from "node:v8";
import { GCProfiler, getHeapStatistics, setHeapSnapshotNearHeapLimit, startCpuProfile } from "node:v8";
import type { ProgramStatisticsResponse, TimingAccumulators } from "@typescript/native/sync";
import { z } from "zod";
import type { NativeWorld } from "./native.ts";
import { NO_TIMING } from "./native.ts";
import type { GraphLog } from "./options.ts";

/** The word every line of the watch starts with, so a reader can tell them from the run's own lines. */
export const WATCH = "watch";

/** What a failed session's line of Node's memory then opens with: rss, heap and the off-heap split ({@link memoryText}). */
export const MEMORY_AT_FAILURE = "node memory at failure: ";

/** The heartbeat field that names the passes open now, outermost first. */
export const OPEN_PASSES = "pass";
/** What joins an open pass to the pass inside it on a watch line. */
export const PASS_JOIN = ">";

/** The compiler's totals over one span: its requests, server time and bytes, and the syntax nodes it handed over. */
export interface CompilerSpan {
  readonly requests: number;
  readonly serverMs: number;
  readonly bytesSent: number;
  readonly bytesReceived: number;
  readonly nodesMaterialized: number;
  readonly nodesFetched: number;
}

/** What one scan cost: its wall time, the steps its passes counted, the world's requests and the compiler's totals. */
export interface ScanRecord {
  readonly name: string;
  readonly ms: number;
  /** Each counter a pass registered on the world ({@link NativeWorld.gauges}), as its rise over the scan. */
  readonly steps: Readonly<Record<string, number>>;
  readonly rounds: number;
  readonly sent: number;
  readonly compilerMs: number;
  /** Null when the session does not profile: the compiler keeps no totals then. */
  readonly compiler: CompilerSpan | null;
}

/** Node's CPU profile: the newest part on disk, how many parts the run wrote, and the functions by own samples over
 *  every part. */
export interface NodeCpuProfile {
  readonly path: string;
  readonly parts: number;
  readonly samples: number;
  readonly top: readonly { readonly name: string; readonly samples: number }[];
}

/** The collector's passes over the run, by kind, and their total cost. */
export interface GcRecord {
  readonly path: string;
  readonly passes: Readonly<Record<string, number>>;
  readonly ms: number;
}

/** Node's sampled live heap as written: its file, and the profile itself. */
export interface NodeHeapPart {
  readonly path: string;
  readonly profile: HeapProfiler.SamplingHeapProfile;
}

/** Where a heap-profiled run writes Node's heap profile, and the lines that summarize a written profile. */
export interface HeapPlan {
  readonly dir: string;
  readonly lines: (part: NodeHeapPart) => readonly string[];
}

// Where the watch writes: Node's CPU profile parts, its heap profile and the collector record under a profiled run, the
// diagnostic report a SIGUSR2 asks for; how often it beats; and how the session hands over the compiler's CPU profile
// so far, written and restarted (null when none runs), since the session owns that profile's start and stop.
export interface WatchPlan {
  readonly cpuDir: string | null;
  readonly heap: HeapPlan | null;
  readonly gcDir: string | null;
  readonly reportDir: string;
  readonly heartbeatMs: number;
  readonly compilerCpu: () => string | null;
}

const MB = 1e6;
const SECOND = 1000;
const PERCENT = 100;
// Node's CPU profile functions a summary keeps.
const CPU_TOP = 30;
const USR2 = "SIGUSR2";
const WRITING = ".writing";

/** The share of the heap limit past which a heap-profiled run writes Node's heap profile at every beat. */
export const HEAP_HIGH_SHARE = 0.85;
/** The word a watch line opens with after {@link WATCH} when the heap first passed {@link HEAP_HIGH_SHARE} of its limit. */
export const HEAP_HIGH_WARNING = "heap-high";
// Bytes between two samples of Node's heap: V8's default, cheap enough to stay on for a whole run.
const NODE_HEAP_INTERVAL = 32_768;

/** The share of rss off-heap memory passes before the watch warns. */
export const OFF_HEAP_WARN_SHARE = 0.5;
/** How many heartbeat intervals one beat's span passes before the watch calls it a stall. */
export const STALL_INTERVALS = 3;
/** The word a watch line opens with after {@link WATCH} when off-heap memory passed {@link OFF_HEAP_WARN_SHARE} of rss. */
export const OFF_HEAP_WARNING = "off-heap";
/** The word a watch line opens with after {@link WATCH} when a beat's span passed {@link STALL_INTERVALS} intervals. */
export const STALL_WARNING = "stall";

const megabytes = (bytes: number): string => `${String(Math.round(bytes / MB))}MB`;
const seconds = (ms: number): string => `${(ms / SECOND).toFixed(1)}s`;
// the profiler reports each pass's cost in microseconds
const MICROS = 1000;

/** Node's memory now as a line's fields: rss, heap used against its limit, and the off-heap `external` with its
 *  ArrayBuffer part. */
export function memoryText({ rss, external, arrayBuffers }: NodeJS.MemoryUsage = process.memoryUsage()): string {
  const heap = getHeapStatistics();
  return `rss=${megabytes(rss)} heap=${megabytes(heap.used_heap_size)}/${megabytes(heap.heap_size_limit)} external=${megabytes(external)} array-buffers=${megabytes(arrayBuffers)}`;
}

function compilerSpan(after: TimingAccumulators, before: TimingAccumulators): CompilerSpan {
  return {
    requests: after.requestCount - before.requestCount,
    serverMs: after.serverTimeMs - before.serverTimeMs,
    bytesSent: after.bytesSent - before.bytesSent,
    bytesReceived: after.bytesReceived - before.bytesReceived,
    nodesMaterialized: after.nodesMaterialized - before.nodesMaterialized,
    nodesFetched: after.nodesFetched - before.nodesFetched,
  };
}

const spanText = (span: CompilerSpan): string =>
  `compiler requests=${String(span.requests)} server=${seconds(span.serverMs)} sent=${megabytes(span.bytesSent)} received=${megabytes(span.bytesReceived)} nodes materialized=${String(span.nodesMaterialized)}/${String(span.nodesFetched)} fetched`;

const statisticsText = (stats: ProgramStatisticsResponse): string =>
  `program nodes=${String(stats.nodeCount)} symbols=${String(stats.symbolCount)} types=${String(stats.typeCount)} instantiations=${String(stats.instantiationCount)} relations=${JSON.stringify(stats.relationCacheSizes)}`;

// A span's start: its clock, the world's counters and the compiler's totals then.
interface Mark {
  readonly name: string;
  readonly began: number;
  readonly gauges: ReadonlyMap<string, number>;
  readonly rounds: number;
  readonly sent: number;
  readonly compilerMs: number;
  readonly timing: TimingAccumulators | null;
}

// The fields of a V8 CPU profile the summary reads.
const CpuProfileShape = z
  .object({
    nodes: z.array(
      z
        .object({
          callFrame: z.object({ functionName: z.string(), url: z.string(), lineNumber: z.number() }).strip(),
          hitCount: z.number().optional(),
        })
        .strip(),
    ),
  })
  .strip();

/** One session's live lines, heartbeat, Node CPU profile and collector record. */
export class RunWatch implements Disposable {
  readonly #log: GraphLog;
  readonly #plan: WatchPlan;
  readonly #every: number;
  readonly #phases: Mark[] = [];
  readonly #scans: Mark[] = [];
  readonly #records: ScanRecord[] = [];
  #world: NativeWorld | null = null;
  #due: number;
  #lastBeat: number;
  #lastCompilerMs = 0;
  #finished: { readonly cpu: NodeCpuProfile | null; readonly heap: NodeHeapPart | null; readonly gc: GcRecord | null } | null = null;
  #loop = eventLoopUtilization();
  #cpu: SyncCPUProfileHandle | null = null;
  #cpuParts = 0;
  #cpuSamples = 0;
  readonly #cpuOwn = new Map<string, number>();
  readonly #gc: GCProfiler | null = null;
  // the collector's passes since the last beat
  readonly #beatGc = new GCProfiler();
  #offHeapWarned = false;
  #heap: InspectorSession | null = null;
  #heapHigh = false;
  readonly #timer: NodeJS.Timeout;
  readonly #onUsr2 = (): void => this.#signalled();
  readonly #notes = new Map<string, () => string>();

  constructor(log: GraphLog, plan: WatchPlan) {
    this.#log = log;
    this.#plan = plan;
    this.#every = plan.heartbeatMs;
    this.#lastBeat = performance.now();
    this.#due = this.#lastBeat + this.#every;
    this.#timer = setInterval(() => this.tick(), this.#every).unref();
    process.on(USR2, this.#onUsr2);
    this.#beatGc.start();
    if (plan.cpuDir !== null) {
      mkdirSync(plan.cpuDir, { recursive: true });
      this.#cpu = startCpuProfile();
    }
    if (plan.gcDir !== null) {
      this.#gc = new GCProfiler();
      this.#gc.start();
    }
    if (plan.heap !== null) {
      mkdirSync(plan.heap.dir, { recursive: true });
      this.#heap = new InspectorSession();
      this.#heap.connect();
      this.#heap.post("HeapProfiler.startSampling", { samplingInterval: NODE_HEAP_INTERVAL });
    }
  }

  // The memory fields of a line, and the one off-heap warning the first time external passes its share of rss.
  #memory(): string {
    const usage = process.memoryUsage();
    if (!this.#offHeapWarned && usage.external > OFF_HEAP_WARN_SHARE * usage.rss) {
      this.#offHeapWarned = true;
      this.#log(
        `${WATCH} ${OFF_HEAP_WARNING} external=${megabytes(usage.external)} is past ${String(OFF_HEAP_WARN_SHARE * PERCENT)}% of rss=${megabytes(usage.rss)}: buffers outside the heap limit, which no heap snapshot shows`,
      );
    }
    return memoryText(usage);
  }

  /** The world the session works on: its rounds drive the heartbeat, and its counters fill the lines. */
  attach(world: NativeWorld): void {
    this.#world = world;
    world.onTick = (): void => this.tick();
    world.onCleanupFailure = this.#log;
  }

  /** Show `read`'s text as `name` on every heartbeat, after the world's counters. */
  note(name: string, read: () => string): void {
    this.#notes.set(name, read);
  }

  /** Print `line` as a watch line now. */
  warn(line: string): void {
    this.#log(`${WATCH} ${line}`);
  }

  /** The scans finished so far, in the order they ran. */
  get scans(): readonly ScanRecord[] {
    return this.#records;
  }

  /** Run `work` as phase `name`: a start and an end line when it is no deeper than a phase inside a session step. */
  phase<T>(name: string, work: () => T, depth: number): T {
    const shown = depth <= 1;
    const mark = this.#mark(name);
    this.#phases.push(mark);
    if (shown) {
      this.#log(`${WATCH} phase ${name} start ${this.#memory()}`);
    }
    try {
      return work();
    } finally {
      this.#phases.pop();
      if (shown) {
        this.heapPart();
        this.#log(`${WATCH} phase ${name} end ${seconds(performance.now() - mark.began)} ${this.#memory()}${this.#compilerSince(mark, true)}`);
      }
    }
  }

  /** Run scan `name`, recording its wall time, steps and compiler totals. */
  async scan<T>(name: string, work: () => Promise<T>): Promise<T> {
    const mark = this.#mark(name);
    this.#scans.push(mark);
    this.#log(`${WATCH} scan ${name} start ${this.#memory()}`);
    try {
      return await work();
    } finally {
      this.#scans.pop();
      const record = this.#record(mark);
      this.#records.push(record);
      const steps = Object.entries(record.steps).map(([gauge, rise]) => ` ${gauge}=${String(rise)}`);
      this.#log(
        `${WATCH} scan ${name} end ${seconds(record.ms)} ${this.#memory()} rounds=${String(record.rounds)} sent=${String(record.sent)}${steps.join("")}${this.#compilerSince(mark, false)}`,
      );
    }
  }

  /** Beat when the heartbeat is due. Cheap enough for a world's rounds to call often. */
  tick(): void {
    const now = performance.now();
    // a read of the heap's size costs well under a microsecond, so every round may ask it
    if (this.#heap !== null && !this.#heapHigh) {
      this.#checkHeap();
    }
    if (now < this.#due || (this.#phases.length === 0 && this.#scans.length === 0)) {
      return;
    }
    this.#due = now + this.#every;
    this.#beat(now);
  }

  #beat(now: number): void {
    const world = this.#world;
    const loop = eventLoopUtilization(this.#loop);
    this.#loop = eventLoopUtilization();
    const span = now - this.#lastBeat;
    this.#lastBeat = now;
    const parts = [
      `heartbeat phase=${this.#phases.at(-1)?.name ?? "none"} scan=${this.#scans.at(-1)?.name ?? "none"} span=${seconds(span)}`,
      this.#memory(),
      `event-loop=${String(Math.round(loop.utilization * PERCENT))}%`,
      `gc=${String(Math.round((PERCENT * this.#gcSinceBeat()) / Math.max(span, 1)))}%`,
    ];
    if (world !== null) {
      const { rounds, sent, memoHits } = world.stats;
      // the share of the beat spent waiting on the compiler; the rest of a busy event loop is Node's own work
      const waited = world.compilerMs - this.#lastCompilerMs;
      this.#lastCompilerMs = world.compilerMs;
      parts.push(`compiler-wait=${String(Math.round((PERCENT * waited) / Math.max(span, 1)))}%`);
      parts.push(`rounds=${String(rounds)} sent=${String(sent)} memo-hits=${String(memoHits)}`);
      parts.push(...[...world.gauges].map(([name, read]) => `${name}=${String(read())}`));
      parts.push(...[...world.activity].map(([name, read]) => `${name}=${read()}`));
    }
    parts.push(...[...this.#notes].map(([name, read]) => `${name}=${read()}`));
    // the part is on disk before the line says the beat happened
    this.#cpuPart();
    if (this.#heapHigh) {
      this.heapPart();
    }
    this.#log(`${WATCH} ${parts.join(" ")}`);
    if (span > STALL_INTERVALS * this.#every) {
      const passes = world?.activity.get(OPEN_PASSES)?.() ?? "none";
      this.#log(
        `${WATCH} ${STALL_WARNING} span=${seconds(span)} is past ${String(STALL_INTERVALS)}x the ${seconds(this.#every)} heartbeat in phase=${this.#phases.at(-1)?.name ?? "none"} scan=${this.#scans.at(-1)?.name ?? "none"} ${OPEN_PASSES}=${passes}`,
      );
    }
  }

  // Milliseconds the collector spent since the last beat, the profiler restarted for the next.
  #gcSinceBeat(): number {
    const spent = this.#beatGc.stop().statistics.reduce((sum, { cost }) => sum + cost, 0);
    this.#beatGc.start();
    return spent / MICROS;
  }

  // The CPU profile so far: folded into the summary, written over the newest part, and a fresh profile started after it.
  #cpuPart(): NodeCpuProfile | null {
    const dir = this.#plan.cpuDir;
    if (this.#cpu === null || dir === null) {
      return null;
    }
    const text = cpuProfileText(this.#cpu.stop());
    this.#cpu = startCpuProfile();
    this.#fold(text);
    const path = join(dir, `node-cpu-${String(process.pid)}.cpuprofile`);
    writeWhole(path, text);
    const summary = this.#cpuSummary(path);
    writeWhole(join(dir, `node-cpu-${String(process.pid)}.summary.json`), JSON.stringify(summary));
    return summary;
  }

  #fold(text: string): void {
    const { nodes } = CpuProfileShape.parse(JSON.parse(text));
    for (const { callFrame, hitCount = 0 } of nodes) {
      const name = `${callFrame.functionName === "" ? "(anonymous)" : callFrame.functionName} ${callFrame.url}:${String(callFrame.lineNumber + 1)}`;
      this.#cpuOwn.set(name, (this.#cpuOwn.get(name) ?? 0) + hitCount);
      this.#cpuSamples += hitCount;
    }
    this.#cpuParts += 1;
  }

  #cpuSummary(path: string): NodeCpuProfile {
    const top = [...this.#cpuOwn]
      .map(([name, samples]) => ({ name, samples }))
      .toSorted((a, b) => b.samples - a.samples || a.name.localeCompare(b.name))
      .slice(0, CPU_TOP);
    return { path, parts: this.#cpuParts, samples: this.#cpuSamples, top };
  }

  // The first time the heap passes its share of the limit: the heap profile so far, written, and its top sites logged.
  #checkHeap(): void {
    const { used_heap_size: used, heap_size_limit: limit } = getHeapStatistics();
    if (used < HEAP_HIGH_SHARE * limit) {
      return;
    }
    this.#heapHigh = true;
    const part = this.heapPart();
    if (part === null || this.#plan.heap === null) {
      return;
    }
    this.#log(
      `${WATCH} ${HEAP_HIGH_WARNING} ${this.#memory()} is past ${String(HEAP_HIGH_SHARE * PERCENT)}% of the heap limit; node heap profile ${part.path}`,
    );
    for (const line of this.#plan.heap.lines(part)) {
      this.#log(`${WATCH} ${line}`);
    }
  }

  /** Node's sampled live heap so far, written over its one file; null when the run does not profile the heap. */
  heapPart(): NodeHeapPart | null {
    const heap = this.#heap;
    const dir = this.#plan.heap?.dir;
    if (heap === null || dir === undefined) {
      return null;
    }
    const answers: { readonly error: Error | null; readonly profile: HeapProfiler.SamplingHeapProfile }[] = [];
    heap.post("HeapProfiler.getSamplingProfile", (error, answer) => {
      answers.push({ error, profile: answer.profile });
    });
    const [answered] = answers;
    if (answered === undefined) {
      throw new Error("the inspector answered no heap profile synchronously");
    }
    if (answered.error !== null) {
      throw answered.error;
    }
    const { profile } = answered;
    const path = join(dir, `node-heap-${String(process.pid)}.heapprofile`);
    writeWhole(path, JSON.stringify(profile));
    return { path, profile };
  }

  #signalled(): void {
    this.#log(`${WATCH} ${USR2}: ${this.#phases.at(-1)?.name ?? "no phase"} in ${this.#scans.at(-1)?.name ?? "no scan"}, ${this.#memory()}`);
    this.#cpuPart();
    this.heapPart();
    const compiler = this.#plan.compilerCpu();
    if (compiler !== null) {
      this.#log(`${WATCH} compiler cpu profile so far: ${compiler}`);
    }
    mkdirSync(this.#plan.reportDir, { recursive: true });
    this.#log(`${WATCH} report written: ${process.report.writeReport(join(this.#plan.reportDir, `report-${String(process.pid)}-${String(Date.now())}.json`))}`);
  }

  #mark(name: string): Mark {
    const world = this.#world;
    return {
      name,
      began: performance.now(),
      gauges: new Map([...(world?.gauges ?? [])].map(([gauge, read]) => [gauge, read()])),
      rounds: world?.stats.rounds ?? 0,
      sent: world?.stats.sent ?? 0,
      compilerMs: world?.compilerMs ?? 0,
      timing: world?.timed === true ? world.timing() : null,
    };
  }

  #record(mark: Mark): ScanRecord {
    const world = this.#world;
    const timing = world?.timed === true ? world.timing() : null;
    return {
      name: mark.name,
      ms: performance.now() - mark.began,
      steps: Object.fromEntries([...(world?.gauges ?? [])].map(([gauge, read]) => [gauge, read() - (mark.gauges.get(gauge) ?? 0)])),
      rounds: (world?.stats.rounds ?? 0) - mark.rounds,
      sent: (world?.stats.sent ?? 0) - mark.sent,
      compilerMs: (world?.compilerMs ?? 0) - mark.compilerMs,
      compiler: timing === null ? null : compilerSpan(timing, mark.timing ?? NO_TIMING),
    };
  }

  // A profiled span's compiler totals, and for a phase the program's counts now.
  #compilerSince(mark: Mark, statistics: boolean): string {
    const world = this.#world;
    if (world?.timed !== true) {
      return "";
    }
    const span = ` ${spanText(compilerSpan(world.timing(), mark.timing ?? NO_TIMING))}`;
    return statistics ? `${span} ${statisticsText(world.statistics())}` : span;
  }

  /** End the watch: the CPU profile's last part and its summary, Node's heap profile, and the collector record. */
  finish(): { readonly cpu: NodeCpuProfile | null; readonly heap: NodeHeapPart | null; readonly gc: GcRecord | null } {
    if (this.#finished !== null) {
      return this.#finished;
    }
    const cpu = this.#cpuPart();
    this.#cpu?.[Symbol.dispose]();
    this.#cpu = null;
    const heap = this.heapPart();
    this.#stopHeap();
    this.#finished = { cpu, heap, gc: this.#gcRecord() };
    return this.#finished;
  }

  #stopHeap(): void {
    this.#heap?.post("HeapProfiler.stopSampling");
    this.#heap?.disconnect();
    this.#heap = null;
  }

  #gcRecord(): GcRecord | null {
    const dir = this.#plan.gcDir;
    const data = this.#gc?.stop();
    if (dir === null || data === undefined) {
      return null;
    }
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `node-gc-${String(process.pid)}.json`);
    writeWhole(path, JSON.stringify(data));
    const passes: Record<string, number> = {};
    let cost = 0;
    for (const { gcType, cost: spent } of data.statistics) {
      passes[gcType] = (passes[gcType] ?? 0) + 1;
      cost += spent;
    }
    return { path, passes, ms: cost / MICROS };
  }

  [Symbol.dispose](): void {
    clearInterval(this.#timer);
    process.off(USR2, this.#onUsr2);
    this.#stopHeap();
    this.#beatGc.stop();
    this.#cpu?.[Symbol.dispose]();
    if (this.#finished === null) {
      this.#gc?.stop();
    }
    if (this.#world !== null) {
      this.#world.onTick = null;
    }
  }
}

const DIAGNOSTIC_DIR = "--diagnostic-dir=";

/** Have Node write one heap snapshot as the heap nears its limit, into the `--diagnostic-dir` the run was started with,
 *  which this makes. A session arms it only under `--profile=heap`, before its build grows the heap. */
export function armHeapSnapshot(): void {
  const dir = process.execArgv.find((option) => option.startsWith(DIAGNOSTIC_DIR))?.slice(DIAGNOSTIC_DIR.length);
  if (dir !== undefined) {
    mkdirSync(dir, { recursive: true });
  }
  setHeapSnapshotNearHeapLimit(1);
}

// A regular expression's frame in a V8 CPU profile: V8 writes the expression's source into the function name verbatim,
// unescaped, so a backslash or a quote in it breaks the JSON.
const REGEXP_FRAME = /"functionName":"RegExp: (.*?)","lineNumber":/gsu;

// A CPU profile as V8 wrote it, made valid JSON: each regular expression's name written again as a JSON string.
function cpuProfileText(raw: string): string {
  return raw.replaceAll(REGEXP_FRAME, (_frame, source: string) => `"functionName":${JSON.stringify(`RegExp: ${source}`)},"lineNumber":`);
}

// Write `text` beside `path`, then rename it over `path`: a reader never sees half a file.
function writeWhole(path: string, text: string): void {
  writeFileSync(`${path}${WRITING}`, text);
  renameSync(`${path}${WRITING}`, path);
}
