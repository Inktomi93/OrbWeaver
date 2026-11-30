// substrate/hatch/register — placing a row's cut poses into atlas cells as one unit: one scale, one ground line and one
// body position for the whole row. Fitting each frame to its cell on its own is what makes sprites pop, so there is no
// per-frame mode. The body is found by sliding each frame's column silhouette over the first frame's until they share
// the most area, which a raised limb cannot drag; room is measured on each side of the body separately, so a limb out
// to one side costs only its own width. A `source` row (a jump) keeps each pose's height above the lowest pose of its
// sheet row. Other rows are matched to the reference row's size when they fit. Derived from OpenAI's Apache-2.0
// hatch-pet through the owner's hatch skill; see NOTICE in this directory.

import type { FrameCut } from "./poses.ts";
import type { Rgba } from "./raster.ts";
import { binarizeAlpha, blankRgba, columnProfile, flipRgba, pasteRgba, resizeRgba } from "./raster.ts";

/** Empty pixels kept between a frame and its cell's edge. */
export const CELL_PADDING = 6;
const MAX_SCALE = 1;
// A row within this much of the reference size is at the reference size; resampling moves it that far anyway.
const SIZE_MATCH_TOLERANCE = 0.02;
const HALF = 2;

/** A pose-tolerant size for a row: the square root of its median visible area. A raised limb changes a box a lot and an
 *  area hardly at all. */
export function linearSize(cuts: readonly { readonly mass: number }[]): number {
  const masses = cuts.map((item) => item.mass).toSorted((a, b) => a - b);
  const middle = Math.floor(masses.length / HALF);
  const median = masses.length % HALF === 1 ? (masses[middle] ?? 0) : ((masses[middle - 1] ?? 0) + (masses[middle] ?? 0)) / HALF;
  return Math.sqrt(median);
}

/** The shift at which two column silhouettes share the most area: `profile[n + lag]` matches `reference[n]`. Shared
 *  area cannot be raised by mass only one frame has, so a pose that is the reference plus a raised limb scores its best
 *  exactly where the bodies coincide. */
export function overlapLag(profile: Float64Array, reference: Float64Array): number {
  let bestLag = 0;
  let best = -1;
  for (let lag = -(reference.length - 1); lag < profile.length; lag += 1) {
    let shared = 0;
    for (let n = Math.max(0, -lag); n < Math.min(reference.length, profile.length - lag); n += 1) {
      shared += Math.min(profile[n + lag] ?? 0, reference[n] ?? 0);
    }
    if (shared > best) {
      bestLag = lag;
      best = shared;
    }
  }
  return bestLag;
}

// The x of one and the same body point in every frame, on the sheet: every frame aligned to the first.
function bodyAnchors(cuts: readonly FrameCut[]): readonly number[] {
  const profiles = cuts.map((item) => columnProfile(item.pixels));
  const first = cuts[0];
  const reference = profiles[0];
  if (first === undefined || reference === undefined) {
    return [];
  }
  const origin = first.centroidX - first.box[0];
  return cuts.map((item, index) => item.box[0] + origin + overlapLag(profiles[index] ?? reference, reference));
}

export interface RowRegistration {
  readonly scale: number;
  readonly fitScale: number;
  /** The row could not be drawn at the reference size and was shrunk to fit. */
  readonly sizeClamped: boolean;
  /** The poses are smaller than the cell wants; they were not enlarged. */
  readonly upscaleRefused: boolean;
  readonly linearSize: number;
  /** The row's size once placed: what every other row is matched to when this is the reference row. */
  readonly registeredSize: number;
  /** The largest pose over the smallest, by the square root of visible area. */
  readonly frameSizeRatio: number;
  readonly bodyX: number;
}

export interface RegisterOptions {
  readonly anchor: "baseline" | "source";
  /** The reference row's registered size, for every row but the reference itself. */
  readonly targetSize?: number | undefined;
  /** How much of what would fit the reference row is drawn at, leaving headroom for a jump. */
  readonly fill?: number | undefined;
}

// Each pose's height above the lowest pose of its sheet row, for a jump; zero on the ground line otherwise.
function liftsOf(cuts: readonly FrameCut[], anchor: RegisterOptions["anchor"]): readonly number[] {
  if (anchor === "baseline") {
    return cuts.map(() => 0);
  }
  const ground = new Map<number, number>();
  for (const item of cuts) {
    ground.set(item.sheetRow, Math.max(ground.get(item.sheetRow) ?? 0, item.box[3]));
  }
  return cuts.map((item) => (ground.get(item.sheetRow) ?? item.box[3]) - item.box[3]);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** Place every frame of a row into a cell of `cell` size with one scale, one ground line and one body position. */
export function registerRow(
  cuts: readonly FrameCut[],
  cell: { readonly width: number; readonly height: number },
  options: RegisterOptions,
): { readonly frames: readonly Rgba[]; readonly report: RowRegistration } {
  const lifts = liftsOf(cuts, options.anchor);
  const anchors = bodyAnchors(cuts);
  const reachLeft = Math.max(...cuts.map((item, index) => (anchors[index] ?? 0) - item.box[0]));
  const reachRight = Math.max(...cuts.map((item, index) => item.box[2] - (anchors[index] ?? 0)));
  const tallest = Math.max(...cuts.map((item, index) => item.box[3] - item.box[1] + (lifts[index] ?? 0)));
  const fit = Math.min((cell.width - HALF * CELL_PADDING) / (reachLeft + reachRight), (cell.height - HALF * CELL_PADDING) / tallest);
  const size = linearSize(cuts);
  const wanted = options.targetSize === undefined ? fit * (options.fill ?? 1) : options.targetSize / size;
  const scale = Math.min(wanted, fit, MAX_SCALE);
  // The body sits at the cell's centre whenever the row fits that way, so it does not move when the pet changes state.
  const bodyX = clamp(cell.width / HALF, CELL_PADDING + reachLeft * scale, cell.width - CELL_PADDING - reachRight * scale);
  const frames = cuts.map((item, index) => {
    const width = Math.max(1, Math.round((item.box[2] - item.box[0]) * scale));
    const height = Math.max(1, Math.round((item.box[3] - item.box[1]) * scale));
    const sprite = resizeRgba(item.pixels, width, height);
    const left = clamp(Math.round(bodyX - ((anchors[index] ?? 0) - item.box[0]) * scale), 0, cell.width - width);
    const bottom = cell.height - CELL_PADDING - Math.round((lifts[index] ?? 0) * scale);
    const frame = blankRgba(cell.width, cell.height);
    pasteRgba(frame, sprite, left, clamp(bottom - height, 0, cell.height - height));
    binarizeAlpha(frame);
    return frame;
  });
  const sizes = cuts.map((item) => Math.sqrt(item.mass));
  return {
    frames,
    report: {
      scale,
      fitScale: fit,
      sizeClamped: options.targetSize !== undefined && wanted > fit * (1 + SIZE_MATCH_TOLERANCE),
      upscaleRefused: Math.min(wanted, fit) > MAX_SCALE,
      linearSize: size,
      registeredSize: size * scale,
      frameSizeRatio: Math.max(...sizes) / Math.min(...sizes),
      bodyX,
    },
  };
}

/** A row mirrored frame by frame: each frame flips in place, so the frame order and the gait's timing are kept. */
export function mirrorFrames(frames: readonly Rgba[]): readonly Rgba[] {
  return frames.map(flipRgba);
}
