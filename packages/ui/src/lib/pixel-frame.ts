// The pixel frame a box draws behind its content: the shape the box stamps and the nine-cell layer it renders first. The
// paint is in styles/primitives.css (`[data-pixel-shape]`): the cells are masks cut from the Cozy Pixel kit, tinted by
// the theme, so the frame is decoration and hidden from assistive tech.

import type { ReactElement } from "react";
import { createElement } from "react";

/** The cut shapes. A new one needs its cells cut (`pnpm art:cozy-pixel`) and its slice in styles/primitives.css. */
const PIXEL_SHAPES = ["panel", "soft", "plate", "bubble", "tab", "bar-frame", "bar-fill"] as const;
type PixelShape = (typeof PIXEL_SHAPES)[number];

/** Which theme role fills the shape: the card surface, the tone's tint, or the tone itself (a meter's fill). */
const PIXEL_FILLS = ["card", "tint", "tone"] as const;
type PixelFill = (typeof PIXEL_FILLS)[number];

const CELLS = ["tl", "t", "tr", "l", "c", "r", "bl", "b", "br"] as const;

/** The data attributes a framed box stamps: its shape, its fill and whether its content keeps clear of the frame. */
export function pixelShapeAttrs(shape: PixelShape, fill: PixelFill, padded: boolean): Record<string, string> {
  return {
    "data-pixel-shape": shape,
    ...(fill === "card" ? {} : { "data-pixel-fill": fill }),
    ...(padded ? { "data-pixel-pad": "" } : {}),
  };
}

/** The frame layer, rendered as the framed box's first child. */
export function pixelFrameLayer(): ReactElement {
  return createElement(
    "span",
    { "data-slot": "pixel-frame", "aria-hidden": true },
    CELLS.map((cell) => createElement("span", { key: cell, "data-pixel-cell": cell })),
  );
}
