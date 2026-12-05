// @subject tests/inference-next/parity/matrix.ts
// @subject tests/inference-next/parity/register.ts
// @subject tests/inference-next/parity/harness.ts
// The parity harness's honesty rules: the declared matrix matches what the wires actually serve, every cell either names
// the primary source of its expected value or says why it has none, the register states an expected value and its
// source for every defect this plan suspects, and the report is total over both tables, holds both packages to every
// sourced claim, and counts what is only parity. A harness that quietly reports "equal" for a cell it never drove, or
// certifies two packages that agree on a mistake, is the failure this file exists to prevent.
//
// Every case reads ONE run, made once in `beforeAll`, so a case that times out cannot keep driving turns under the next.
// Each observation seeds its own ids: a fixtures module's shared counter also moves with every other file the worker
// ran, which showed as a `session_id` difference no package made.
import { WIRE_DEFS, WIRES } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { budget } from "@orb/tooling/floor/host/load-budget";
import { LONG_TEST_TIMEOUT_BASE_MS } from "@orb/tooling/floor/testing/test-tags";
import { beforeAll } from "vitest";
import {
  driveChat as driveOldChat,
  CONFORMANCE_PROMPT as OLD_PROMPT,
  CONFORMANCE_SYSTEM_PROMPT as OLD_SYSTEM_PROMPT,
} from "../../inference/conformance/runtime.fixtures.ts";
import { CONFORMANCE_PROMPT, CONFORMANCE_SYSTEM_PROMPT, driveChat as driveNextChat } from "../conformance/runtime.fixtures.ts";
import type { CellReport, ParityRun } from "./harness.ts";
import { CELL_STATES, cellKeyOf, expectedRowKeys, parityRun, verdictOf } from "./harness.ts";
import type { Claim, ParityCell, PathKey, Source } from "./matrix.ts";
import { declaredByWire, PARITY_CELLS, PARITY_TASKS, READ_CELLS, servedByWire } from "./matrix.ts";
import { NEXT_OBSERVERS, NEXT_READER } from "./next-package.ts";
import { OLD_OBSERVERS, OLD_READER } from "./old-package.ts";
import type { RegisterEntry } from "./register.ts";
import { DIVERGENCE_REGISTER } from "./register.ts";

let run: ParityRun | undefined;

// The run is about thirty production roots (every driven request cell and every read cell, once per package), each a
// full composition, and alone it already passes the hook's default budget, which is sized for one root. Its budget is
// the slow-case ceiling stretched by the box's load: the same bound a slow case gets, not a raised one.
beforeAll(async () => {
  run = await parityRun({ old: OLD_OBSERVERS, next: NEXT_OBSERVERS, read: { old: OLD_READER, next: NEXT_READER } });
}, budget(LONG_TEST_TIMEOUT_BASE_MS));

function theRun(): ParityRun {
  if (run === undefined) {
    throw new Error("the parity run did not complete in beforeAll");
  }
  return run;
}

/** Every part of a source a reader needs to find it again. */
function whereRead(source: Source): readonly string[] {
  switch (source.kind) {
    case "vendor-doc":
      return [source.url, source.says];
    case "sdk-type":
      return [source.declaration, source.says];
    case "live":
      return [source.observed, source.call, source.saw];
    case "ruling":
      return [source.cite, source.says];
    default:
      return assertNeverSource(source);
  }
}

function assertNeverSource(source: never): never {
  throw new Error(`a source kind no reader names: ${JSON.stringify(source)}`);
}

/** A row's misses in a form a failing assertion can print whole. */
function readable(row: CellReport): object {
  return { cell: row.cell, misses: row.misses, old: row.oldText, next: row.nextText };
}

test("the declared matrix covers exactly what each wire serves, so a shrunk run shows up as a diff", () => {
  const served = servedByWire();
  const declared = declaredByWire();
  const wireOrder = (a: string, b: string): number => a.localeCompare(b);
  expect(Array.from(declared.keys()).toSorted(wireOrder), "every wire is declared").toEqual(Array.from(served.keys()).toSorted(wireOrder));
  for (const wire of WIRES) {
    expect(declared.get(wire), `${wire} is declared`).toBeDefined();
    expect(nonEmpty(declared.get(wire) ?? []).toSorted(wireOrder), `${wire} declares what it serves`).toEqual((served.get(wire) ?? []).toSorted(wireOrder));
  }
  // The receipt: the tables were walked, not skipped by an empty definition.
  expect(WIRES.length).toBeGreaterThan(0);
  expect(PARITY_TASKS.length).toBeGreaterThan(0);
});

test("every served cell is compared, and every unserved pair is absent rather than silently compared", () => {
  const cells = PARITY_CELLS.map((cell) => `${cell.wire}/${cell.task}`);
  expect(new Set(cells).size, "one row per cell").toBe(cells.length);
  for (const wire of WIRES) {
    for (const task of PARITY_TASKS) {
      const served = WIRE_DEFS[wire].serves.includes(task);
      expect(cells.includes(`${wire}/${task}`), `${wire}/${task} served=${String(served)}`).toBe(served);
    }
  }
  const labels = READ_CELLS.map((cell) => cell.label);
  expect(new Set(labels).size, "one row per read cell").toBe(labels.length);
});

test("every cell says what settles its expected value: each claim names its source, and an absence says why", () => {
  const expectations = [
    ...PARITY_CELLS.map((cell) => ({ cell: cellKeyOf(cell), expectation: cell.expectation })),
    ...READ_CELLS.map((cell) => ({ cell: cell.label, expectation: cell.expectation })),
  ];
  const unsaid = expectations.flatMap(({ cell, expectation }) => {
    if (expectation.kind === "parity-only") {
      return expectation.why.trim() === "" ? [`${cell}: parity-only with no reason`] : [];
    }
    return expectation.claims.flatMap((claim: Claim<readonly PathKey[]>) =>
      whereRead(claim.source).some((part) => part.trim() === "") || claim.at.length === 0
        ? [`${cell}: a claim at ${JSON.stringify(claim.at)} names no source`]
        : [],
    );
  });
  expect(unsaid).toEqual([]);
  // A live observation names the day it ran, so a later reader knows how old the vendor fact is.
  const undated = expectations.flatMap(({ expectation }) =>
    expectation.kind === "primary"
      ? expectation.claims.filter((claim) => claim.source.kind === "live" && !/^\d{4}-\d{2}-\d{2}$/u.test(claim.source.observed))
      : [],
  );
  expect(undated).toEqual([]);
});

test("the register holds every suspected defect once, each with an expected value and the source that states it", () => {
  const items = DIVERGENCE_REGISTER.map((entry) => entry.item);
  expect(new Set(DIVERGENCE_REGISTER.map((entry) => `${entry.item}:${entry.fixture}`)).size, "one entry per item and fixture").toBe(items.length);
  expect(items.toSorted((a, b) => a - b)).toEqual([
    4641, 4660, 4663, 4666, 4668, 4669, 4675, 4688, 4689, 4691, 4692, 4714, 4715, 4716, 4719, 4722, 4727, 4728, 4730, 4736, 4741, 4756, 4759, 4759, 4759, 4759,
    4769, 4770, 4770, 4771,
  ]);
  for (const entry of DIVERGENCE_REGISTER) {
    expect(entry.fixture.trim(), `item ${String(entry.item)} names its fixture`).not.toBe("");
    expect(entry.expected.trim(), `item ${String(entry.item)} states the expected value`).not.toBe("");
    expect(entry.source.trim(), `item ${String(entry.item)} names a primary source`).not.toBe("");
    expect(entry.old.why.trim(), `item ${String(entry.item)} says what the old package does`).not.toBe("");
  }
});

test("the register keeps both halves explicit: corrected in place, or still differing", () => {
  const corrected = DIVERGENCE_REGISTER.filter((entry) => entry.old.kind === "corrected-in-place").map((entry) => entry.item);
  const differing = DIVERGENCE_REGISTER.filter((entry) => entry.old.kind === "still-differs").map((entry) => entry.item);
  // Pinned, because the split is the register's whole point: a defect stage 0 corrected must never be listed as a place
  // where parity may pass on both, and one that is still open must never be listed as corrected.
  expect(corrected.toSorted((a, b) => a - b)).toEqual([4660, 4663, 4675, 4691, 4692, 4714, 4715, 4716, 4719, 4727, 4728]);
  expect(differing.toSorted((a, b) => a - b)).toEqual([
    4641, 4666, 4668, 4669, 4688, 4689, 4722, 4730, 4736, 4741, 4756, 4759, 4759, 4759, 4759, 4769, 4770, 4770, 4771,
  ]);
});

test("the report is total, runs every cell both packages can drive, and claims nothing it did not run", () => {
  const { rows } = theRun();
  expect(rows.map((row) => row.cell).toSorted()).toEqual(expectedRowKeys().toSorted());
  // The run set is DERIVED from the two tables, not restated: a request cell is run exactly when both sides exist.
  const bothTables = Object.keys(OLD_OBSERVERS)
    .filter((key) => key in NEXT_OBSERVERS)
    .toSorted();
  const ranRequestCells = rows
    .filter((row) => row.oldText !== undefined && !row.cell.startsWith("read/"))
    .map((row) => row.cell)
    .toSorted();
  expect(ranRequestCells, "every request cell both tables drive is run").toEqual(bothTables);
  expect(bothTables.length, "the tables drive at least one request cell").toBeGreaterThan(0);
  expect(
    rows.filter((row) => row.state === "one-sided"),
    "a cell only one table drives is a misconfigured table",
  ).toEqual([]);
  expect(
    rows
      .filter((row) => row.state === "unported")
      .map((row) => row.cell)
      .toSorted(),
  ).toEqual(
    PARITY_CELLS.map((cell) => cellKeyOf(cell))
      .filter((cell) => !bothTables.includes(cell))
      .toSorted(),
  );
});

test("no driven cell differs: both packages agree, and both meet every sourced claim", () => {
  // A difference is either fixed or listed here with its reason; the list is empty today, and this line is where a new
  // one must be justified rather than absorbed. A planted wrong expected value in `matrix.ts` lands here.
  expect(
    theRun()
      .rows.filter((row) => row.state === "differs")
      .map(readable),
  ).toEqual([]);
});

test("the report counts each state from its rows, and a sourced cell reads matches-expected, not merely same", () => {
  const { rows, counts } = theRun();
  for (const state of CELL_STATES) {
    expect(counts[state], state).toBe(rows.filter((row) => row.state === state).length);
  }
  expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(rows.length);
  // Pinned so a sourced cell that loses its claims, or an unsourced one that gains a fake oracle, shows up as a count.
  expect(counts).toEqual({ "matches-expected": 11, "registered-divergence": 2, "parity-only": 1, differs: 0, "one-sided": 0, unported: 7 });
  // A cell whose claims name a registered divergence reads `registered-divergence`, never `matches-expected`.
  const primaryKeys = [
    ...PARITY_CELLS.filter((cell) => cell.expectation.kind === "primary" && !carriesDivergence(cell)).map((cell) => cellKeyOf(cell)),
    ...READ_CELLS.filter((cell) => cell.expectation.kind === "primary").map((cell) => `read/${cell.label}`),
  ];
  expect(
    rows
      .filter((row) => row.state === "matches-expected")
      .map((row) => row.cell)
      .toSorted(),
  ).toEqual(primaryKeys.filter((key) => rows.some((row) => row.cell === key && row.oldText !== undefined)).toSorted());
});

test("a planted wrong expected value turns a matching cell into differs, on both sides, naming its source", () => {
  const { observed } = theRun();
  const [cell] = PARITY_CELLS.filter(
    (candidate) => candidate.expectation.kind === "primary" && !carriesDivergence(candidate) && observed.has(cellKeyOf(candidate)),
  );
  if (cell === undefined || cell.expectation.kind !== "primary") {
    throw new Error("no sourced request cell was observed, so the plant has nothing to land on");
  }
  const key = cellKeyOf(cell);
  const sides = observed.get(key);
  if (sides === undefined) {
    throw new Error(`${key} has no observation`);
  }
  const [first] = cell.expectation.claims;
  // The control: the true expectation matches on this very observation.
  expect(verdictOf(key, cell.expectation, sides.old, sides.next).state).toBe("matches-expected");
  const planted = verdictOf(key, { kind: "primary", claims: [{ ...first, expect: { kind: "equals", value: "planted-wrong-value" } }] }, sides.old, sides.next);
  expect(planted.state).toBe("differs");
  expect(planted.misses.map((miss) => ({ side: miss.side, at: miss.at, source: miss.source }))).toEqual([
    { side: "old", at: first.at, source: first.source },
    { side: "next", at: first.at, source: first.source },
  ]);
  // A misspelt location is absent, so it fails rather than passing on a value nobody read.
  const misspelt = verdictOf(key, { kind: "primary", claims: [{ ...first, at: ["body", "no-such-field"] }] }, sides.old, sides.next);
  expect(misspelt.misses.map((miss) => miss.found)).toEqual(["absent", "absent"]);
  // Agreement alone is not a match: one side meeting the claim and the other not is a difference even with no source.
  expect(verdictOf(key, { kind: "parity-only", why: "control" }, sides.old, { ...sides.next, body: "elsewhere" }).state).toBe("differs");
});

function carriesDivergence(cell: ParityCell): boolean {
  return cell.expectation.kind === "primary" && cell.expectation.claims.some((claim) => claim.oldDiffers !== undefined);
}

test("a registered divergence names a still-differing register entry, holds on the new side, and is the cell's only difference", () => {
  const { observed, rows } = theRun();
  const divergent = PARITY_CELLS.filter(carriesDivergence);
  expect(divergent.map((cell) => cellKeyOf(cell))).toEqual(["openai-compat/chat", "anthropic-messages/chat"]);
  for (const cell of divergent) {
    const key = cellKeyOf(cell);
    expect(rows.find((row) => row.cell === key)?.state, key).toBe("registered-divergence");
    const claims = cell.expectation.kind === "primary" ? cell.expectation.claims : [];
    const named = claims.flatMap((claim) => (claim.oldDiffers === undefined ? [] : [claim.oldDiffers]));
    expect(named.map((item) => entryOf(item).old.kind)).toEqual(named.map(() => "still-differs"));
    const sides = observed.get(key);
    if (sides === undefined) {
      throw new Error(`${key} has no observation`);
    }
    // The control: without the register the old side misses each divergent claim, so the difference is real.
    const unregistered = claims.map(({ oldDiffers: _registered, ...claim }) => claim);
    const [firstClaim, ...restClaims] = unregistered;
    if (firstClaim === undefined) {
      throw new Error(`${key} has no claims`);
    }
    const plain = verdictOf(key, { kind: "primary", claims: [firstClaim, ...restClaims] }, sides.old, sides.next);
    expect(plain.state).toBe("differs");
    expect(nonEmpty(plain.misses).every((miss) => miss.side === "old")).toBe(true);
    expect(plain.misses.map((miss) => miss.at)).toEqual(claims.flatMap((claim) => (claim.oldDiffers === undefined ? [] : [claim.at])));
    // A second, unregistered difference on the new side still reads as `differs`.
    if (!isPlainObject(sides.next.body)) {
      throw new Error(`${key} captured a body that is not an object`);
    }
    const drifted = { ...sides.next, body: { ...sides.next.body, drift: true } };
    expect(verdictOf(key, cell.expectation, sides.old, drifted).state).toBe("differs");
  }
});

test("a resolved-capability claim is held on both sides, and a wrong one reads as a difference on the new side", () => {
  const key = "anthropic-messages/chat";
  const sides = theRun().observed.get(key);
  const cell = PARITY_CELLS.find((candidate) => cellKeyOf(candidate) === key);
  if (sides === undefined || cell === undefined || cell.expectation.kind !== "primary") {
    throw new Error(`${key} was not driven with a primary expectation`);
  }
  const [resolvedClaim] = cell.expectation.claims.filter((claim) => claim.at[0] === "resolved");
  if (resolvedClaim === undefined) {
    throw new Error(`${key} carries no resolved-capability claim`);
  }
  // The control: the registered claim reads as the register says, the old side differing and the new side meeting it.
  expect(verdictOf(key, cell.expectation, sides.old, sides.next).state).toBe("registered-divergence");
  // A wrong expected value, with no register to excuse the old side, is missed by both sides, naming the key and source.
  const { oldDiffers: _registered, ...unregistered } = resolvedClaim;
  const planted = verdictOf(
    key,
    { kind: "primary", claims: [{ ...unregistered, expect: { kind: "equals", value: ["text", "image", "video"] } }] },
    sides.old,
    sides.next,
  );
  expect(planted.state).toBe("differs");
  expect(planted.misses.map((miss) => ({ side: miss.side, at: miss.at, source: miss.source.kind }))).toEqual([
    { side: "old", at: ["resolved", "generation", "input"], source: "ruling" },
    { side: "next", at: ["resolved", "generation", "input"], source: "ruling" },
  ]);
});

test("one old observation is a real turn: a resolved window and a body on the wire", () => {
  const sides = theRun().observed.get("openai-compat/chat");
  if (sides === undefined) {
    throw new Error("the run observed no openai-compat/chat cell");
  }
  const { resolved, body } = sides.old;
  if (resolved.kind !== "generation") {
    throw new Error(`the old chat arm resolved a ${resolved.kind} capability`);
  }
  expect(resolved.generation.context.window).toBeGreaterThan(0);
  // The captured body is the request the backend shaped, not a reply: it names a model and carries the history.
  expect(body).toMatchObject({ model: expect.any(String) });
  expect(JSON.stringify(body)).toContain(OLD_PROMPT);
});

// Vitest runs this project with `isolate: false`, so each package's fixtures module (and its module-level id counter)
// is shared by every file that lands on the same worker. Which files those are follows the box's load.
const WORKER_NEIGHBOUR_SCRIPT = { deltas: ["neighbour"], stop: "stop", tokensIn: 1, tokensOut: 1 } as const;

const SIDES_BY_FIXTURES = [
  { side: "old", observers: OLD_OBSERVERS, neighbour: driveOldChat },
  { side: "next", observers: NEXT_OBSERVERS, neighbour: driveNextChat },
] as const;

test("an observation is its own seeded sequence: a turn another case drew on the same fixtures does not move it", { tags: ["slow"] }, async () => {
  // The two cells the drift showed on: `session_id` is the chat id, and `metadata.user_id` digests the owner id.
  for (const key of ["openai-compat/chat", "anthropic-messages/chat"] as const) {
    const cell = PARITY_CELLS.find((candidate) => cellKeyOf(candidate) === key);
    if (cell === undefined) {
      throw new Error(`the matrix declares no ${key} cell`);
    }
    for (const { side, observers, neighbour } of SIDES_BY_FIXTURES) {
      const observe = observers[key];
      if (observe === undefined) {
        throw new Error(`the ${side} table drives no ${key} cell`);
      }
      const before = await observe(cell);
      await neighbour(cell.wire, { script: WORKER_NEIGHBOUR_SCRIPT });
      const after = await observe(cell);
      expect(after, `${side} ${key} moved after another case drew ids`).toEqual(before);
    }
  }
});

test("the control: two turns on one fixtures module's shared counter do not agree, so a shared generator would fail the case above", {
  tags: ["slow"],
}, async () => {
  for (const { side, neighbour } of SIDES_BY_FIXTURES) {
    for (const wire of ["openai-compat", "anthropic-messages"] as const) {
      const first = await neighbour(wire, { script: WORKER_NEIGHBOUR_SCRIPT });
      const second = await neighbour(wire, { script: WORKER_NEIGHBOUR_SCRIPT });
      expect(second.captured, `${side} ${wire}: the shared counter did not move between two turns`).not.toEqual(first.captured);
    }
  }
});

test("both columns are asked the same request, so a request claim's fixture input holds for each side", () => {
  // The claims in `matrix.ts` read the rebuilt mirror's inputs; the old mirror must send the same, or a side could match
  // its claim only because it was asked something else.
  expect({ prompt: OLD_PROMPT, system: OLD_SYSTEM_PROMPT }).toEqual({ prompt: CONFORMANCE_PROMPT, system: CONFORMANCE_SYSTEM_PROMPT });
});

function entryOf(item: number): RegisterEntry {
  const found = DIVERGENCE_REGISTER.find((entry) => entry.item === item);
  if (found === undefined) {
    throw new Error(`the register has no entry for ${String(item)}`);
  }
  return found;
}

test("an open defect's entry says it still differs, so the port is on notice not to inherit it", () => {
  expect(entryOf(4688).old.kind).toBe("still-differs");
  expect(entryOf(4689).old.kind).toBe("still-differs");
  expect(entryOf(4722).old.kind).toBe("still-differs");
});

test("an entry nothing can drive says so: the one whose difference the factory owns, and the three whose difference is a warning or a forced round the chat harness never states", () => {
  const unobservable = DIVERGENCE_REGISTER.filter((entry) => entry.observable.kind === "no-surface");
  // Pinned: a defect that IS drivable may not hide behind "no surface", and the factory-owned one may not pretend a
  // body proves it. 4689's cache trio already reaches chat through our own raw write, so that is not its observable.
  expect(unobservable.map((entry) => entry.item)).toEqual([4759, 4759, 4759, 4689]);
  expect(unobservable.filter((entry) => (entry.observable.kind === "no-surface" ? entry.observable.why.trim() : "") === "").map((entry) => entry.item)).toEqual(
    [],
  );
});
