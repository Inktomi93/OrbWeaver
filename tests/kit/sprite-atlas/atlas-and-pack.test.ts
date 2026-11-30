// A sprite atlas parses only when its rows fit its sheet and their timings, and a pack binds only when every pose names
// a row its atlas has.
// @subject packages/kit/src/sprite-atlas/index.ts

import { defineSpritePack, parseSpriteAtlas } from "@orb/kit/sprite-atlas";
import { expect, test } from "@orb/testkit/node";
import { ZodError } from "zod";

const CELL = { width: 10, height: 20 };

function atlas(states: readonly object[], over: Record<string, unknown> = {}): unknown {
  return { contract: "test-pack", cell: CELL, columns: 3, rows: 2, width: 30, height: 40, states, ...over };
}

const IDLE = { name: "idle", row: 0, frames: 2, ["durations_ms"]: [100, 200] };
const WALK = { name: "walk", row: 1, frames: 3, ["durations_ms"]: [50, 50, 50] };

test("a self-consistent atlas parses its rows with camelCase timings", () => {
  const parsed = parseSpriteAtlas(atlas([IDLE, WALK]));
  expect(parsed.states).toEqual([
    { name: "idle", row: 0, frames: 2, durationsMs: [100, 200] },
    { name: "walk", row: 1, frames: 3, durationsMs: [50, 50, 50] },
  ]);
});

test("an atlas whose sheet, rows or timings disagree does not parse", () => {
  const refused = [
    atlas([IDLE, WALK], { width: 31 }),
    atlas([IDLE, { ...WALK, row: 0 }]),
    atlas([IDLE, { ...WALK, name: "idle" }]),
    atlas([IDLE, { ...WALK, row: 2 }]),
    atlas([IDLE, { ...WALK, frames: 4, ["durations_ms"]: [1, 1, 1, 1] }]),
    atlas([IDLE, { ...WALK, ["durations_ms"]: [50, 50] }]),
  ];
  for (const document of refused) {
    expect(() => parseSpriteAtlas(document)).toThrow(ZodError);
  }
  expect(() => parseSpriteAtlas(atlas([IDLE, WALK]))).not.toThrow();
});

test("a pack binds each pose to the row its table names, and refuses a row the atlas lacks", () => {
  const parsed = parseSpriteAtlas(atlas([IDLE, WALK]));
  const pack = defineSpritePack({ url: "sheet.png", atlas: parsed, poses: { rest: "idle", move: "walk" } });
  expect(pack.rows.rest.row).toBe(0);
  expect(pack.rows.move.row).toBe(1);
  expect(() => defineSpritePack({ url: "sheet.png", atlas: parsed, poses: { rest: "idle", move: "run" } })).toThrow(/"run"/u);
});
