// The differential harness: one comparison surface both packages can produce, the diff it actually runs, and a report
// that is total over the matrix and says what it did NOT compare. The surface is deliberately narrow — the resolved
// capability values and the captured wire body — because package internals are not shared (each package owns its
// `ProviderExecutor`), while both of those are contract and JSON shapes.
import type { Capability, Wire } from "@orb/contracts/inference";
import type { JsonValue } from "@orb/kit/json";
import type { ParityCell, ParityTask } from "./matrix.ts";
import { PARITY_CELLS } from "./matrix.ts";

/** What one package produced for one cell. */
export interface Observation {
  /** The capability a resolve returns for the cell's task. */
  readonly resolved: Capability;
  /** The body the backend put on the wire for one turn of the cell's task. */
  readonly body: JsonValue;
}

/** How a package is driven for one cell. Each package supplies its own, because only it knows how to run its turn. */
type Observer = (cell: ParityCell) => Promise<Observation>;

/** One matrix cell: a wire and the task it serves. Keyed per cell rather than per wire, so a wire that grows a second
 *  task cannot claim the first one is covered. */
export type CellKey = `${Wire}/${ParityTask}`;

export function cellKeyOf(cell: Pick<ParityCell, "wire" | "task">): CellKey {
  return `${cell.wire}/${cell.task}`;
}

/** The observers in hand. A cell is compared only when BOTH tables name it: a wire-wide entry would claim a task
 *  nobody drove. */
export interface Observers {
  readonly old: Partial<Record<CellKey, Observer>>;
  readonly next: Partial<Record<CellKey, Observer>>;
}

/** `compared` means both packages produced an observation and they were diffed. `same` and `differs` are that diff's
 *  two answers; `one-sided` is the honest half-built state of a port in progress. */
const CELL_STATES = ["same", "differs", "one-sided", "unported"] as const;
export type CellState = (typeof CELL_STATES)[number];

export interface CellReport {
  readonly cell: CellKey;
  readonly state: CellState;
  /** The two sides' canonical text, present exactly when the cell was diffed. A difference is read here, not guessed
   *  from the state alone. */
  readonly oldText?: string;
  readonly nextText?: string;
}

/** A plain object, narrowed by a guard rather than a cast: the canonical form is read from untrusted shapes. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/** JSON with sorted keys, so two structurally equal observations compare equal whatever order either package built
 *  them in. A wire body's key order is not a fact about behaviour. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value)
      .filter(([, held]) => held !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, held]) => `${JSON.stringify(key)}:${canonical(held)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Run every cell both tables can drive, and diff the two observations. A cell without both observers is reported as
 *  it stands; nothing is compared that was not run. */
export async function parityReport(observers: Observers): Promise<readonly CellReport[]> {
  const rows: CellReport[] = [];
  for (const cell of PARITY_CELLS) {
    const key = cellKeyOf(cell);
    const old = observers.old[key];
    const next = observers.next[key];
    if (old === undefined || next === undefined) {
      rows.push({ cell: key, state: old === undefined && next === undefined ? "unported" : "one-sided" });
      continue;
    }
    const [before, after] = await Promise.all([old(cell), next(cell)]);
    const oldText = canonical({ resolved: before.resolved, body: before.body });
    const nextText = canonical({ resolved: after.resolved, body: after.body });
    rows.push({ cell: key, state: oldText === nextText ? "same" : "differs", oldText, nextText });
  }
  return rows;
}
