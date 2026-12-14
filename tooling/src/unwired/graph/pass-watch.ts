// What each pass of a walk costs, summed over every chunk the walk runs it on: wall time, the world's rounds and
// requests, and under a profiled world the compiler's own totals. A walk's phase line says what the whole walk cost; this
// says which pass it went to.

import process from "node:process";
import type { TimingAccumulators } from "@typescript/native/sync";
import type { NativeWorld } from "../native.ts";
import { WATCH } from "./watch.ts";

/** One pass's totals over a walk. The compiler's fields stay zero unless the world was opened with timing. */
export interface PassCost {
  readonly name: string;
  readonly calls: number;
  readonly ms: number;
  readonly rounds: number;
  readonly sent: number;
  readonly memoHits: number;
  readonly compilerMs: number;
  /** Round trips the compiler's client counted: a batch's page, or a call outside any batch. */
  readonly requests: number;
  readonly serverMs: number;
  readonly bytesReceived: number;
  readonly nodesFetched: number;
  readonly nodesMaterialized: number;
}

const SECOND = 1000;
const MB = 1e6;

/** The process memory a pass end line names, in bytes. */
export interface PassMemory {
  readonly rss: number;
  readonly heap: number;
  readonly external: number;
  readonly arrayBuffers: number;
}

const MEMORY_FIELDS = ["rss", "heap", "external", "arrayBuffers"] as const satisfies readonly (keyof PassMemory)[];
// The watch-line spelling of each memory field.
const MEMORY_LABELS: Readonly<Record<keyof PassMemory, string>> = { rss: "rss", heap: "heap", external: "external", arrayBuffers: "array-buffers" };
/** The heartbeat field that names the passes open now, outermost first. */
export const OPEN_PASSES = "pass";
const PASS_JOIN = ">";
const NO_PASS = "none";

function memoryNow(): PassMemory {
  const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
  return { rss, heap: heapUsed, external, arrayBuffers };
}

// rounded before signing: a change under half a megabyte either way reads `+0`, never an unsigned `-0`
function signedMegabytes(bytes: number): string {
  const megabytes = Math.round(bytes / MB);
  return megabytes < 0 ? String(megabytes) : `+${String(megabytes)}`;
}

type Totals = { -readonly [K in keyof Omit<PassCost, "name" | "calls">]: number };

const NO_TOTALS: Readonly<Totals> = {
  ms: 0,
  rounds: 0,
  sent: 0,
  memoHits: 0,
  compilerMs: 0,
  requests: 0,
  serverMs: 0,
  bytesReceived: 0,
  nodesFetched: 0,
  nodesMaterialized: 0,
};

function totalsOf(world: NativeWorld): Totals {
  const { rounds, sent, memoHits } = world.stats;
  const timing: TimingAccumulators | null = world.timed ? world.timing() : null;
  return {
    ms: performance.now(),
    rounds,
    sent,
    memoHits,
    compilerMs: world.compilerMs,
    requests: timing?.requestCount ?? 0,
    serverMs: timing?.serverTimeMs ?? 0,
    bytesReceived: timing?.bytesReceived ?? 0,
    nodesFetched: timing?.nodesFetched ?? 0,
    nodesMaterialized: timing?.nodesMaterialized ?? 0,
  };
}

const KEYS: readonly (keyof Totals)[] = [
  "ms",
  "rounds",
  "sent",
  "memoHits",
  "compilerMs",
  "requests",
  "serverMs",
  "bytesReceived",
  "nodesFetched",
  "nodesMaterialized",
];

/** Each pass's cost over one walk, by pass name. */
export class PassSpans {
  readonly #world: () => NativeWorld;
  readonly #log: (line: string) => void;
  readonly #costs = new Map<string, { calls: number; totals: Totals }>();
  // The passes running now, outermost first: the heartbeat names them.
  readonly #open: string[] = [];

  /** `world` names the program a pass runs on now: a build walks more than one. `log` takes each outermost pass's end
   *  line as it ends, so a run killed mid-walk still shows what each finished pass cost. */
  constructor(world: () => NativeWorld, log: (line: string) => void) {
    this.#world = world;
    this.#log = log;
  }

  /** Run `work` as one call of pass `name`, adding its cost to the pass's totals. A pass inside another counts in both. */
  pass<T>(name: string, work: () => T): T {
    const world = this.#world();
    world.activity.set(OPEN_PASSES, () => (this.#open.length === 0 ? NO_PASS : this.#open.join(PASS_JOIN)));
    const outermost = this.#open.length === 0;
    const memory = outermost ? memoryNow() : null;
    const before = totalsOf(world);
    this.#open.push(name);
    try {
      return work();
    } finally {
      this.#open.pop();
      const after = totalsOf(this.#world());
      const entry = this.#costs.getOrInsertComputed(name, () => ({ calls: 0, totals: { ...NO_TOTALS } }));
      entry.calls += 1;
      for (const key of KEYS) {
        entry.totals[key] += after[key] - before[key];
      }
      if (memory !== null) {
        this.#log(this.#endLine(name, before, after, memory));
      }
    }
  }

  // One outermost pass call's end line: its rounds and requests, and the process memory now with its change over the
  // call, measured before the pass's answers are released.
  #endLine(name: string, before: Totals, after: Totals, memory: PassMemory): string {
    const now = memoryNow();
    const fields = MEMORY_FIELDS.map(
      (field) => `${MEMORY_LABELS[field]}=${String(Math.round(now[field] / MB))}MB(${signedMegabytes(now[field] - memory[field])})`,
    );
    return `${WATCH} pass-end ${name} wall=${((after.ms - before.ms) / SECOND).toFixed(1)}s rounds=${String(after.rounds - before.rounds)} sent=${String(after.sent - before.sent)} ${fields.join(" ")}`;
  }

  /** Every pass's totals, the costliest in rounds first. */
  costs(): readonly PassCost[] {
    return [...this.#costs]
      .map(([name, { calls, totals }]) => ({ name, calls, ...totals }))
      .toSorted((a, b) => b.rounds - a.rounds || b.ms - a.ms || a.name.localeCompare(b.name));
  }

  /** One watch line per pass, and the totals cleared for the next walk. */
  drain(): readonly string[] {
    const lines = this.costs().map(
      (cost) =>
        `${WATCH} pass ${cost.name} calls=${String(cost.calls)} wall=${(cost.ms / SECOND).toFixed(1)}s rounds=${String(cost.rounds)} sent=${String(cost.sent)} memo-hits=${String(cost.memoHits)} compiler-wait=${(cost.compilerMs / SECOND).toFixed(1)}s requests=${String(cost.requests)} server=${(cost.serverMs / SECOND).toFixed(1)}s received=${String(Math.round(cost.bytesReceived / MB))}MB nodes=${String(cost.nodesMaterialized)}/${String(cost.nodesFetched)}`,
    );
    this.#costs.clear();
    return lines;
  }
}
