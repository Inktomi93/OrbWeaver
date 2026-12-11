/** A scale from -100 to 100 with a named stop at each end and one at its middle, in the `SliderMark` shape. */
export const SCALE_MARKS = [
  { value: -100, label: "Ban" },
  { value: 0, label: "No effect" },
  { value: 100, label: "Boost" },
] as const;

/** The story slider's own name: a primitive case, not any product control. */
export const SCALE_NAME = "Marked scale";

/** Four stops, two of them close together, whose words collide on a narrow rail. */
export const CROWDED_MARKS = [
  { value: -100, label: "Ban" },
  { value: -40, label: "Push down" },
  { value: 0, label: "No effect" },
  { value: 100, label: "Boost" },
] as const;

/** A rail too narrow for every word, and one wide enough for all of them. */
export const NARROW_PX = 160;
export const WIDE_PX = 600;
