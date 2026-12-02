// A drawn pet sheet of the pose grid's size plays every pose: the grid a sheet is checked against is the placeholder atlas's
// own, row for row, so each pose's row lies inside a sheet of that size and plays no more frames than it has columns.
// The grid derives its row count and height from BUDDY_OWN_SHEET_ROWS, so a row added there without the atlas growing to
// hold it fails here rather than at a drawing's expense.
// @subject packages/ui/src/art/buddy-sheet/index.ts

import { BUDDY_OWN_SHEET_GRID, BUDDY_OWN_SHEET_POSES, BUDDY_OWN_SHEET_ROWS, BUDDY_POSES } from "@orb/contracts/buddy";
import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { expect, test } from "@orb/testkit/node";
import { BUDDY_PLACEHOLDER_SHEET } from "@orb/ui/buddy-sheet";

const { atlas } = BUDDY_PLACEHOLDER_SHEET;

test("the grid a drawn sheet is checked against is the atlas the sheet plays through", () => {
  expect({ columns: atlas.columns, rows: atlas.rows, cell: atlas.cell, width: atlas.width, height: atlas.height }).toEqual({
    columns: BUDDY_OWN_SHEET_GRID.columns,
    rows: BUDDY_OWN_SHEET_GRID.rows,
    cell: { width: BUDDY_OWN_SHEET_GRID.cellWidth, height: BUDDY_OWN_SHEET_GRID.cellHeight },
    width: BUDDY_OWN_SHEET_GRID.columns * BUDDY_OWN_SHEET_GRID.cellWidth,
    height: BUDDY_OWN_SHEET_GRID.rows * BUDDY_OWN_SHEET_GRID.cellHeight,
  });
  // The prompt asks for the rows in this order, so each row's name is its index in the atlas.
  expect(BUDDY_OWN_SHEET_ROWS.map((name) => atlas.states.find((state) => state.name === name)?.row)).toEqual(BUDDY_OWN_SHEET_ROWS.map((_, index) => index));
});

test("every pose plays a row and as many frames as a sheet of the grid's size holds", () => {
  const pack = defineSpritePack({ ...BUDDY_PLACEHOLDER_SHEET, poses: BUDDY_OWN_SHEET_POSES });
  for (const pose of BUDDY_POSES) {
    const { row, frames } = pack.rows[pose];
    expect({ pose, row: row < BUDDY_OWN_SHEET_GRID.rows, frames: frames >= 1 && frames <= BUDDY_OWN_SHEET_GRID.columns }).toEqual({
      pose,
      row: true,
      frames: true,
    });
  }
});
