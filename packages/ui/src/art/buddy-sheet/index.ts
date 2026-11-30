/**
 * `@orb/ui/buddy-sheet` — the placeholder buddy sheet: original vector art drawn to the `codex-pet-v1` grid, one row per
 * state, and its parsed atlas. Which pose plays which row is the caller's table (`defineSpritePack`), so a bundled
 * creature pack or a user's own sheet joins beside this one without touching it. The atlas parses at import, so a sheet
 * and atlas that disagree fail on load.
 */

import type { SpriteAtlas } from "@orb/kit/sprite-atlas";
import { parseSpriteAtlas } from "@orb/kit/sprite-atlas";
import atlasDocument from "./atlas.json" with { type: "json" };

export const BUDDY_PLACEHOLDER_SHEET: { readonly url: string; readonly atlas: SpriteAtlas } = {
  url: new URL("./sheet.svg", import.meta.url).href,
  atlas: parseSpriteAtlas(atlasDocument),
};
