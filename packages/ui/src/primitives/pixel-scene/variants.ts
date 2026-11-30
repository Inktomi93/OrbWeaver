import { tv } from "#lib";

// The scene's boxes. Its art-pixel geometry (the unit, the stage size, each layer's order and each slot's box) is in
// styles/primitives.css, because every length there is a count of whole `--pixel-unit` steps.
export const pixelSceneVariants = tv({
  slots: {
    root: "block min-inline-0",
    frame: "block",
    stage: "block",
    layer: "block",
    slot: "flex items-end min-inline-0",
  },
});
