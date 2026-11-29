/** Where a scene slot stands: a band across the top, the sky's two corners, and three places on the ground. */
const PIXEL_SCENE_ANCHORS = ["across", "sky-start", "sky-end", "ground-start", "ground-center", "ground-end"] as const;
export type PixelSceneAnchor = (typeof PIXEL_SCENE_ANCHORS)[number];
