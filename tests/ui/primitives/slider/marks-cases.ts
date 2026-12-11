/** A scale from -100 to 100 with a named stop at each end and one at its middle, in the `SliderMark` shape. */
export const SCALE_MARKS = [
  { value: -100, label: "Ban" },
  { value: 0, label: "No effect" },
  { value: 100, label: "Boost" },
] as const;
