/** The scene's depth layers, back to front. A later layer always paints over an earlier one. */
export const PIXEL_SCENE_DEPTHS = ["back", "mid", "floor", "fore"] as const;
export type PixelSceneDepth = (typeof PIXEL_SCENE_DEPTHS)[number];

/** A slot's box on the stage, in whole art pixels from the stage's top-left corner. */
export interface PixelSceneBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The tinted masks a surface slot can wear, each a cut of the Cozy Pixel kit (`tooling/src/art/cozy-pixel.ts`). `solid`
 *  is its ground alone, `sky` is the scheme's sky with clouds by day and stars by night. */
export const PIXEL_SCENE_SHAPES = [
  "solid",
  "sky",
  "gingham",
  "polka",
  "stripes",
  "check",
  "leaves",
  "flowers",
  "paws",
  "waves",
  "quilt",
  "stars",
  "stitch",
] as const;
export type PixelSceneShape = (typeof PIXEL_SCENE_SHAPES)[number];

/** The theme roles a surface paints in: each names a derived token, so every palette, custom theme and scheme recolors it.
 *  `primary` is the theme's own accent hue wherever the scene sits; `tone` follows the surrounding tone scope instead. */
export const PIXEL_SCENE_ROLES = ["page", "card", "muted", "secondary", "accent", "primary", "tone", "tone-tint", "ink"] as const;
export type PixelSceneRole = (typeof PIXEL_SCENE_ROLES)[number];

/** A surface: a mask whose coverage paints in `ground` and whose figure paints in `ink`. `faint` ink sits close to its
 *  ground (a wallpaper's figure), `strong` ink stands out; increased contrast quiets the faint step. */
export interface PixelScenePaint {
  readonly shape: PixelSceneShape;
  readonly ground: PixelSceneRole;
  readonly ink?: PixelSceneRole;
  readonly weight?: "faint" | "strong";
}

/** Whether two boxes share any art pixel. Touching edges do not. */
export function pixelBoxesOverlap(a: PixelSceneBox, b: PixelSceneBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
