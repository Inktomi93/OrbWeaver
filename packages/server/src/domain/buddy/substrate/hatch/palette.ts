// substrate/hatch/palette — one palette for the whole sheet, taken from the approved canonical image, and every frame's
// pixels mapped onto it. A row the model drew a shade off, and the blended edge colours resampling makes, come back to
// the character's own colours, so the rows read as one pet. The palette is a median cut of the canonical's opaque
// colours: the box with the widest channel range splits at its median until the palette is full.

import type { Rgba } from "./raster.ts";
import { ALPHA, CHANNELS, COLOR_CHANNELS, OPAQUE } from "./raster.ts";

/** How many colours a drawn familiar's sheet keeps. */
export const HATCH_PALETTE_SIZE = 32;
// The canonical's opaque pixels the cut samples, at an even stride.
const PALETTE_SAMPLE_PIXELS = 60_000;
const HALF = 2;
const BLUE = 2;
const SQUARED = 2;

type Rgb = readonly [number, number, number];

function rangeOf(colors: readonly Rgb[], channel: number): number {
  let low = OPAQUE;
  let high = 0;
  for (const color of colors) {
    low = Math.min(low, color[channel] ?? 0);
    high = Math.max(high, color[channel] ?? 0);
  }
  return high - low;
}

function widest(colors: readonly Rgb[]): { readonly channel: number; readonly range: number } {
  return COLOR_CHANNELS.map((channel) => ({ channel, range: rangeOf(colors, channel) })).reduce((a, b) => (b.range > a.range ? b : a));
}

function mean(colors: readonly Rgb[]): Rgb {
  const sum = (channel: number): number => Math.round(colors.reduce((total, color) => total + (color[channel] ?? 0), 0) / colors.length);
  return [sum(0), sum(1), sum(BLUE)];
}

/** The sheet's palette, from the opaque pixels of `canonical`. */
export function buildPalette(canonical: Rgba, size = HATCH_PALETTE_SIZE): readonly Rgb[] {
  const opaque: Rgb[] = [];
  for (let offset = 0; offset < canonical.data.length; offset += CHANNELS) {
    if (canonical.data[offset + ALPHA] === OPAQUE) {
      opaque.push([canonical.data[offset] ?? 0, canonical.data[offset + 1] ?? 0, canonical.data[offset + BLUE] ?? 0]);
    }
  }
  const step = Math.max(1, Math.floor(opaque.length / PALETTE_SAMPLE_PIXELS));
  let boxes: Rgb[][] = [opaque.filter((_, index) => index % step === 0)];
  while (boxes.length < size) {
    const ranked = boxes.map((members, index) => ({ index, ...widest(members) })).filter((box) => box.range > 0);
    const split = ranked.reduce<(typeof ranked)[number] | undefined>((best, box) => (best === undefined || box.range > best.range ? box : best), undefined);
    const colors = split === undefined ? undefined : boxes[split.index];
    if (split === undefined || colors === undefined) {
      break;
    }
    const sorted = colors.toSorted((a, b) => (a[split.channel] ?? 0) - (b[split.channel] ?? 0));
    const middle = Math.floor(sorted.length / HALF);
    boxes = [...boxes.slice(0, split.index), sorted.slice(0, middle), sorted.slice(middle), ...boxes.slice(split.index + 1)];
  }
  return boxes.filter((colors) => colors.length > 0).map(mean);
}

function nearest(palette: readonly Rgb[], red: number, green: number, blue: number): Rgb {
  let best = palette[0] ?? [0, 0, 0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const color of palette) {
    const distance = (color[0] - red) ** SQUARED + (color[1] - green) ** SQUARED + (color[BLUE] - blue) ** SQUARED;
    if (distance < bestDistance) {
      best = color;
      bestDistance = distance;
    }
  }
  return best;
}

/** Map every visible pixel of `frame` onto the nearest colour of `palette`, in place. */
export function lockPalette(frame: Rgba, palette: readonly Rgb[]): void {
  const memo = new Map<number, Rgb>();
  for (let offset = 0; offset < frame.data.length; offset += CHANNELS) {
    if ((frame.data[offset + ALPHA] ?? 0) === 0) {
      continue;
    }
    const red = frame.data[offset] ?? 0;
    const green = frame.data[offset + 1] ?? 0;
    const blue = frame.data[offset + BLUE] ?? 0;
    const key = (red * (OPAQUE + 1) + green) * (OPAQUE + 1) + blue;
    const color = memo.get(key) ?? nearest(palette, red, green, blue);
    memo.set(key, color);
    frame.data.set(color, offset);
  }
}
