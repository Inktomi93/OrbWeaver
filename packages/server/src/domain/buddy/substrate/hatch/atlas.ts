// substrate/hatch/atlas — packing registered frames into the made-your-own atlas, and validating the packed sheet
// against its contract. What the packer guarantees by construction (the size, binary alpha, no colour under a
// transparent pixel, empty unused cells) is checked as an invariant and throws: a breach is a fault, not something a
// user can redraw away. What a model can get wrong is reported per row as a problem the user can act on, with the
// thresholds the hatch skill measured. Derived from OpenAI's Apache-2.0 hatch-pet through the owner's hatch skill; see
// NOTICE in this directory.

import type { BuddyHatchRowProblem, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_ATLAS, BUDDY_OWN_SHEET_ROWS, BUDDY_OWN_SHEET_STATES } from "@orb/contracts/buddy";
import type { HatchKey } from "./matte.ts";
import { keyTintedPixels } from "./matte.ts";
import type { Rgba } from "./raster.ts";
import { ALPHA, BINARY_ALPHA_CUT, blankRgba, CHANNELS, columnProfile, cropRgba, maskBox, OPAQUE, pasteRgba, visibleMask } from "./raster.ts";
import { overlapLag } from "./register.ts";

const { cell, columns } = BUDDY_OWN_SHEET_ATLAS;
const CELL_AREA = cell.width * cell.height;
/** The row every other row's size and outline is compared with. */
export const SIZE_REFERENCE_ROW = "idle" satisfies BuddyOwnSheetRow;

// hatch-pet's cell thresholds: a used cell holds at least this many pixels, and no drawn character fills almost the
// whole cell or almost all of its own box, which only an un-keyed slab of background does.
const MIN_USED_PIXELS = 50;
const NEAR_OPAQUE_FRACTION = 0.95;
const SOLID_BOX_FRACTION = 0.98;
// A handful of tinted pixels in a cell is invisible; more reads as a coloured speck.
const KEY_TINT_CELL_LIMIT = 12;
// Registration gives a row one ground line and one body position, so these trip only on a frame placed some other way.
const GROUND_TOLERANCE_PX = 2;
const BODY_DRIFT_TOLERANCE_PX = 3;
// Largest over smallest frame of a row by the square root of visible area. A pose change moves it a little; a model
// that draws a jump as near and far, or a slump as a smaller character, moves it far past the error bound, and a row
// has one scale, so registration cannot repair it.
const ROW_SIZE_RATIO_LIMIT = 1.15;
const ROW_SIZE_RATIO_ERROR = 1.25;
const CROSS_ROW_SIZE_TOLERANCE = 0.1;
// The share of the combined silhouette by which a frame's outline differs from the resting still. Rows whose beats a
// model ignored measured 5 to 9%; sound rows measure 13 to 17%.
const SAME_AS_REST_LIMIT = 0.1;
// Two frames differ at a pixel when any channel moves by more than this.
const DIFF_CHANNEL_THRESHOLD = 24;
const INERT_LOOP_FRACTION = 0.002;
const LOOP_POP_RATIO = 3;
const MIN_LOOP_FRAMES = 3;
const HALF = 2;
const BLUE = 2;

/** One problem the validator found in a row. */
export interface RowProblem {
  readonly row: BuddyOwnSheetRow;
  readonly problem: BuddyHatchRowProblem;
}

function cellOf(atlas: Rgba, row: number, column: number): Rgba {
  return cropRgba(atlas, [column * cell.width, row * cell.height, (column + 1) * cell.width, (row + 1) * cell.height]);
}

/** Paste each row's registered frames into the atlas, left to right from column 0. */
export function packAtlas(rows: ReadonlyMap<BuddyOwnSheetRow, readonly Rgba[]>): Rgba {
  const atlas = blankRgba(BUDDY_OWN_SHEET_ATLAS.width, BUDDY_OWN_SHEET_ATLAS.height);
  for (const [row, name] of BUDDY_OWN_SHEET_ROWS.entries()) {
    const frames = rows.get(name) ?? [];
    if (frames.length !== BUDDY_OWN_SHEET_STATES[name].durationsMs.length) {
      throw new Error(`the ${name} row needs ${String(BUDDY_OWN_SHEET_STATES[name].durationsMs.length)} frames, not ${String(frames.length)}`);
    }
    for (const [column, frame] of frames.entries()) {
      // Frames are never resized here: a row's scale is decided once, at registration.
      if (frame.width !== cell.width || frame.height !== cell.height) {
        throw new Error(`a ${name} frame is ${String(frame.width)}x${String(frame.height)}, not the cell's size`);
      }
      pasteRgba(atlas, frame, column * cell.width, row * cell.height);
    }
  }
  return atlas;
}

function assertBinaryAlpha(atlas: Rgba): void {
  for (let offset = 0; offset < atlas.data.length; offset += CHANNELS) {
    const alpha = atlas.data[offset + ALPHA] ?? 0;
    const coloured = atlas.data[offset] !== 0 || atlas.data[offset + 1] !== 0 || atlas.data[offset + BLUE] !== 0;
    if ((alpha !== 0 && alpha !== OPAQUE) || (alpha === 0 && coloured)) {
      throw new Error("the packed sheet carries partial alpha or colour under a transparent pixel");
    }
  }
}

// What the packer guarantees: the contract's size, binary alpha with no colour under alpha 0, and empty unused cells.
function assertPacked(atlas: Rgba): void {
  if (atlas.width !== BUDDY_OWN_SHEET_ATLAS.width || atlas.height !== BUDDY_OWN_SHEET_ATLAS.height) {
    throw new Error(`the packed sheet is ${String(atlas.width)}x${String(atlas.height)}, not the atlas's size`);
  }
  assertBinaryAlpha(atlas);
  for (const [row, name] of BUDDY_OWN_SHEET_ROWS.entries()) {
    for (let column = BUDDY_OWN_SHEET_STATES[name].durationsMs.length; column < columns; column += 1) {
      if (maskBox(visibleMask(cellOf(atlas, row, column))) !== null) {
        throw new Error(`the ${name} row's unused cell ${String(column)} is not empty`);
      }
    }
  }
}

interface FrameMetrics {
  readonly used: number;
  readonly bottom: number;
  readonly boxArea: number;
  readonly linearSize: number;
}

function frameMetrics(frame: Rgba): FrameMetrics {
  const visible = visibleMask(frame);
  const box = maskBox(visible) ?? [0, 0, 0, 0];
  let alpha = 0;
  let used = 0;
  for (let index = 0; index < visible.bits.length; index += 1) {
    alpha += frame.data[index * CHANNELS + ALPHA] ?? 0;
    used += visible.bits[index] ?? 0;
  }
  return { used, bottom: box[3], boxArea: (box[2] - box[0]) * (box[3] - box[1]), linearSize: Math.sqrt(alpha / OPAQUE) };
}

function changedPixels(first: Rgba, second: Rgba): number {
  let changed = 0;
  for (let offset = 0; offset < first.data.length; offset += CHANNELS) {
    for (let channel = 0; channel < CHANNELS; channel += 1) {
      if (Math.abs((first.data[offset + channel] ?? 0) - (second.data[offset + channel] ?? 0)) > DIFF_CHANNEL_THRESHOLD) {
        changed += 1;
        break;
      }
    }
  }
  return changed;
}

function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / HALF);
  return sorted.length % HALF === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / HALF;
}

// The share of the combined silhouette by which `shape` differs from `rest`.
function silhouetteChange(shape: Rgba, rest: Rgba): number {
  let either = 0;
  let one = 0;
  for (let offset = ALPHA; offset < shape.data.length; offset += CHANNELS) {
    const a = (shape.data[offset] ?? 0) >= BINARY_ALPHA_CUT;
    const b = (rest.data[offset] ?? 0) >= BINARY_ALPHA_CUT;
    either += a || b ? 1 : 0;
    one += a === b ? 0 : 1;
  }
  return one / Math.max(1, either);
}

// A row's emptiness, slab and tint problems. An empty frame is the only one, since nothing else can be measured.
function cellProblems(frames: readonly Rgba[], metrics: readonly FrameMetrics[], key: HatchKey | null): readonly BuddyHatchRowProblem[] {
  if (metrics.some((frame) => frame.used < MIN_USED_PIXELS)) {
    return ["empty-frame"];
  }
  const problems: BuddyHatchRowProblem[] = [];
  if (metrics.some((frame) => frame.used > CELL_AREA * NEAR_OPAQUE_FRACTION || frame.used >= SOLID_BOX_FRACTION * frame.boxArea)) {
    problems.push("background-kept");
  }
  if (key !== null && frames.some((frame) => keyTintedPixels(frame, key) > KEY_TINT_CELL_LIMIT)) {
    problems.push("key-tint");
  }
  return problems;
}

function placementProblems(name: BuddyOwnSheetRow, frames: readonly Rgba[], metrics: readonly FrameMetrics[]): readonly BuddyHatchRowProblem[] {
  const problems: BuddyHatchRowProblem[] = [];
  const bottoms = metrics.map((frame) => frame.bottom);
  if (BUDDY_OWN_SHEET_STATES[name].anchor === "source") {
    if (Math.max(...bottoms) === Math.min(...bottoms)) {
      problems.push("never-leaves-ground");
    }
  } else if (Math.max(...bottoms) - Math.min(...bottoms) > GROUND_TOLERANCE_PX) {
    problems.push("ground-drifts");
  }
  const profiles = frames.map(columnProfile);
  const reference = profiles[0] ?? new Float64Array(0);
  const shifts = profiles.map((profile) => overlapLag(profile, reference));
  if (Math.max(...shifts) - Math.min(...shifts) > BODY_DRIFT_TOLERANCE_PX) {
    problems.push("body-drifts");
  }
  const sizes = metrics.map((frame) => frame.linearSize);
  const ratio = Math.max(...sizes) / Math.min(...sizes);
  if (ratio > ROW_SIZE_RATIO_ERROR) {
    problems.push("scale-changes");
  } else if (ratio > ROW_SIZE_RATIO_LIMIT) {
    problems.push("scale-drifts");
  }
  return problems;
}

function loopProblems(frames: readonly Rgba[]): readonly BuddyHatchRowProblem[] {
  const steps = frames.map((frame, index) => changedPixels(frame, frames[(index + 1) % frames.length] ?? frame));
  const inner = steps.slice(0, -1);
  const problems: BuddyHatchRowProblem[] = [];
  if (frames.length > 1 && inner.includes(0)) {
    problems.push("frames-repeat");
  }
  if (frames.length >= MIN_LOOP_FRAMES) {
    if (Math.max(...inner) < INERT_LOOP_FRACTION * CELL_AREA) {
      problems.push("barely-moves");
    }
    const typical = median(inner);
    if (typical > 0 && (steps.at(-1) ?? 0) > LOOP_POP_RATIO * typical) {
      problems.push("loop-jumps");
    }
  }
  return problems;
}

/** Validate a packed sheet: throws on a breach of what the packer guarantees, and answers each row's problems. `key`
 *  is the chroma key the rows were drawn on, or `null` when every row had its own alpha. */
export function validateAtlas(atlas: Rgba, key: HatchKey | null): readonly RowProblem[] {
  assertPacked(atlas);
  const problems: RowProblem[] = [];
  const restRow = BUDDY_OWN_SHEET_ROWS.indexOf(SIZE_REFERENCE_ROW);
  const rest = cellOf(atlas, restRow, 0);
  const sizes = new Map<BuddyOwnSheetRow, number>();
  for (const [row, name] of BUDDY_OWN_SHEET_ROWS.entries()) {
    const frames = BUDDY_OWN_SHEET_STATES[name].durationsMs.map((_, column) => cellOf(atlas, row, column));
    const metrics = frames.map(frameMetrics);
    const broken = cellProblems(frames, metrics, key);
    problems.push(...broken.map((problem) => ({ row: name, problem })));
    if (broken.includes("empty-frame")) {
      continue;
    }
    problems.push(...[...placementProblems(name, frames, metrics), ...loopProblems(frames)].map((problem) => ({ row: name, problem })));
    sizes.set(name, median(metrics.map((frame) => frame.linearSize)));
    if (name !== SIZE_REFERENCE_ROW && Math.max(...frames.map((frame) => silhouetteChange(frame, rest))) < SAME_AS_REST_LIMIT) {
      problems.push({ row: name, problem: "reads-as-idle" });
    }
  }
  const restSize = sizes.get(SIZE_REFERENCE_ROW);
  for (const [name, size] of sizes) {
    if (restSize !== undefined && Math.abs(size / restSize - 1) > CROSS_ROW_SIZE_TOLERANCE) {
      problems.push({ row: name, problem: "size-differs" });
    }
  }
  return problems;
}
