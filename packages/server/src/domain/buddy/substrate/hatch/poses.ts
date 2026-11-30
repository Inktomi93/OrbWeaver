// substrate/hatch/poses — splitting a matted sheet into one cut per frame. Poses are found as connected shapes, first on
// a coarse grid and then at full resolution, because two poses can stand a pixel or two apart; only when both passes
// fail is the sheet cut on its grid, and the report says so. A pose is a shape at least a fifth of the largest; smaller
// pieces join the nearest pose and specks are dropped. A model that fills a cell meant to stay empty draws a surplus
// pose: the grid decides which poses are kept, and the surplus is reported. Derived from OpenAI's Apache-2.0 hatch-pet
// through the owner's hatch skill; see NOTICE in this directory.

import type { SheetLayout } from "./layout.ts";
import { cellBox, rowLengths, sheetRowOf } from "./layout.ts";
import { HatchSheetError } from "./matte.ts";
import type { Box, Mask, Rgba } from "./raster.ts";
import { ALPHA, CHANNELS, columnProfile, cropRgba, maskBox, OPAQUE, visibleMask } from "./raster.ts";

/** The block sizes the shape pass runs at, coarse first. */
const COARSE_BLOCK = 4;
const COMPONENT_GRIDS = [COARSE_BLOCK, 1] as const;
const SEED_AREA_RATIO = 0.2;
const MIN_SEED_AREA = 120;
const NOISE_AREA_RATIO = 0.002;
const MIN_NOISE_AREA = 12;
const HALF = 2;

interface Component {
  readonly label: number;
  readonly area: number;
  readonly box: Box;
  readonly center: readonly [number, number];
}

/** One pose cut out of the sheet, with where it stood. */
export interface FrameCut {
  /** The pose's pixels, cropped to its own box; pixels of other poses inside the box are cleared. */
  readonly pixels: Rgba;
  /** Where the pose stood on the sheet. */
  readonly box: Box;
  readonly sheetRow: number;
  /** Its visible area, in fully opaque pixels. */
  readonly mass: number;
  /** The x of its centre of mass, on the sheet. */
  readonly centroidX: number;
  /** How many separate shapes make it up. */
  readonly pieces: number;
}

export interface CutReport {
  readonly method: "components" | "grid";
  readonly componentGrid: number | null;
  readonly droppedSpecks: number;
  readonly surplusPoses: number;
}

// 8-connected shapes of the blocks `coarse` pixels square that hold a set pixel. The label map is at full resolution;
// areas and boxes are quantised to the blocks.
function labelComponents(mask: Mask, coarse: number): { readonly labels: Int32Array; readonly components: readonly Component[] } {
  const blocksWide = Math.ceil(mask.width / coarse);
  const blocksHigh = Math.ceil(mask.height / coarse);
  const occupied = new Uint8Array(blocksWide * blocksHigh);
  for (let index = 0; index < mask.bits.length; index += 1) {
    if (mask.bits[index] === 1) {
      const y = Math.floor(index / mask.width);
      occupied[Math.floor(y / coarse) * blocksWide + Math.floor((index - y * mask.width) / coarse)] = 1;
    }
  }
  const blockLabels = new Int32Array(occupied.length);
  const components: Component[] = [];
  for (let start = 0; start < occupied.length; start += 1) {
    if (occupied[start] === 1 && blockLabels[start] === 0) {
      components.push(floodBlocks({ occupied, blockLabels, blocksWide, blocksHigh }, start, components.length + 1, { coarse, mask }));
    }
  }
  const labels = new Int32Array(mask.bits.length);
  for (let index = 0; index < mask.bits.length; index += 1) {
    if (mask.bits[index] === 1) {
      const y = Math.floor(index / mask.width);
      labels[index] = blockLabels[Math.floor(y / coarse) * blocksWide + Math.floor((index - y * mask.width) / coarse)] ?? 0;
    }
  }
  return { labels, components };
}

interface BlockGrid {
  readonly occupied: Uint8Array;
  readonly blockLabels: Int32Array;
  readonly blocksWide: number;
  readonly blocksHigh: number;
}

function floodBlocks(grid: BlockGrid, start: number, label: number, scale: { readonly coarse: number; readonly mask: Mask }): Component {
  const { occupied, blockLabels, blocksWide, blocksHigh } = grid;
  blockLabels[start] = label;
  const stack = [start];
  let count = 0;
  let [minX, minY, maxX, maxY] = [blocksWide, blocksHigh, 0, 0];
  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    const y = Math.floor(current / blocksWide);
    const x = current - y * blocksWide;
    count += 1;
    [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
    for (let ny = Math.max(0, y - 1); ny <= Math.min(blocksHigh - 1, y + 1); ny += 1) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(blocksWide - 1, x + 1); nx += 1) {
        const neighbour = ny * blocksWide + nx;
        if (occupied[neighbour] === 1 && blockLabels[neighbour] === 0) {
          blockLabels[neighbour] = label;
          stack.push(neighbour);
        }
      }
    }
  }
  const { coarse, mask } = scale;
  const box: Box = [minX * coarse, minY * coarse, Math.min((maxX + 1) * coarse, mask.width), Math.min((maxY + 1) * coarse, mask.height)];
  return { label, area: count * coarse * coarse, box, center: [(box[0] + box[2]) / HALF, (box[1] + box[3]) / HALF] };
}

// The seeds in reading order. With one seed per frame the shapes themselves decide the order, because a model follows
// a grid only loosely; with a surplus the grid decides, keeping the first frames in reading order.
function orderSeeds(seeds: readonly Component[], layout: SheetLayout): readonly Component[] {
  if (seeds.length === layout.frames) {
    const byHeight = seeds.toSorted((a, b) => a.center[1] - b.center[1]);
    let position = 0;
    return rowLengths(layout).flatMap((length) => {
      const row = byHeight.slice(position, position + length).toSorted((a, b) => a.center[0] - b.center[0]);
      position += length;
      return row;
    });
  }
  const cellRow = (component: Component): number => Math.floor(component.center[1] / layout.cellHeight);
  return seeds.toSorted((a, b) => cellRow(a) - cellRow(b) || a.center[0] - b.center[0]).slice(0, layout.frames);
}

/** One group of shapes per frame, or `null` when the sheet does not hold one clear shape per frame. */
function groupPoses(
  components: readonly Component[],
  layout: SheetLayout,
): { readonly groups: readonly Component[][]; readonly dropped: number; readonly surplus: number } | null {
  const largest = Math.max(0, ...components.map((component) => component.area));
  const seeds = components.filter((component) => component.area >= Math.max(MIN_SEED_AREA, largest * SEED_AREA_RATIO));
  if (seeds.length < layout.frames) {
    return null;
  }
  const ordered = orderSeeds(seeds, layout);
  const surplus = seeds.filter((seed) => !ordered.includes(seed));
  const owners = [...ordered, ...surplus];
  const groups = ordered.map((seed) => [seed]);
  const noiseFloor = Math.max(MIN_NOISE_AREA, largest * NOISE_AREA_RATIO);
  let dropped = 0;
  for (const component of components) {
    if (owners.includes(component)) {
      continue;
    }
    if (component.area < noiseFloor) {
      dropped += 1;
      continue;
    }
    const distance = (owner: Component): number => Math.hypot(owner.center[0] - component.center[0], owner.center[1] - component.center[1]);
    const nearest = owners.reduce((best, owner, index) => (distance(owner) < distance(owners[best] ?? owner) ? index : best), 0);
    // A loose piece nearest a surplus pose goes with it.
    groups[nearest]?.push(component);
  }
  return { groups, dropped, surplus: surplus.length };
}

// The kept pixels of `box`, cropped to their own tight box.
function cut(image: Rgba, keep: (index: number) => boolean, box: Box, where: { readonly sheetRow: number; readonly pieces: number }): FrameCut {
  const region = cropRgba(image, box);
  const regionWidth = box[2] - box[0];
  for (let index = 0; index < regionWidth * (box[3] - box[1]); index += 1) {
    const y = Math.floor(index / regionWidth);
    if (!keep((box[1] + y) * image.width + box[0] + index - y * regionWidth)) {
      region.data.fill(0, index * CHANNELS, (index + 1) * CHANNELS);
    }
  }
  const tight = maskBox(visibleMask(region));
  if (tight === null) {
    throw new HatchSheetError("empty-frame", "a frame is empty");
  }
  const pixels = cropRgba(region, tight);
  const profile = columnProfile(pixels);
  const total = profile.reduce((sum, value) => sum + value, 0);
  const moment = profile.reduce((sum, value, x) => sum + value * x, 0);
  return {
    pixels,
    box: [box[0] + tight[0], box[1] + tight[1], box[0] + tight[2], box[1] + tight[3]],
    sheetRow: where.sheetRow,
    mass: total / OPAQUE,
    centroidX: box[0] + tight[0] + moment / total + 1 / HALF,
    pieces: where.pieces,
  };
}

function groupBox(group: readonly Component[]): Box {
  return [
    Math.min(...group.map((c) => c.box[0])),
    Math.min(...group.map((c) => c.box[1])),
    Math.max(...group.map((c) => c.box[2])),
    Math.max(...group.map((c) => c.box[3])),
  ];
}

/** Split a matted sheet into one cut per frame: by connected poses, or failing that by grid cell. */
export function cutPoses(image: Rgba, layout: SheetLayout): { readonly cuts: readonly FrameCut[]; readonly report: CutReport } {
  const visible = visibleMask(image);
  for (const coarse of COMPONENT_GRIDS) {
    const { labels, components } = labelComponents(visible, coarse);
    const grouped = groupPoses(components, layout);
    if (grouped !== null) {
      const cuts = grouped.groups.map((group, index) => {
        const members = new Set(group.map((component) => component.label));
        return cut(image, (pixel) => members.has(labels[pixel] ?? 0), groupBox(group), { sheetRow: sheetRowOf(layout, index), pieces: group.length });
      });
      return { cuts, report: { method: "components", componentGrid: coarse, droppedSpecks: grouped.dropped, surplusPoses: grouped.surplus } };
    }
  }
  const cuts = Array.from({ length: layout.frames }, (_, index) =>
    cut(image, (pixel) => (image.data[pixel * CHANNELS + ALPHA] ?? 0) > 0, cellBox(layout, index), { sheetRow: sheetRowOf(layout, index), pieces: 1 }),
  );
  return { cuts, report: { method: "grid", componentGrid: null, droppedSpecks: 0, surplusPoses: 0 } };
}
