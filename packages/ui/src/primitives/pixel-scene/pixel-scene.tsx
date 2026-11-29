// A small pixel-art stage: a framed window of sky over a ground band, with named anchors to stand art in. The scene knows
// nothing of what stands in it. Every color is the theme's: the sky is the sky tokens (day in a light scheme, night in a
// dark one) mixed toward the page ground, the clouds and stars are cut masks tinted the same way, and the frame is the
// `panel` pixel frame. The paint is in styles/primitives.css (`[data-slot="pixel-scene"]`).

import type { ReactElement, ReactNode } from "react";
import { pixelFrameLayer, pixelShapeAttrs } from "#lib";
import type { PixelSceneAnchor } from "./anchors.ts";
import { pixelSceneVariants } from "./variants.ts";

export interface PixelSceneProps {
  /** The scene's slots. */
  readonly children: ReactNode;
}

export function PixelScene({ children }: PixelSceneProps): ReactElement {
  return (
    <div data-slot="pixel-scene" className={pixelSceneVariants().root()} {...pixelShapeAttrs("panel", "card", false)}>
      {pixelFrameLayer()}
      <div data-slot="pixel-scene-window">
        <span data-slot="pixel-scene-ground" aria-hidden={true} />
        {children}
      </div>
    </div>
  );
}

export interface PixelSceneSlotProps {
  readonly anchor: PixelSceneAnchor;
  /** What stands there, in a row along the anchor's edge. */
  readonly children: ReactNode;
}

export function PixelSceneSlot({ anchor, children }: PixelSceneSlotProps): ReactElement {
  return (
    <div data-slot="pixel-scene-slot" data-anchor={anchor} className={pixelSceneVariants().slot()}>
      {children}
    </div>
  );
}
