// substrate/hatch/layout — how one state's frames are arranged on the sheet a model draws: a grid in reading order,
// chosen among the plain size presets every image model takes so its cells are closest to the atlas cell's shape. An
// unused cell invites the model to fill it, so it is penalised. The grid only orders the poses and is the fallback cut;
// extraction finds the poses themselves. Derived from OpenAI's Apache-2.0 hatch-pet through the owner's hatch skill;
// see NOTICE in this directory.

import type { SizePresetName } from "@orb/contracts/imagery";
import { SIZE_PRESET_DIMENSIONS } from "@orb/contracts/imagery";
import type { Box } from "./raster.ts";

// One empty cell costs about as much as a cell 16% too wide.
const EMPTY_CELL_PENALTY = 0.15;
const MAX_SHEET_ROWS = 3;
/** The presets a layout picks from: the plain ones, which every image model takes. */
const LAYOUT_PRESETS = ["square", "landscape", "portrait"] as const satisfies readonly SizePresetName[];

/** A sheet's grid: `frames` poses in reading order on `columns` by `rows` cells of a `width` by `height` picture. */
export interface SheetLayout {
  readonly columns: number;
  readonly rows: number;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
}

export function sheetLayout(grid: { readonly columns: number; readonly rows: number; readonly frames: number }, width: number, height: number): SheetLayout {
  return { ...grid, width, height, cellWidth: width / grid.columns, cellHeight: height / grid.rows };
}

/** The sheet row a frame stands in. */
export function sheetRowOf(layout: SheetLayout, index: number): number {
  return Math.floor(index / layout.columns);
}

/** How many frames each sheet row holds, top to bottom; only the last can be short. */
export function rowLengths(layout: SheetLayout): readonly number[] {
  const full = Math.floor(layout.frames / layout.columns);
  const rest = layout.frames % layout.columns;
  return [...Array.from({ length: full }, () => layout.columns), ...(rest > 0 ? [rest] : [])];
}

/** The pixel box of a frame's cell. */
export function cellBox(layout: SheetLayout, index: number): Box {
  const column = index % layout.columns;
  const row = sheetRowOf(layout, index);
  return [
    Math.round(column * layout.cellWidth),
    Math.round(row * layout.cellHeight),
    Math.round((column + 1) * layout.cellWidth),
    Math.round((row + 1) * layout.cellHeight),
  ];
}

/** The preset and grid whose cells are closest to the atlas cell's shape, for `frames` poses. */
export function chooseLayout(
  frames: number,
  cell: { readonly width: number; readonly height: number },
): { readonly preset: SizePresetName; readonly layout: SheetLayout } {
  const target = cell.width / cell.height;
  let best: { readonly score: number; readonly preset: SizePresetName; readonly layout: SheetLayout } | undefined;
  for (const preset of LAYOUT_PRESETS) {
    const { width, height } = SIZE_PRESET_DIMENSIONS[preset];
    for (let rows = 1; rows <= MAX_SHEET_ROWS; rows += 1) {
      const columns = Math.ceil(frames / rows);
      const empty = columns * rows - frames;
      const aspect = width / columns / (height / rows);
      const score = Math.abs(Math.log(aspect / target)) + EMPTY_CELL_PENALTY * empty;
      // A whole empty sheet row is never a layout; on a tie the earlier preset and the fewer rows win.
      if (empty < columns && (best === undefined || score < best.score - Number.EPSILON)) {
        best = { score, preset, layout: sheetLayout({ columns, rows, frames }, width, height) };
      }
    }
  }
  if (best === undefined) {
    throw new Error(`no sheet layout holds ${String(frames)} frames`);
  }
  return { preset: best.preset, layout: best.layout };
}
