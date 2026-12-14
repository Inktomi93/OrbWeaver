import type { Tone } from "#tokens";

/**
 * The filled status pill for a tone a caller computes: a colour tone fills, and the neutral tone takes its tint,
 * because the neutral solid is the page ink. One status set then reads as one weight whichever member is shown.
 */
export const STATUS_PILL_VARIANT = {
  primary: "solid",
  neutral: "soft",
  destructive: "solid",
  warning: "solid",
  success: "solid",
  info: "solid",
} as const satisfies Record<Tone, "solid" | "soft">;
