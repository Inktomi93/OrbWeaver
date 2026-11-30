/**
 * `@orb/ui/cocoon-sheet` — the Familiar's cocoon: a silk cocoon hanging in a spider web, one row per state (`idle`,
 * `hatch`, `wiggle`), drawn to a 64 px cell and played as a sprite pack by the caller's pose table (`defineSpritePack`).
 * Gemini-generated and owner-commissioned, not part of the Cozy Pixel kit: `PROVENANCE.txt` beside this file is its
 * licence line. The atlas parses at import, so a sheet and atlas that disagree fail on load.
 */

import type { SpriteAtlas } from "@orb/kit/sprite-atlas";
import { parseSpriteAtlas } from "@orb/kit/sprite-atlas";
import atlasDocument from "./atlas.json" with { type: "json" };

export const COCOON_SHEET: { readonly url: string; readonly atlas: SpriteAtlas } = {
  url: new URL("./sheet.png", import.meta.url).href,
  atlas: parseSpriteAtlas(atlasDocument),
};
