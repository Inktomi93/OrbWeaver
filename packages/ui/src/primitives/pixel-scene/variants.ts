import { tv } from "#lib";

// The scene's boxes. Its art-pixel geometry (the window's grid, the ground band, each anchor's place) is in
// styles/primitives.css, because every length there is a count of whole `--pixel-unit` steps.
export const pixelSceneVariants = tv({
  slots: {
    root: "block min-inline-0",
    slot: "flex flex-wrap items-end min-inline-0",
  },
});
