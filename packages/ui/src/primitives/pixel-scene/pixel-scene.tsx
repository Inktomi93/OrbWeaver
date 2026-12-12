// A pixel-art stage of fixed art-pixel size inside the `soft` pixel frame, drawn in ordered depth layers of boxed slots.
// The scene knows nothing of what stands in it.
// - Integer scale: one art pixel is the largest whole CSS pixel count that fits the container, so art never blurs; the
//   stage writes it as `--pixel-unit`, and every Sprite and pixel frame inside scales with it.
// - Stacking: the scene draws its layers in `PIXEL_SCENE_DEPTHS` order, each its own stacking context, so a later layer
//   paints over every earlier one; slots in one layer paint in source order.
// - Bounds: a slot sits at its art-pixel box and clips what overflows it.
// - Color: a surface slot's mask paints in theme roles only, so every palette, custom theme and scheme recolors it.
// The paint is in styles/primitives.css (`[data-slot="pixel-scene"]`).

import type { CSSProperties, ReactElement, ReactNode } from "react";
import { pixelFrameLayer, pixelShapeAttrs } from "#lib";
import type { PixelSceneBox, PixelSceneDepth, PixelScenePaint, PixelSceneRest } from "./model.ts";
import { PIXEL_SCENE_DEPTHS } from "./model.ts";
import { pixelSceneVariants } from "./variants.ts";

export interface PixelSceneProps {
  /** The stage's width in art pixels. */
  readonly width: number;
  /** The stage's height in art pixels. */
  readonly height: number;
  /** The part of the stage the scene shows, when it shows less than all of it; the unit then fits this box. */
  readonly view?: PixelSceneBox;
  /** What each depth layer holds, as boxed slots. The scene draws the layers in `PIXEL_SCENE_DEPTHS` order. */
  readonly layers: Readonly<Partial<Record<PixelSceneDepth, ReactNode>>>;
}

export function PixelScene({ width, height, view, layers }: PixelSceneProps): ReactElement {
  const { root, frame, stage, layer } = pixelSceneVariants();
  const shown = view ?? { x: 0, y: 0, w: width, h: height };
  const size: CSSProperties & Record<"--orb-scene-w" | "--orb-scene-h" | "--orb-view-x" | "--orb-view-y", number> = {
    "--orb-scene-w": shown.w,
    "--orb-scene-h": shown.h,
    "--orb-view-x": shown.x,
    "--orb-view-y": shown.y,
  };
  return (
    <div data-slot="pixel-scene" className={root()} style={size}>
      <div data-slot="pixel-scene-frame" className={frame()} {...pixelShapeAttrs("soft", "card", false)}>
        {pixelFrameLayer()}
        <div data-slot="pixel-scene-window" className={stage()}>
          {PIXEL_SCENE_DEPTHS.map((depth) => (
            <div key={depth} data-slot="pixel-scene-layer" data-depth={depth} className={layer()}>
              {layers[depth]}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface PixelSceneSlotProps {
  readonly box: PixelSceneBox;
  /** A surface: the box filled with a tinted mask. A slot with art leaves this out. */
  readonly paint?: PixelScenePaint;
  /** Where the art stands along the row. */
  readonly align?: "start" | "center" | "end";
  /** The edge the art rests on: standing on the box's bottom, or hanging from its top. */
  readonly rest?: PixelSceneRest;
  /** Moves the art this many art pixels along the row, for art whose own cell carries a margin before it. */
  readonly shiftX?: number;
  /** A stable name for the slot, for owner CSS and probes. */
  readonly name?: string;
  /** The slot walks to a new box over one glide step instead of jumping; reduced motion makes it jump. */
  readonly glide?: boolean;
  /** What stands there, in a row along its resting edge; clipped to the box. */
  readonly children?: ReactNode;
}

export function PixelSceneSlot({
  box,
  paint,
  align = "center",
  rest = "bottom",
  shiftX = 0,
  name,
  glide = false,
  children,
}: PixelSceneSlotProps): ReactElement {
  const place: CSSProperties & Record<"--orb-slot-x" | "--orb-slot-y" | "--orb-slot-w" | "--orb-slot-h" | "--orb-slot-shift-x", number> = {
    "--orb-slot-x": box.x,
    "--orb-slot-y": box.y,
    "--orb-slot-w": box.w,
    "--orb-slot-h": box.h,
    "--orb-slot-shift-x": shiftX,
  };
  const surface =
    paint === undefined
      ? {}
      : {
          "data-shape": paint.shape,
          "data-ground": paint.ground,
          "data-ink": paint.ink ?? paint.ground,
          "data-weight": paint.weight ?? "faint",
          "aria-hidden": true,
        };
  return (
    <div
      data-slot="pixel-scene-slot"
      data-scene-slot={name}
      data-align={align}
      data-rest={rest}
      {...(glide ? { "data-glide": true } : {})}
      className={pixelSceneVariants().slot()}
      style={place}
      {...surface}
    >
      {children}
    </div>
  );
}
