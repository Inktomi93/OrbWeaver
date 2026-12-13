// Layout measurement tolerances every world reads: a Node-side CT helper and a browser probe compare the same boxes.

/** Layout rounding can read a box a fraction past its container with nothing clipped; a one-pixel box is a screen-reader span. */
export const LAYOUT_SUBPIXEL_PX = 1;
