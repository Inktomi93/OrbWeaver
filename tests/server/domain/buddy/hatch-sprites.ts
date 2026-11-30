// Sprites drawn in code for the hatch run's cases: a round pet with an outline and a marker square, in poses on a sheet
// of grid cells. A case measures where the marker landed instead of guessing from the silhouette.
import type { BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_STATES } from "@orb/contracts/buddy";
import type { Rgba } from "#server/domain/buddy/substrate/hatch/raster.ts";
import { blankRgba } from "#server/domain/buddy/substrate/hatch/raster.ts";

export type Color = readonly [number, number, number, number];
export const BODY: Color = [150, 150, 150, 255];
export const OUTLINE: Color = [30, 30, 30, 255];
// A square of a colour nothing else uses, painted on the body, so a case can measure where the body landed and how
// large it was drawn without guessing from the silhouette.
export const MARKER: Color = [40, 200, 90, 255];
const MARKER_SIDE = 60;
export const MAGENTA: Color = [255, 0, 255, 255];
export const SLOT = 400;

export function canvas(width: number, height: number, background?: Color): Rgba {
  const image = blankRgba(width, height);
  if (background !== undefined) {
    for (let offset = 0; offset < image.data.length; offset += 4) {
      image.data.set(background, offset);
    }
  }
  return image;
}

export type Rect = readonly [number, number, number, number];

// Both ends inclusive, as a drawing library spells a box.
export function fillRect(image: Rgba, [x0, y0, x1, y1]: Rect, color: Color): void {
  for (let y = Math.max(0, y0); y <= Math.min(image.height - 1, y1); y += 1) {
    for (let x = Math.max(0, x0); x <= Math.min(image.width - 1, x1); x += 1) {
      image.data.set(color, (y * image.width + x) * 4);
    }
  }
}

export function fillEllipse(image: Rgba, [x0, y0, x1, y1]: Rect, color: Color): void {
  const cx = (x0 + x1 + 1) / 2;
  const cy = (y0 + y1 + 1) / 2;
  const rx = (x1 + 1 - x0) / 2;
  const ry = (y1 + 1 - y0) / 2;
  for (let y = Math.max(0, y0); y <= Math.min(image.height - 1, y1); y += 1) {
    for (let x = Math.max(0, x0); x <= Math.min(image.width - 1, x1); x += 1) {
      if (((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1) {
        image.data.set(color, (y * image.width + x) * 4);
      }
    }
  }
}

const OUTLINE_WIDTH = 6;

function outlined(image: Rgba, [x0, y0, x1, y1]: Rect, shape: typeof fillRect): void {
  shape(image, [x0, y0, x1, y1], OUTLINE);
  shape(image, [x0 + OUTLINE_WIDTH, y0 + OUTLINE_WIDTH, x1 - OUTLINE_WIDTH, y1 - OUTLINE_WIDTH], BODY);
}

export interface Pose {
  readonly dx?: number;
  readonly dy?: number;
  readonly lift?: number;
  readonly arm?: boolean;
  readonly wide?: boolean;
  /** A short paw raised on the right (1) or the left (-1): a pose change that keeps the pet's size. */
  readonly paw?: 1 | -1;
  /** The body's half width; the default pet's is 90. */
  readonly half?: number;
  readonly body?: Color;
}

export function drawPet(image: Rgba, centreX: number, groundY: number, pose: Pose = {}): void {
  const half = pose.half ?? (pose.wide === true ? 110 : 90);
  outlined(image, [centreX - half, groundY - 200, centreX + half, groundY], fillEllipse);
  if (pose.body !== undefined) {
    fillEllipse(image, [centreX - half + OUTLINE_WIDTH, groundY - 200 + OUTLINE_WIDTH, centreX + half - OUTLINE_WIDTH, groundY - OUTLINE_WIDTH], pose.body);
  }
  fillRect(image, [centreX - MARKER_SIDE / 2, groundY - 130, centreX + MARKER_SIDE / 2 - 1, groundY - 130 + MARKER_SIDE - 1], MARKER);
  if (pose.arm === true) {
    outlined(image, [centreX + 60, groundY - 290, centreX + 170, groundY - 180], fillRect);
  }
  if (pose.paw !== undefined) {
    const inner = centreX + pose.paw * 60;
    const outer = centreX + pose.paw * 110;
    outlined(image, [Math.min(inner, outer), groundY - 250, Math.max(inner, outer), groundY - 150], fillRect);
  }
}

/** Poses in reading order on a grid of `SLOT`-pixel cells, or on a sheet of the given size; each may be nudged,
 *  lifted, widened or given a paw. */
export function makeSheet(
  grid: { readonly columns: number; readonly rows: number },
  poses: readonly Pose[],
  options: { readonly background?: Color; readonly width?: number; readonly height?: number } = {},
): Rgba {
  const sheet = canvas(options.width ?? grid.columns * SLOT, options.height ?? grid.rows * SLOT, options.background);
  const cellWidth = sheet.width / grid.columns;
  const cellHeight = sheet.height / grid.rows;
  for (const [index, pose] of poses.entries()) {
    const column = index % grid.columns;
    const row = Math.floor(index / grid.columns);
    drawPet(
      sheet,
      Math.round(column * cellWidth + cellWidth / 2) + (pose.dx ?? 0),
      Math.round(row * cellHeight + cellHeight) - 40 + (pose.dy ?? 0) - (pose.lift ?? 0),
      pose,
    );
  }
  return sheet;
}

// A clean run: every row drawn as distinct poses, the jump with real lifts, the canonical the plain pet.
export function rowPoses(row: BuddyOwnSheetRow): readonly Pose[] {
  const count = BUDDY_OWN_SHEET_STATES[row].durationsMs.length;
  if (row === "jumping") {
    return [{}, { lift: 10, paw: 1 }, { lift: 30, paw: -1 }, { lift: 15, paw: 1 }, {}];
  }
  const cycle: readonly Pose[] = [{}, { paw: 1 }, { paw: -1 }];
  return Array.from({ length: count }, (_, index): Pose => cycle[index % cycle.length] ?? {});
}
