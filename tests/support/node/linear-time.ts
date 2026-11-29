// Reads a subject's growth between two input sizes, in the CPU time the process spent. A wall-clock budget fails under
// V8 coverage or a busy box, and a quadratic path can hide below it. Coverage slows both sizes alike, which cancels in
// the ratio, and CPU time does not grow when another process takes the core.

import process from "node:process";

// The input grows by this factor: linear code runs about this much slower, a quadratic path its square.
const LINEAR_SCALE = 4;

// The slowdown a linear subject may show for that growth: the midpoint, in log terms, between linear and quadratic.
const LINEAR_SLOWDOWN_LIMIT = 8;

// A size too fast to time reads as noise, so the small run counts for at least this long.
const BASE_FLOOR_MS = 5;

// Both sizes keep their cheapest sample, which drops a garbage-collection burst.
const SAMPLES = 3;

const MICROSECONDS_PER_MS = 1000;

export interface LinearTimeRead {
  readonly baseMs: number;
  readonly largeMs: number;
  /** The most CPU time the large run may take: the slowdown limit over the small run. */
  readonly allowedMs: number;
}

function cpuMs(run: (body: string) => void, body: string): number {
  const started = process.cpuUsage();
  run(body);
  const spent = process.cpuUsage(started);
  return (spent.user + spent.system) / MICROSECONDS_PER_MS;
}

/**
 * Runs `run` over `build(units / LINEAR_SCALE)` and `build(units)`, interleaved so a load shift hits both.
 * @param build - the input at a given size; its length must grow with `units`
 * @param units - the large size
 */
export function readLinearTime(build: (units: number) => string, run: (body: string) => void, units: number): LinearTimeRead {
  const base = build(Math.floor(units / LINEAR_SCALE));
  const large = build(units);
  let baseMs = Number.POSITIVE_INFINITY;
  let largeMs = Number.POSITIVE_INFINITY;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    baseMs = Math.min(baseMs, cpuMs(run, base));
    largeMs = Math.min(largeMs, cpuMs(run, large));
  }
  return { baseMs, largeMs, allowedMs: Math.max(baseMs, BASE_FLOOR_MS) * LINEAR_SLOWDOWN_LIMIT };
}
