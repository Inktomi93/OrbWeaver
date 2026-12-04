// The differential harness: one comparison surface both packages can produce, the one verdict every cell gets, and a
// report that is total over both tables and says what it did NOT compare.
//
// Two surfaces, one verdict. A request cell compares the resolved capability and the captured wire body of one chat turn;
// a read cell compares what each package made of one scripted vendor stream. Package internals are not shared (each
// package owns its `ProviderExecutor`), while both surfaces are contract and JSON shapes.
//
// A cell's verdict has four readings: `matches-expected` (both sides agree, and every sourced claim holds on each),
// `registered-divergence` (the new side meets every claim, and the old one differs only where a register entry says it
// still does), `parity-only` (both agree and no primary source speaks to the cell), and `differs` (the sides disagree,
// or a claim fails on either). Agreement is never enough for `matches-expected`: two packages can copy one mistake.
import type { Capability, Wire } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { JsonValue } from "@orb/kit/json";
import type { Claim, Expect, Expectation, ParityCell, ParityTask, PathKey, ReadCell, ReadObservation, Source } from "./matrix.ts";
import { PARITY_CELLS, READ_CELLS } from "./matrix.ts";

/** What one package produced for one request cell. */
export interface Observation {
  /** The capability a resolve returns for the cell's task. */
  readonly resolved: Capability;
  /** The body the backend put on the wire for one turn of the cell's task. */
  readonly body: JsonValue;
}

/** How a package is driven for one cell. Each package supplies its own, because only it knows how to run its turn. */
type Observer = (cell: ParityCell) => Promise<Observation>;

/** How a package reads one scripted vendor stream. */
export type ReadObserver = (cell: ReadCell) => Promise<ReadObservation>;

/** One matrix cell: a wire and the task it serves. Keyed per cell rather than per wire, so a wire that grows a second
 *  task cannot claim the first one is covered. */
export type CellKey = `${Wire}/${ParityTask}`;

/** A read cell's row key, apart from the request cells' so neither table can claim the other's row. */
type ReadKey = `read/${string}`;

export function cellKeyOf(cell: Pick<ParityCell, "wire" | "task">): CellKey {
  return `${cell.wire}/${cell.task}`;
}

function readKeyOf(cell: Pick<ReadCell, "label">): ReadKey {
  return `read/${cell.label}`;
}

/** The observers in hand. A request cell is compared only when BOTH tables name it: a wire-wide entry would claim a
 *  task nobody drove. Every read cell is driven by both packages' one reader. */
export interface Observers {
  readonly old: Partial<Record<CellKey, Observer>>;
  readonly next: Partial<Record<CellKey, Observer>>;
  readonly read: { readonly old: ReadObserver; readonly next: ReadObserver };
}

/** The verdicts. `registered-divergence` is a cell whose only difference is one the divergence register lists as the old
 *  package still differing; `one-sided` is the half-built state of a port in progress; `unported` is a cell neither side
 *  drives. */
export const CELL_STATES = ["matches-expected", "registered-divergence", "parity-only", "differs", "one-sided", "unported"] as const;
type CellState = (typeof CELL_STATES)[number];

const SIDES = ["old", "next"] as const;
type Side = (typeof SIDES)[number];

/** A sourced claim that did not hold on one side: what the source states, what the side produced, and the source. */
interface ClaimMiss {
  readonly side: Side;
  readonly at: readonly PathKey[];
  readonly expect: Expect;
  /** The canonical text of what was at the location, or `absent`. */
  readonly found: string;
  readonly source: Source;
}

export interface CellReport {
  readonly cell: CellKey | ReadKey;
  readonly state: CellState;
  /** The two sides' canonical text, present exactly when the cell was run. A difference is read here, not guessed from
   *  the state alone. */
  readonly oldText?: string;
  readonly nextText?: string;
  /** Every sourced claim that failed, per side. Empty on every state but `differs`. */
  readonly misses: readonly ClaimMiss[];
}

/** One run over both tables. The observations are kept so a case that reads one turn reads the run's own turn instead
 *  of driving another, which would move the fixtures' seeded id counters between the two sides. */
export interface ParityRun {
  readonly rows: readonly CellReport[];
  readonly counts: Readonly<Record<CellState, number>>;
  readonly observed: ReadonlyMap<CellKey, { readonly old: Observation; readonly next: Observation }>;
}

/** A plain object, narrowed by a guard rather than a cast: the canonical form is read from untrusted shapes. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/** JSON with sorted keys, so two structurally equal observations compare equal whatever order either package built
 *  them in. A wire body's key order is not a fact about behaviour. */
function canonical(value: unknown): string {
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

const ABSENT = "absent";

/** The value at a location, or `undefined` when any step is missing: a misspelt path reads as absent and fails its
 *  claim rather than passing quietly. */
function valueAt(root: unknown, path: readonly PathKey[]): unknown {
  let held = root;
  for (const key of path) {
    if (typeof key === "number") {
      held = Array.isArray(held) ? held[key] : undefined;
    } else {
      held = isRecord(held) && Object.hasOwn(held, key) ? held[key] : undefined;
    }
  }
  return held;
}

function holds(expect: Expect, found: unknown): boolean {
  switch (expect.kind) {
    case "equals":
      return found !== undefined && canonical(found) === canonical(expect.value);
    case "one-of":
      return found !== undefined && expect.values.some((value) => canonical(value) === canonical(found));
    case "present":
      return found !== undefined;
    case "absent":
      return found === undefined;
    default:
      return assertNever(expect);
  }
}

function assertNever(value: never): never {
  throw new Error(`an expectation kind no verdict reads: ${canonical(value)}`);
}

function missOf(side: Side, claim: Claim<readonly PathKey[]>, found: unknown): ClaimMiss {
  return { side, at: claim.at, expect: claim.expect, found: found === undefined ? ABSENT : canonical(found), source: claim.source };
}

/** A claim the side fails, or for the old side of a registered divergence, a claim it no longer fails: the register
 *  says the old package still differs there, so an old side that meets the claim makes the register stale. */
function missesOf(side: Side, observation: unknown, claims: readonly Claim<readonly PathKey[]>[]): ClaimMiss[] {
  return claims.flatMap((claim) => {
    const found = valueAt(observation, claim.at);
    const met = holds(claim.expect, found);
    const registered = side === "old" && claim.oldDiffers !== undefined;
    return met === registered ? [missOf(side, claim, found)] : [];
  });
}

/** The observation with each location removed, so the two sides' diff skips exactly the registered differences. */
function withoutLocations(value: unknown, locations: readonly (readonly PathKey[])[]): unknown {
  if (locations.length === 0) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((held, index) => withoutLocations(held, childLocations(locations, index)));
  }
  if (isRecord(value)) {
    const leaves = new Set(locations.flatMap((location) => (location.length === 1 ? [location[0]] : [])));
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !leaves.has(key))
        .map(([key, held]) => [key, withoutLocations(held, childLocations(locations, key))]),
    );
  }
  return value;
}

function childLocations(locations: readonly (readonly PathKey[])[], step: PathKey): readonly (readonly PathKey[])[] {
  return locations.flatMap(([first, ...rest]) => (first === step && rest.length > 0 ? [rest] : []));
}

/** The one verdict: diff the two sides, then hold each against every sourced claim. A claim that names a registered
 *  divergence is held the other way round on the old side, and its location is out of the diff. */
export function verdictOf(cell: CellKey | ReadKey, expectation: Expectation<readonly PathKey[]>, old: unknown, next: unknown): CellReport {
  const claims = expectation.kind === "primary" ? expectation.claims : [];
  const divergent = claims.flatMap((claim) => (claim.oldDiffers === undefined ? [] : [claim.at]));
  const oldText = canonical(withoutLocations(old, divergent));
  const nextText = canonical(withoutLocations(next, divergent));
  const misses = [...missesOf("old", old, claims), ...missesOf("next", next, claims)];
  if (misses.length > 0 || oldText !== nextText) {
    return { cell, state: "differs", oldText, nextText, misses };
  }
  if (divergent.length > 0) {
    return { cell, state: "registered-divergence", oldText, nextText, misses };
  }
  return { cell, state: expectation.kind === "primary" ? "matches-expected" : "parity-only", oldText, nextText, misses };
}

/** The structural shape both packages' chat outcomes share, so neither package's types are named here. */
interface TurnOutcome {
  readonly turn:
    | {
        readonly reply: string;
        readonly reasoning: string;
        readonly events: readonly { readonly kind: string; readonly explanation?: string | null; readonly code?: string; readonly key?: string | undefined }[];
      }
    | undefined;
}

/** What a user would see of one turn. A refused turn shows nothing but its refusal. */
export function readObservationOf(outcome: TurnOutcome): ReadObservation {
  const { turn } = outcome;
  if (turn === undefined) {
    return { outcome: "rejected", reply: "", reasoning: "", refusals: [], witnessed: [] };
  }
  return {
    outcome: "answered",
    reply: turn.reply,
    reasoning: turn.reasoning,
    refusals: turn.events.flatMap((event) => (event.kind === "refusal" ? [event.explanation ?? ""] : [])),
    witnessed: turn.events.flatMap((event) =>
      event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField && event.key !== undefined ? [event.key] : [],
    ),
  };
}

function countStates(rows: readonly CellReport[]): Readonly<Record<CellState, number>> {
  const counts: Record<CellState, number> = { "matches-expected": 0, "registered-divergence": 0, "parity-only": 0, differs: 0, "one-sided": 0, unported: 0 };
  for (const row of rows) {
    counts[row.state] += 1;
  }
  return counts;
}

/** Run every cell both sides can drive, once. Cells run one after another: each package's fixtures mint ids from one
 *  seeded counter, so two cells in flight on one side would interleave it. The two sides of a cell run together,
 *  because each side's fixtures own their own counter. */
export async function parityRun(observers: Observers): Promise<ParityRun> {
  const rows: CellReport[] = [];
  const observed = new Map<CellKey, { readonly old: Observation; readonly next: Observation }>();
  for (const cell of PARITY_CELLS) {
    const key = cellKeyOf(cell);
    const old = observers.old[key];
    const next = observers.next[key];
    if (old === undefined || next === undefined) {
      rows.push({ cell: key, state: old === undefined && next === undefined ? "unported" : "one-sided", misses: [] });
      continue;
    }
    const [before, after] = await Promise.all([old(cell), next(cell)]);
    observed.set(key, { old: before, next: after });
    rows.push(verdictOf(key, cell.expectation, before, after));
  }
  for (const cell of READ_CELLS) {
    const key = readKeyOf(cell);
    const [before, after] = await Promise.all([observers.read.old(cell), observers.read.next(cell)]).catch((error: unknown) => {
      throw new Error(`the ${key} cell could not be read`, { cause: error });
    });
    rows.push(verdictOf(key, cell.expectation, before, after));
  }
  return { rows, counts: countStates(rows), observed };
}

/** Every row key the run must produce: both tables, whole. */
export function expectedRowKeys(): readonly (CellKey | ReadKey)[] {
  return [...PARITY_CELLS.map(cellKeyOf), ...READ_CELLS.map(readKeyOf)];
}
