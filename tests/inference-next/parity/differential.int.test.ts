// @subject tests/inference-next/parity/matrix.ts
// @subject tests/inference-next/parity/register.ts
// @subject tests/inference-next/parity/harness.ts
// The parity harness's honesty rules, enforced before the port gives it a second column: the declared matrix matches what
// the wires actually serve, the register states an expected value and its source for every defect this plan suspects,
// and the report is total over the matrix while naming what it has NOT compared. A harness that quietly reports "equal"
// for a cell it never drove is the failure this file exists to prevent.
import { WIRE_DEFS, WIRES } from "@orb/contracts/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { Observers } from "./harness.ts";
import { cellKeyOf, parityReport } from "./harness.ts";
import { declaredByWire, PARITY_CELLS, PARITY_TASKS, servedByWire } from "./matrix.ts";
import { NEXT_OBSERVERS } from "./next-package.ts";
import { OLD_OBSERVERS } from "./old-package.ts";
import type { RegisterEntry } from "./register.ts";
import { DIVERGENCE_REGISTER } from "./register.ts";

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
});

test("every cell says what settles its expected value, and an absence says why", () => {
  const silent = PARITY_CELLS.filter((cell) => {
    const said = cell.expectation.kind === "primary" ? cell.expectation.source : cell.expectation.why;
    return said.trim() === "";
  }).map((cell) => `${cell.wire}/${cell.task}`);
  expect(silent, "a cell with no oracle must say why, and one with a source must name it").toEqual([]);
});

test("the register holds every suspected defect once, each with an expected value and the source that states it", () => {
  const items = DIVERGENCE_REGISTER.map((entry) => entry.item);
  expect(new Set(items).size, "one entry per item").toBe(items.length);
  expect(items.toSorted((a, b) => a - b)).toEqual([4660, 4663, 4675, 4688, 4689, 4691, 4692, 4714, 4715, 4716, 4722, 4727, 4728]);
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
  expect(corrected.toSorted((a, b) => a - b)).toEqual([4660, 4663, 4675, 4691, 4692, 4714, 4715, 4716, 4727, 4728]);
  expect(differing.toSorted((a, b) => a - b)).toEqual([4688, 4689, 4722]);
});

const OBSERVERS: Observers = { old: OLD_OBSERVERS, next: NEXT_OBSERVERS };

test("the report is total, diffs every cell both packages can drive, and claims nothing it did not run", async () => {
  const report = await parityReport(OBSERVERS);
  expect(report.map((row) => row.cell).toSorted()).toEqual(PARITY_CELLS.map((cell) => cellKeyOf(cell)).toSorted());
  // The compared set is DERIVED from the two tables, not restated: a cell is diffed exactly when both sides exist.
  const compared = report
    .filter((row) => row.state === "same" || row.state === "differs")
    .map((row) => row.cell)
    .toSorted();
  const bothTables = Object.keys(OLD_OBSERVERS)
    .filter((key) => key in NEXT_OBSERVERS)
    .toSorted();
  expect(compared, "every cell both tables drive is diffed").toEqual(bothTables);
  expect(bothTables.length, "the tables drive at least one cell").toBeGreaterThan(0);
  expect(
    report.filter((row) => row.state === "one-sided"),
    "a cell only one table drives is a misconfigured table",
  ).toEqual([]);
  expect(
    report
      .filter((row) => row.state === "unported")
      .map((row) => row.cell)
      .toSorted(),
  ).toEqual(
    PARITY_CELLS.map((cell) => cellKeyOf(cell))
      .filter((cell) => !bothTables.includes(cell))
      .toSorted(),
  );
});

test("a difference is read, not guessed: today the two packages agree on every driven cell", async () => {
  const report = await parityReport(OBSERVERS);
  const differs = report.filter((row) => row.state === "differs");
  // A difference is either fixed or listed with its reason; the list is empty today, and this line is where a new one
  // must be justified rather than absorbed.
  expect(differs.map((row) => ({ cell: row.cell, old: row.oldText, next: row.nextText }))).toEqual([]);
});

test("one old observation is a real turn: a resolved window and a body on the wire", async () => {
  const observer = OLD_OBSERVERS["openai-compat/chat"];
  if (observer === undefined) {
    throw new Error("the old table has no openai-compat/chat observer");
  }
  const { resolved, body } = await observer({ wire: "openai-compat", task: "chat", expectation: { kind: "parity-only", why: "probe" } });
  if (resolved.kind !== "generation") {
    throw new Error(`the old chat arm resolved a ${resolved.kind} capability`);
  }
  expect(resolved.generation.context.window).toBeGreaterThan(0);
  // The captured body is the request the backend shaped, not a reply: it names a model and carries the history.
  expect(body).toMatchObject({ model: expect.any(String) });
  expect(JSON.stringify(body)).toContain("Say something.");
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

test("an entry nothing can drive yet says so, and only the one whose difference the factory owns", () => {
  const unobservable = DIVERGENCE_REGISTER.filter((entry) => entry.observable.kind === "no-surface");
  // Pinned: a defect that IS drivable may not hide behind "no surface", and the factory-owned one may not pretend a
  // body proves it. 4689's cache trio already reaches chat through our own raw write, so that is not its observable.
  expect(unobservable.map((entry) => entry.item)).toEqual([4689]);
  expect(unobservable.filter((entry) => (entry.observable.kind === "no-surface" ? entry.observable.why.trim() : "") === "").map((entry) => entry.item)).toEqual(
    [],
  );
});
