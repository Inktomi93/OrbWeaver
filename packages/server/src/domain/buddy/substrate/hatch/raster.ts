// substrate/hatch/raster — a decoded RGBA picture as one typed array, and the pixel operations every measuring stage
// shares. Pure: decode and encode are sharp's, behind the root's image adapter.

/** A picture as rows of RGBA bytes, top to bottom: `data.length` is `width * height * 4`. */
export interface Rgba {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** One bit per pixel, row-major: 1 where the pixel is set. */
export interface Mask {
  readonly width: number;
  readonly height: number;
  readonly bits: Uint8Array;
}

/** Bytes per pixel. */
export const CHANNELS = 4;
/** The alpha byte's offset inside a pixel; the colour bytes come before it. */
export const ALPHA = 3;
/** A channel's full value: fully opaque, or a key colour's saturated channel. */
export const OPAQUE = 255;
/** The colour channels of a pixel, red, green and blue. */
export const COLOR_CHANNELS = [0, 1, 2] as const;
/** An edge pixel at or above this alpha is part of the sprite once the alpha is made binary. */
export const BINARY_ALPHA_CUT = 128;

export function blankRgba(width: number, height: number): Rgba {
  return { width, height, data: new Uint8Array(width * height * CHANNELS) };
}

export function alphaAt(image: Rgba, x: number, y: number): number {
  return image.data[(y * image.width + x) * CHANNELS + ALPHA] ?? 0;
}

/** The pixels whose alpha is above `floor`. */
export function visibleMask(image: Rgba, floor = 0): Mask {
  const bits = new Uint8Array(image.width * image.height);
  for (let index = 0; index < bits.length; index += 1) {
    bits[index] = (image.data[index * CHANNELS + ALPHA] ?? 0) > floor ? 1 : 0;
  }
  return { width: image.width, height: image.height, bits };
}

export function countMask(mask: Mask): number {
  let count = 0;
  for (const bit of mask.bits) {
    count += bit;
  }
  return count;
}

export function transposeMask(mask: Mask): Mask {
  const bits = new Uint8Array(mask.bits.length);
  for (let y = 0; y < mask.height; y += 1) {
    for (let x = 0; x < mask.width; x += 1) {
      bits[x * mask.height + y] = mask.bits[y * mask.width + x] ?? 0;
    }
  }
  return { width: mask.height, height: mask.width, bits };
}

// Each set pixel spreads `radius` pixels left and right along its row.
function dilateRows(mask: Mask, radius: number): Mask {
  const { width, height } = mask;
  const bits = new Uint8Array(mask.bits.length);
  for (let index = 0; index < bits.length; index += 1) {
    if (mask.bits[index] === 1) {
      const y = Math.floor(index / width);
      const x = index - y * width;
      bits.fill(1, y * width + Math.max(0, x - radius), y * width + Math.min(width - 1, x + radius) + 1);
    }
  }
  return { width, height, bits };
}

/** Square dilation by `radius` pixels: the same as `radius` passes of a 3x3 maximum, done as two separable passes. */
export function dilateMask(mask: Mask, radius: number): Mask {
  return transposeMask(dilateRows(transposeMask(dilateRows(mask, radius)), radius));
}

/** Zero the colour under every fully transparent pixel, so nothing hides in the background. */
export function blankHidden(image: Rgba): void {
  for (let offset = 0; offset < image.data.length; offset += CHANNELS) {
    if (image.data[offset + ALPHA] === 0) {
      image.data.fill(0, offset, offset + ALPHA);
    }
  }
}

/** Make the alpha binary: a pixel is either the sprite's, fully opaque, or background with no colour. */
export function binarizeAlpha(image: Rgba): void {
  for (let offset = 0; offset < image.data.length; offset += CHANNELS) {
    image.data[offset + ALPHA] = (image.data[offset + ALPHA] ?? 0) >= BINARY_ALPHA_CUT ? OPAQUE : 0;
  }
  blankHidden(image);
}

/** A box of pixels: columns `x0` up to `x1` and rows `y0` up to `y1`, each end exclusive. */
export type Box = readonly [x0: number, y0: number, x1: number, y1: number];

/** The pixels of `box`, copied. */
export function cropRgba(image: Rgba, [x0, y0, x1, y1]: Box): Rgba {
  const out = blankRgba(x1 - x0, y1 - y0);
  for (let y = y0; y < y1; y += 1) {
    out.data.set(image.data.subarray((y * image.width + x0) * CHANNELS, (y * image.width + x1) * CHANNELS), (y - y0) * out.width * CHANNELS);
  }
  return out;
}

/** The picture mirrored left to right. */
export function flipRgba(image: Rgba): Rgba {
  const out = blankRgba(image.width, image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const from = (y * image.width + x) * CHANNELS;
      out.data.set(image.data.subarray(from, from + CHANNELS), (y * image.width + (image.width - 1 - x)) * CHANNELS);
    }
  }
  return out;
}

// The overlap of source span [from, from + 1) scaled into destination pixel `index` at `scale` source pixels per
// destination pixel, as [first source pixel, weights].
function spans(sourceLength: number, targetLength: number): readonly { readonly first: number; readonly weights: readonly number[] }[] {
  const scale = sourceLength / targetLength;
  return Array.from({ length: targetLength }, (_, index) => {
    const start = index * scale;
    const end = start + scale;
    const first = Math.floor(start);
    const weights: number[] = [];
    for (let source = first; source < Math.min(sourceLength, Math.ceil(end)); source += 1) {
      weights.push(Math.min(end, source + 1) - Math.max(start, source));
    }
    return { first, weights };
  });
}

type Span = ReturnType<typeof spans>[number];

// One destination pixel: the premultiplied channel sums and the covered area of the source pixels under it.
function areaSample(image: Rgba, row: Span, column: Span, sums: Float64Array): number {
  sums.fill(0);
  let area = 0;
  for (const [dy, wy] of row.weights.entries()) {
    for (const [dx, wx] of column.weights.entries()) {
      const offset = ((row.first + dy) * image.width + column.first + dx) * CHANNELS;
      const weight = wy * wx;
      const alpha = (image.data[offset + ALPHA] ?? 0) * weight;
      for (let channel = 0; channel < ALPHA; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (image.data[offset + channel] ?? 0) * alpha;
      }
      sums[ALPHA] = (sums[ALPHA] ?? 0) + alpha;
      area += weight;
    }
  }
  return area;
}

/** Area-average resample to `width` by `height`, with premultiplied alpha so a transparent pixel lends no colour to its
 *  neighbour. Every destination pixel is the exact coverage-weighted mean of the source pixels under it. */
export function resizeRgba(image: Rgba, width: number, height: number): Rgba {
  const columns = spans(image.width, width);
  const rows = spans(image.height, height);
  const out = blankRgba(width, height);
  const sums = new Float64Array(CHANNELS);
  for (const [y, row] of rows.entries()) {
    for (const [x, column] of columns.entries()) {
      const area = areaSample(image, row, column, sums);
      const alphaSum = sums[ALPHA] ?? 0;
      if (alphaSum === 0) {
        continue;
      }
      const target = (y * width + x) * CHANNELS;
      for (let channel = 0; channel < ALPHA; channel += 1) {
        out.data[target + channel] = Math.round((sums[channel] ?? 0) / alphaSum);
      }
      out.data[target + ALPHA] = Math.round(alphaSum / area);
    }
  }
  return out;
}

// Source-over of one pixel.
function blendPixel(target: Uint8Array, to: number, source: Uint8Array, from: number): void {
  const alpha = source[from + ALPHA] ?? 0;
  const under = ((target[to + ALPHA] ?? 0) * (OPAQUE - alpha)) / OPAQUE;
  const outAlpha = alpha + under;
  for (let channel = 0; channel < ALPHA; channel += 1) {
    target[to + channel] = Math.round(((source[from + channel] ?? 0) * alpha + (target[to + channel] ?? 0) * under) / outAlpha);
  }
  target[to + ALPHA] = Math.round(outAlpha);
}

/** Draw `source` over `target` with its top-left corner at (`left`, `top`); pixels outside `target` are dropped. */
export function pasteRgba(target: Rgba, source: Rgba, left: number, top: number): void {
  for (let y = Math.max(0, -top); y < Math.min(source.height, target.height - top); y += 1) {
    for (let x = Math.max(0, -left); x < Math.min(source.width, target.width - left); x += 1) {
      const from = (y * source.width + x) * CHANNELS;
      if ((source.data[from + ALPHA] ?? 0) > 0) {
        blendPixel(target.data, ((top + y) * target.width + left + x) * CHANNELS, source.data, from);
      }
    }
  }
}

/** The tight box around the pixels `mask` sets, or `null` for an empty mask. */
export function maskBox(mask: Mask): Box | null {
  let x0 = mask.width;
  let y0 = mask.height;
  let x1 = -1;
  let y1 = -1;
  for (let index = 0; index < mask.bits.length; index += 1) {
    if (mask.bits[index] === 1) {
      const y = Math.floor(index / mask.width);
      const x = index - y * mask.width;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
}

/** The picture's alpha summed down each column: its silhouette seen from below. */
export function columnProfile(image: Rgba): Float64Array {
  const profile = new Float64Array(image.width);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      profile[x] = (profile[x] ?? 0) + (image.data[(y * image.width + x) * CHANNELS + ALPHA] ?? 0);
    }
  }
  return profile;
}
