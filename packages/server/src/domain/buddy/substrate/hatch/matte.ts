// substrate/hatch/matte — removing a sheet's background. The image's own alpha is preferred, after one clamp; a picture
// with none (Gemini answers RGB) is keyed out on a pure key colour: a flat key, the enclosed pockets the key missed, and
// the key's spill unmixed along the edge only, so interior colours are never rewritten. The result is binary alpha.
//
// Only a pure key (each channel 0 or 255, not grey) can be unmixed exactly along its axis, so no other key is accepted.
// Derived from OpenAI's Apache-2.0 hatch-pet through the owner's hatch skill; see NOTICE in this directory.

import type { Mask, Rgba } from "./raster.ts";
import { ALPHA, binarizeAlpha, blankHidden, CHANNELS, COLOR_CHANNELS, countMask, dilateMask, OPAQUE, visibleMask } from "./raster.ts";

// An image model's RGBA output carries a haze of alpha 1-4 over its background and 250-254 inside the sprite. Both bands
// are invisible, but the low one makes every cell "non-empty" and joins every pose into one shape.
export const ALPHA_FLOOR = 8;
const ALPHA_CEIL = 250;
// A sheet is mostly background: less transparency than this means its alpha channel is not a matte.
const MIN_TRANSPARENT_FRACTION = 0.2;
// Poses need clear space around them, so a matted sheet that is still mostly foreground was not matted at all.
const MAX_FOREGROUND_FRACTION = 0.85;
// Within this distance of the key a pixel is background.
const CHROMA_DISTANCE = 96;
// A pixel leans toward the key when its key channels beat its other channels by this ratio and offset.
const TINT_RATIO = 1.3;
const TINT_OFFSET = 15;
// An enclosed pocket the distance key missed is a tinted pixel at least this strong on the key's channels.
const POCKET_MIN_STRONG = 80;
// Spill is unmixed only this close to the transparent edge.
const DESPILL_RADIUS = 8;
const DESPILL_MIN_EXCESS = 16;
// Below this share of foreground, an edge pixel is background.
const MIN_FOREGROUND_FRACTION = 0.5;
// How many visible pixels the key choice samples, and the share of nearest ones it ignores, so a few stray pixels
// cannot veto a key.
const KEY_SAMPLE_PIXELS = 20_000;
const KEY_SAMPLE_QUANTILE = 0.01;

/** The pure key colours, in order of preference. */
export const HATCH_KEYS = {
  magenta: [OPAQUE, 0, OPAQUE],
  cyan: [0, OPAQUE, OPAQUE],
  yellow: [OPAQUE, OPAQUE, 0],
  blue: [0, 0, OPAQUE],
  green: [0, OPAQUE, 0],
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;
export type HatchKey = keyof typeof HATCH_KEYS;
const KEY_NAMES = Object.keys(HATCH_KEYS) as readonly HatchKey[];
/** The key the canonical image is drawn on, before the character's own colours are known. */
export const CANONICAL_KEY: HatchKey = "magenta";

/** A sheet the measuring code cannot use; the reason names what the user should redraw. */
export class HatchSheetError extends Error {
  readonly problem: "background-kept" | "empty-frame";
  constructor(problem: HatchSheetError["problem"], message: string) {
    super(message);
    this.name = "HatchSheetError";
    this.problem = problem;
  }
}

const PERCENT = 100;
const SQUARED = 2;

/** Snap near-transparent pixels to 0 and near-opaque ones to 255, and blank the colour under alpha 0. */
export function clampAlpha(image: Rgba): number {
  let haze = 0;
  for (let offset = ALPHA; offset < image.data.length; offset += CHANNELS) {
    const alpha = image.data[offset] ?? 0;
    if (alpha > 0 && alpha <= ALPHA_FLOOR) {
      image.data[offset] = 0;
      haze += 1;
    } else if (alpha >= ALPHA_CEIL) {
      image.data[offset] = OPAQUE;
    }
  }
  blankHidden(image);
  return haze;
}

/** Whether the picture's own alpha is a matte: enough of it is transparent. */
export function hasUsableAlpha(image: Rgba): boolean {
  const transparent = image.width * image.height - countMask(visibleMask(image, ALPHA_FLOOR));
  return transparent >= MIN_TRANSPARENT_FRACTION * image.width * image.height;
}

interface KeyChannels {
  readonly strong: readonly number[];
  readonly weak: readonly number[];
}

// A pure key's saturated and empty channels; only those can be unmixed exactly.
function keyChannels(key: HatchKey): KeyChannels {
  const rgb: readonly number[] = HATCH_KEYS[key];
  return { strong: COLOR_CHANNELS.filter((channel) => rgb[channel] === OPAQUE), weak: COLOR_CHANNELS.filter((channel) => rgb[channel] === 0) };
}

const KEY_CHANNELS: Readonly<Record<HatchKey, KeyChannels>> = {
  magenta: keyChannels("magenta"),
  cyan: keyChannels("cyan"),
  yellow: keyChannels("yellow"),
  blue: keyChannels("blue"),
  green: keyChannels("green"),
};

function channelsAt(data: Uint8Array, offset: number, channels: readonly number[], pick: (a: number, b: number) => number): number {
  let picked = data[offset + (channels[0] ?? 0)] ?? 0;
  for (const channel of channels) {
    picked = pick(picked, data[offset + channel] ?? 0);
  }
  return picked;
}

/** How far a pixel leans toward the key: its weakest key channel minus its strongest other channel. */
function keyExcess(data: Uint8Array, offset: number, key: HatchKey): number {
  const { strong, weak } = KEY_CHANNELS[key];
  return channelsAt(data, offset, strong, Math.min) - channelsAt(data, offset, weak, Math.max);
}

function isTinted(data: Uint8Array, offset: number, key: HatchKey): boolean {
  const { strong, weak } = KEY_CHANNELS[key];
  return channelsAt(data, offset, strong, Math.min) > TINT_RATIO * channelsAt(data, offset, weak, Math.max) + TINT_OFFSET;
}

/** Visible pixels still tinted toward the key. Zero is the bar for a clean chroma extraction. */
export function keyTintedPixels(image: Rgba, key: HatchKey): number {
  let count = 0;
  for (let offset = 0; offset < image.data.length; offset += CHANNELS) {
    if ((image.data[offset + ALPHA] ?? 0) > ALPHA_FLOOR && isTinted(image.data, offset, key)) {
      count += 1;
    }
  }
  return count;
}

function keyDistance(data: Uint8Array, offset: number, key: HatchKey): number {
  const rgb = HATCH_KEYS[key];
  let sum = 0;
  for (const channel of COLOR_CHANNELS) {
    sum += ((data[offset + channel] ?? 0) - rgb[channel]) ** SQUARED;
  }
  return Math.sqrt(sum);
}

// Clear the flat key, then the enclosed pockets painted a shade the distance missed, away from the outer edge.
function keyOut(image: Rgba, key: HatchKey): void {
  const { data } = image;
  for (let offset = 0; offset < data.length; offset += CHANNELS) {
    if (keyDistance(data, offset, key) <= CHROMA_DISTANCE) {
      data[offset + ALPHA] = 0;
    }
  }
  const nearEdge = dilateMask(invert(visibleMask(image)), DESPILL_RADIUS);
  const strong = KEY_CHANNELS[key].strong;
  for (let index = 0; index < nearEdge.bits.length; index += 1) {
    const offset = index * CHANNELS;
    const pocket = nearEdge.bits[index] === 0 && (data[offset + ALPHA] ?? 0) > 0 && channelsAt(data, offset, strong, Math.min) >= POCKET_MIN_STRONG;
    if (pocket && isTinted(data, offset, key)) {
      data[offset + ALPHA] = 0;
    }
  }
}

function invert(mask: Mask): Mask {
  return { width: mask.width, height: mask.height, bits: mask.bits.map((bit) => 1 - bit) };
}

// An edge pixel is `foreground * a + key * (1 - a)` with a foreground neutral along the key's axis: recover the
// foreground's colour, and keep the pixel only where most of it is foreground.
function unmixSpill(image: Rgba, key: HatchKey): void {
  const { data } = image;
  const visible = visibleMask(image);
  const band = dilateMask(invert(visible), DESPILL_RADIUS);
  const rgb = HATCH_KEYS[key];
  for (let index = 0; index < band.bits.length; index += 1) {
    const offset = index * CHANNELS;
    const excess = band.bits[index] === 1 && visible.bits[index] === 1 ? keyExcess(data, offset, key) : 0;
    if (excess < DESPILL_MIN_EXCESS) {
      continue;
    }
    const foreground = 1 - Math.min(1, excess / OPAQUE);
    if (foreground < MIN_FOREGROUND_FRACTION) {
      data[offset + ALPHA] = 0;
      continue;
    }
    for (const channel of COLOR_CHANNELS) {
      const recovered = ((data[offset + channel] ?? 0) - (1 - foreground) * rgb[channel]) / foreground;
      data[offset + channel] = Math.round(Math.min(OPAQUE, Math.max(0, recovered)));
    }
  }
}

/** Key out a flat background of `key`, open the tinted pockets between limbs, and unmix the key's spill on the edge. */
export function chromaMatte(image: Rgba, key: HatchKey): void {
  keyOut(image, key);
  unmixSpill(image, key);
  blankHidden(image);
}

/** The sheet's background removed, to binary alpha: its own alpha when it has a matte, else keyed out on `key`. Throws
 *  when the background is still there afterwards. */
export function matteSheet(image: Rgba, key: HatchKey): { readonly matte: "alpha" | "chroma"; readonly tinted: number } {
  const matte = hasUsableAlpha(image) ? "alpha" : "chroma";
  if (matte === "alpha") {
    clampAlpha(image);
  } else {
    chromaMatte(image, key);
  }
  binarizeAlpha(image);
  const foreground = countMask(visibleMask(image)) / (image.width * image.height);
  if (foreground > MAX_FOREGROUND_FRACTION) {
    throw new HatchSheetError("background-kept", `${String(Math.round(foreground * PERCENT))}% of the sheet is still opaque after the ${matte} matte`);
  }
  return { matte, tinted: matte === "chroma" ? keyTintedPixels(image, key) : 0 };
}

/** The key furthest from the colours the character uses: the near edge of each key's distance distribution, and the
 *  earlier key on a tie. `character` is matted, so its old background is not one of its colours. */
export function chooseKey(character: Rgba): HatchKey {
  const pixels: number[] = [];
  for (let offset = 0; offset < character.data.length; offset += CHANNELS) {
    if ((character.data[offset + ALPHA] ?? 0) > ALPHA_FLOOR) {
      pixels.push(offset);
    }
  }
  if (pixels.length === 0) {
    return CANONICAL_KEY;
  }
  const step = Math.max(1, Math.floor(pixels.length / KEY_SAMPLE_PIXELS));
  const sample = pixels.filter((_, index) => index % step === 0);
  let best: { readonly key: HatchKey; readonly clearance: number } = { key: CANONICAL_KEY, clearance: -1 };
  for (const key of KEY_NAMES) {
    const distances = sample.map((offset) => keyDistance(character.data, offset, key)).toSorted((a, b) => a - b);
    const clearance = distances[Math.floor(KEY_SAMPLE_QUANTILE * (distances.length - 1))] ?? 0;
    if (clearance > best.clearance) {
      best = { key, clearance };
    }
  }
  return best.key;
}
