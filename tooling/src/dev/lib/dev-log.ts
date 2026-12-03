// WHICH MODULE COST HOW LONG, from the dev server's own Vite debug log.
//
// `DEBUG=vite:load,vite:transform` (set by the contributor readiness step) makes Vite print one line per
// module load and per module transform with its wall time. When a CI step that waits on that server
// overruns, the only useful evidence is which module took the time, so the step can end by name instead of
// an anonymous timeout. The log is the dev server's, so the parse lives with the dev server.
//
// READ THE `[fs]` NUMBER AS QUEUE TIME, NOT DISK TIME. Vite prints it after `fsp.readFile` RESOLVES
// (node_modules/vite/dist/node/chunks/node.js `loadAndTransform`), so a single-threaded transform pipeline
// that is behind on CPU charges every load queued behind it. On the starved macOS runner that read as
// `vite:load 132629.58ms [fs]`, which is two minutes of event-loop backlog, not a two-minute file read.
import { stripVTControlCharacters } from "node:util";

/** One module's reported phase. Internal: the caller gets printable lines, the numbers are an implementation detail. */
interface ModuleLoad {
  readonly phase: string;
  readonly ms: number;
  readonly module: string;
}

// `<iso> vite:load 12.34ms [fs] /src/x.ts` and `<iso> vite:transform 56.78ms /src/x.ts` (the load marker is
// the fs fallback, `[plugin]` when a plugin's own `load` hook answered).
const MODULE_LOAD_LINE = /\bvite:(load|transform) ([\d.]+)ms (?:\[[a-z]+\] )?(\S+)/gu;

/** Every module timing in `log`, slowest first — the raw material for {@link slowestModuleLines}. */
function moduleLoads(log: string): readonly ModuleLoad[] {
  const loads: ModuleLoad[] = [];
  for (const [, phase = "", ms = "0", module = ""] of stripVTControlCharacters(log).matchAll(MODULE_LOAD_LINE)) {
    loads.push({ phase, ms: Number(ms), module });
  }
  return loads;
}

/**
 * The `count` slowest module timings as printable lines, slowest first. An empty array is a real answer —
 * the log carried no `vite:load`/`vite:transform` lines — and the caller says so rather than printing a
 * blank block.
 */
export function slowestModuleLines(log: string, count: number): readonly string[] {
  return moduleLoads(log)
    .toSorted((left, right) => right.ms - left.ms)
    .slice(0, count)
    .map((load) => `${load.phase} ${String(load.ms)}ms ${load.module}`);
}
