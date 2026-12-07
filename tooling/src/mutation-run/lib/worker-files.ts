// The package source that runs inside a worker thread. Stryker's namespace, the coverage it collects and the switch that
// activates a mutant all live on the thread that loads the instrumented file, so a worker's own copy records nothing the
// runner reads: per-test coverage would call every mutant in these files uncovered, and none would ever run.
// A run that names one of the measured files below drops the dry run's coverage (every mutant runs against every named
// test) and mirrors the active mutant into the environment the worker inherits, where the instrumented header reads it
// (`tooling/src/floor/testing/stryker-worker-mutant.ts`). A worker the host starts with a fixed environment never sees
// the mutant, so its files are refused by name.

/** Each file a worker thread loads that inherits the host's environment, with why no main-thread run covers it. */
export const WORKER_THREAD_FILES = {
  "packages/inference/src/backends/local-light/model-worker.ts": "the local-light worker entry",
  "packages/inference/src/backends/local-light/model-cache.ts": "the model cache the local-light worker entry imports; no main-thread module does",
} as const satisfies Readonly<Record<string, string>>;

/** Each worker file whose host starts it with a fixed environment, so the active mutant cannot reach it. */
export const WORKER_REFUSED_FILES = {
  "packages/server/src/primitives/regex/compile-worker.ts": "the regex compile probe starts its worker with an empty environment",
  "packages/server/src/infra/acme/order-worker.ts": "the ACME order runner starts its worker with the server's child environment, not the test process's",
  "packages/server/src/infra/plugin-host/worker-runtime.ts": "the plugin broker starts its guest worker with a fixed environment, by design",
} as const satisfies Readonly<Record<string, string>>;

const MEASURED_PATHS: ReadonlySet<string> = new Set(Object.keys(WORKER_THREAD_FILES));
const REFUSED_REASONS: ReadonlyMap<string, string> = new Map(Object.entries(WORKER_REFUSED_FILES));

/** The named files that run inside a worker thread the run can measure. */
export function workerThreadFilesIn(files: readonly string[]): readonly string[] {
  return files.filter((file) => MEASURED_PATHS.has(file));
}

/** Why a worker-only file cannot be measured, or null for any other file. */
export function workerRefusalFor(file: string): string | null {
  return REFUSED_REASONS.get(file) ?? null;
}
