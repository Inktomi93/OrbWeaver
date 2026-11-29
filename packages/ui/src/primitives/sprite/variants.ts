import { tv } from "#lib";

// The sprite's display width rides the `--size-sprite-*` ramp; its height follows the sheet's own cell aspect, which
// only the atlas knows, so the component sets it at runtime. The sheet is pixel art or vector art scaled as one image:
// `bg-no-repeat` keeps a frame's neighbours out of the box.
export const spriteVariants = tv({
  base: "block shrink-0 bg-no-repeat select-none",
  variants: {
    size: {
      sm: "inline-(--size-sprite-sm)",
      md: "inline-(--size-sprite-md)",
      lg: "inline-(--size-sprite-lg)",
      hero: "inline-(--size-sprite-hero)",
    },
  },
  defaultVariants: { size: "md" },
});
