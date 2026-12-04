// The differential harness: one comparison surface both packages can produce, and a report that is total over the
// matrix and says what it did NOT compare. The surface is deliberately narrow — the resolved capability values and the
// captured wire body — because package internals are not shared (each package owns its `ProviderExecutor`), while both
// of those are contract and JSON shapes.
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
 *  nobody drove, and the new package exports no door yet (`packages/inference-next` ships an empty `exports`), so its
 *  table stays empty until a port leg adopts its own cells. */
export interface Observers {
  readonly old: Partial<Record<CellKey, Observer>>;
  readonly next: Partial<Record<CellKey, Observer>>;
}

/** `compared` needs both packages. `old-only` is the honest half-built state of a port in progress; `next-only` means
 *  the harness is misconfigured, because a cell the old package cannot drive has no counterpart to compare. */
const CELL_STATES = ["compared", "old-only", "next-only", "unported"] as const;
type CellState = (typeof CELL_STATES)[number];

export interface CellReport {
  readonly cell: CellKey;
  readonly state: CellState;
}

function stateOf(old: boolean, next: boolean): CellState {
  if (old && next) {
    return "compared";
  }
  if (old) {
    return "old-only";
  }
  return next ? "next-only" : "unported";
}

export function parityReport(observers: Observers): readonly CellReport[] {
  return PARITY_CELLS.map((cell) => {
    const key = cellKeyOf(cell);
    return { cell: key, state: stateOf(observers.old[key] !== undefined, observers.next[key] !== undefined) };
  });
}
