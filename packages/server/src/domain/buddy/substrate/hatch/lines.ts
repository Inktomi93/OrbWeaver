// substrate/hatch/lines — erasing the straight lines a model draws into a sheet (a floor under the feet, cell borders)
// before anything is measured. Left in, a floor line joins every pose into one shape and sets the row's scale, so the pet
// is drawn smaller than the cell allows.
//
// A stroke is a line when it is thin (fewer than `thickness` pixels across) and long once its gaps are bridged. Where a
// limb stands in front of a line the line's pixels sit in the limb's column and are not thin, so they stay; in the rows
// the line occupies only what passes right through is kept, which trims a foot that ends on the line by at most the
// line's thickness. Derived from the owner's hatch skill; see NOTICE in this directory.

import type { SheetLayout } from "./layout.ts";
import type { Mask, Rgba } from "./raster.ts";
import { ALPHA, CHANNELS, countMask, transposeMask, visibleMask } from "./raster.ts";

// Fractions of the sheet cell's shorter side: a line is at most this thick, its gaps (and a limb in front of it) are
// bridged up to this long, and it runs at least this far.
const LINE_MAX_THICKNESS = 0.025;
const LINE_BRIDGE = 0.12;
const LINE_MIN_LENGTH = 0.25;
const MIN_THICKNESS_PX = 3;
const HALF = 2;

// Mark the runs of row `y` at least `minimum` long.
function markRuns(mask: Mask, y: number, minimum: number, bits: Uint8Array): void {
  let start = -1;
  for (let x = 0; x <= mask.width; x += 1) {
    const set = x < mask.width && mask.bits[y * mask.width + x] === 1;
    if (set && start < 0) {
      start = x;
    } else if (!set && start >= 0) {
      if (x - start >= minimum) {
        bits.fill(1, y * mask.width + start, y * mask.width + x);
      }
      start = -1;
    }
  }
}

// The pixels on a horizontal run of set pixels at least `minimum` long.
function longRuns(mask: Mask, minimum: number): Mask {
  const bits = new Uint8Array(mask.bits.length);
  for (let y = 0; y < mask.height; y += 1) {
    markRuns(mask, y, minimum, bits);
  }
  return { width: mask.width, height: mask.height, bits };
}

function combine(a: Mask, b: Mask, both: boolean): Mask {
  const bits = new Uint8Array(a.bits.length);
  for (let index = 0; index < bits.length; index += 1) {
    const x = a.bits[index] === 1;
    const y = b.bits[index] === 1;
    bits[index] = (both ? x && y : x || y) ? 1 : 0;
  }
  return { width: a.width, height: a.height, bits };
}

function and(a: Mask, b: Mask): Mask {
  return combine(a, b, true);
}

function or(a: Mask, b: Mask): Mask {
  return combine(a, b, false);
}

function not(a: Mask): Mask {
  const bits = new Uint8Array(a.bits.length);
  for (let index = 0; index < bits.length; index += 1) {
    bits[index] = a.bits[index] === 1 ? 0 : 1;
  }
  return { width: a.width, height: a.height, bits };
}

// Spread a mask's rows up and down by `reach`, so the ragged edge rows of a line count with the solid rows beside them.
function smearRows(rows: readonly boolean[], reach: number): boolean[] {
  return rows.map((_, y) => rows.slice(Math.max(0, y - reach), y + reach + 1).some(Boolean));
}

// Each pixel set when any pixel within `reach` rows above or below it is: a running count down each column.
function smear(mask: Mask, reach: number): Mask {
  const { width, height } = mask;
  const bits = new Uint8Array(mask.bits.length);
  const counts = new Int32Array(width);
  const step = (y: number, change: number): void => {
    if (y < 0 || y >= height) {
      return;
    }
    for (let x = 0; x < width; x += 1) {
      counts[x] = (counts[x] ?? 0) + change * (mask.bits[y * width + x] ?? 0);
    }
  };
  for (let y = -reach; y < height; y += 1) {
    step(y + reach, 1);
    step(y - reach - 1, -1);
    for (let x = 0; y >= 0 && x < width; x += 1) {
      bits[y * width + x] = (counts[x] ?? 0) > 0 ? 1 : 0;
    }
  }
  return { width, height, bits };
}

function rowCounts(mask: Mask): number[] {
  const counts = new Array<number>(mask.height).fill(0);
  for (let index = 0; index < mask.bits.length; index += 1) {
    if (mask.bits[index] === 1) {
      const y = Math.floor(index / mask.width);
      counts[y] = (counts[y] ?? 0) + 1;
    }
  }
  return counts;
}

// Runs of consecutive row numbers.
function bands(rows: readonly number[]): number[][] {
  const out: number[][] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (last !== undefined && last.at(-1) === row - 1) {
      last.push(row);
    } else {
      out.push([row]);
    }
  }
  return out;
}

// Column `x` of a band: what is not set both above and below the band goes with the line.
function throughColumn(mask: Mask, lines: Mask, x: number, [top, bottom]: readonly [number, number]): void {
  const above = top > 0 && mask.bits[(top - 1) * mask.width + x] === 1;
  const below = bottom < mask.height && mask.bits[bottom * mask.width + x] === 1;
  if (above && below) {
    return;
  }
  for (let y = top; y < bottom; y += 1) {
    if (mask.bits[y * mask.width + x] === 1) {
      lines.bits[y * mask.width + x] = 1;
    }
  }
}

// In the rows a line occupies, everything not set both above and below the band goes with the line.
function throughBands(mask: Mask, lines: Mask, lineRows: readonly boolean[], length: number): void {
  const counts = rowCounts(lines);
  const core = lineRows.flatMap((isLine, y) => (isLine && (counts[y] ?? 0) >= Math.floor(length / HALF) ? [y] : []));
  for (const band of bands(core)) {
    const span = [band[0] ?? 0, (band.at(-1) ?? 0) + 1] as const;
    for (let x = 0; x < mask.width; x += 1) {
      throughColumn(mask, lines, x, span);
    }
  }
}

/** The pixels of thin, long, horizontal strokes in `mask`. */
export function horizontalLines(mask: Mask, thickness: number, bridge: number, length: number): Mask {
  const thin = and(mask, not(transposeMask(longRuns(transposeMask(mask), thickness))));
  const reach = Math.floor(thickness / HALF);
  const band = smear(thin, reach);
  const bridged = or(band, and(not(band), not(longRuns(not(band), bridge + 1))));
  const long = longRuns(bridged, length);
  const lineRows = smearRows(
    rowCounts(long).map((count) => count > 0),
    reach,
  );
  const lines: Mask = {
    width: mask.width,
    height: mask.height,
    bits: thin.bits.map((bit, index) => (lineRows[Math.floor(index / mask.width)] === true ? bit : 0)),
  };
  throughBands(mask, lines, lineRows, length);
  return lines;
}

/** Erase the straight floor lines and cell borders a model drew into a matted sheet. Answers how many pixels went. */
export function removeGuideLines(image: Rgba, layout: SheetLayout): number {
  const unit = Math.min(layout.cellWidth, layout.cellHeight);
  const thickness = Math.max(MIN_THICKNESS_PX, Math.round(unit * LINE_MAX_THICKNESS));
  const bridge = Math.round(unit * LINE_BRIDGE);
  const length = Math.round(unit * LINE_MIN_LENGTH);
  const visible = visibleMask(image);
  const lines = or(horizontalLines(visible, thickness, bridge, length), transposeMask(horizontalLines(transposeMask(visible), thickness, bridge, length)));
  for (let index = 0; index < lines.bits.length; index += 1) {
    if (lines.bits[index] === 1) {
      image.data.fill(0, index * CHANNELS, index * CHANNELS + ALPHA + 1);
    }
  }
  return countMask(lines);
}
