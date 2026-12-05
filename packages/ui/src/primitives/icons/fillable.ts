// Fill-suitable glyphs carry a phantom brand so Icon rejects unsupported fill combinations.
// Multi-shape glyphs resolve partial-fill gradients per subpath, not across the combined silhouette.
import type { LucideIcon } from "lucide-react";
import {
  Bookmark as BookmarkGlyph,
  Circle as CircleGlyph,
  Crown as CrownGlyph,
  Droplet as DropletGlyph,
  FastForward as FastForwardGlyph,
  Flag as FlagGlyph,
  Flame as FlameGlyph,
  Heart as HeartGlyph,
  Play as PlayGlyph,
  Shield as ShieldGlyph,
  Square as SquareGlyph,
  Star as StarGlyph,
  Zap as ZapGlyph,
} from "lucide-react";

declare const fillable: unique symbol;

/** A curated lucide glyph whose closed subpaths ARE its silhouette — the only icons the `fill` /
 *  `partialFill` axes accept. Phantom brand, erased at runtime (the value IS the lucide component). */
export type FillableIcon = LucideIcon & { readonly [fillable]: true };

// The brand's one mint: each glyph below is curated as fill-suitable here and nowhere else.
const fillableGlyph = (glyph: LucideIcon): FillableIcon => glyph as FillableIcon;

export const Bookmark: FillableIcon = fillableGlyph(BookmarkGlyph);
/** The ONE-SUBPATH extreme: a bare `<circle r=10>`, so a solid fill is a filled DISC and a partial fill is
 *  a clean vertical wipe. It is the row STATE dot (a pressed one-of-N pick reads as filled vs hollow —
 *  a shape delta, WCAG 1.4.1). */
export const Circle: FillableIcon = fillableGlyph(CircleGlyph);
/** The closed crown silhouette fills; its separate open baseline remains a stroke. */
export const Crown: FillableIcon = fillableGlyph(CrownGlyph);
export const Droplet: FillableIcon = fillableGlyph(DropletGlyph);
/** Two closed triangles, each of which fills solid (the composer's steer-ready Continue). */
export const FastForward: FillableIcon = fillableGlyph(FastForwardGlyph);
export const Flag: FillableIcon = fillableGlyph(FlagGlyph);
export const Flame: FillableIcon = fillableGlyph(FlameGlyph);
export const Heart: FillableIcon = fillableGlyph(HeartGlyph);
export const Play: FillableIcon = fillableGlyph(PlayGlyph);
export const Shield: FillableIcon = fillableGlyph(ShieldGlyph);
export const Square: FillableIcon = fillableGlyph(SquareGlyph);
export const Star: FillableIcon = fillableGlyph(StarGlyph);
export const Zap: FillableIcon = fillableGlyph(ZapGlyph);
