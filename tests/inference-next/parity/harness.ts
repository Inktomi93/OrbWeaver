// The differential harness: one comparison surface both packages can produce, and a report that is total over the
// matrix and says what it did NOT compare. The surface is deliberately narrow — the resolved capability values and the
// captured wire body — because package internals are not shared (each package owns its `ProviderExecutor`), while both
// of those are contract and JSON shapes.
import type { Capability } from "@orb/contracts/inference";
import type { JsonValue } from "@orb/kit/json";
import type { ParityCell } from "./matrix.ts";
import { PARITY_CELLS } from "./matrix.ts";

/** What one package produced for one cell. */
export interface Observation {
  /** The capability a resolve returns for the cell's task. */
  readonly resolved: Capability;
  /** The body the backend put on the wire for one turn of the cell's task. */
  readonly body: JsonValue;
}

/** How a package is driven for one cell. Each package supplies its own, because only it knows how to run its turn. */
export type Observer = (cell: ParityCell) => Promise<Observation>;

/** The observers in hand. The new package exports no door yet (`packages/inference-next` ships an empty `exports`), so
 *  its table is empty until a port leg adopts its own cells — the harness reports `unported` rather than inventing a
 *  counterpart from the old package's output. */
export interface Observers {
  readonly old: Partial<Record<ParityCell["wire"], Observer>>;
  readonly next: Partial<Record<ParityCell["wire"], Observer>>;
}

export const OBSERVERS: Observers = { old: {}, next: {} };

/** `compared` needs both packages. `old-only` is the honest half-built state of a port in progress; `next-only` means
 *  the harness is misconfigured, because a cell the old package cannot drive has no counterpart to compare. */
export const CELL_STATES = ["compared", "old-only", "next-only", "unported"] as const;
export type CellState = (typeof CELL_STATES)[number];

export interface CellReport {
  readonly wire: ParityCell["wire"];
  readonly task: ParityCell["task"];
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

export function parityReport(observers: Observers = OBSERVERS): readonly CellReport[] {
  return PARITY_CELLS.map((cell) => ({
    wire: cell.wire,
    task: cell.task,
    state: stateOf(observers.old[cell.wire] !== undefined, observers.next[cell.wire] !== undefined),
  }));
}
