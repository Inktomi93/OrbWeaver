// @subject packages/inference-next/src/backends/wire/unmodelled-witness.ts
// The names an unmodelled thing carries come from vendor bytes, so the structures that hold them are bounded: a turn names
// at most `MAX_WITNESSES_PER_TURN` things, a name is cut at `MAX_WITNESS_NAME_LENGTH`, and a backend's log-once memory
// holds at most `MAX_LOGGED_WITNESSES` ids with the oldest forgotten first.
import { expect, test } from "@orb/testkit/node";
import {
  createWitnessLog,
  MAX_LOGGED_WITNESSES,
  MAX_WITNESS_NAME_LENGTH,
  MAX_WITNESSES_PER_TURN,
  witnessBook,
} from "#inference-next/backends/wire/unmodelled-witness.ts";

test("a vendor that varies its names forgets the oldest logged id instead of growing the set, and a recent id still logs once", () => {
  const log = createWitnessLog();
  const id = (n: number): string => `route|delta key|future_${String(n)}`;
  expect(log.firstSighting(id(0))).toBe(true);
  expect(log.firstSighting(id(0)), "positive control: a remembered id is not new").toBe(false);
  for (let n = 1; n <= MAX_LOGGED_WITNESSES; n += 1) {
    expect(log.firstSighting(id(n))).toBe(true);
  }
  expect(log.firstSighting(id(MAX_LOGGED_WITNESSES)), "the newest id is still remembered").toBe(false);
  expect(log.firstSighting(id(0)), "the oldest id was forgotten to keep the set at its limit").toBe(true);
});

test("a turn names at most the per-turn limit, counts a repeat once, cuts a long name, and says it stopped naming", () => {
  const book = witnessBook();
  book.add("delta key", "x".repeat(MAX_WITNESS_NAME_LENGTH * 3));
  book.add("delta key", "x".repeat(MAX_WITNESS_NAME_LENGTH * 3));
  expect(book.report().things, "a repeat is one thing, and the name is cut").toEqual([{ kind: "delta key", name: "x".repeat(MAX_WITNESS_NAME_LENGTH) }]);
  expect(book.report().truncated).toBe(false);

  for (let n = 0; n < MAX_WITNESSES_PER_TURN * 2; n += 1) {
    book.add("frame type", `future_${String(n)}`);
  }
  const report = book.report();
  expect(report.things).toHaveLength(MAX_WITNESSES_PER_TURN);
  expect(report.truncated).toBe(true);
});
