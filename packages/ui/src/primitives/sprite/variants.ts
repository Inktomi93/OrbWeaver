import { tv } from "#lib";

// The sprite's display width rides the `--size-sprite-*` ramp; its height follows the sheet's own cell aspect, which
// only the atlas knows, so the component sets it at runtime. The sheet is pixel art or vector art scaled as one image:
// `bg-no-repeat` keeps a frame's neighbours out of the box. `pixel` draws each art pixel as `zoom` whole pixel units
// (`orb-sprite-pixel` in styles/primitives.css), so pixel art stays square and crisp at every density.
// `fill` takes the width of the box that holds it, for art that must fit a frame the caller sizes (a picker tile's aperture).
export const spriteVariants = tv({
  base: "block shrink-0 bg-no-repeat select-none",
  variants: {
    size: {
      sm: "inline-(--size-sprite-sm)",
      md: "inline-(--size-sprite-md)",
      lg: "inline-(--size-sprite-lg)",
      hero: "inline-(--size-sprite-hero)",
      pixel: "orb-sprite-pixel",
      fill: "inline-full",
    },
    zoom: {
      1: "",
      2: "orb-sprite-zoom-2",
      3: "orb-sprite-zoom-3",
    },
  },
  defaultVariants: { size: "md", zoom: 1 },
});
