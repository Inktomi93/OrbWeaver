/** The tile story's group name. */
export const TILE_GROUP_NAME = "Tiles";

/** A name longer than a tile is wide, so the cell must clip it on screen and keep it whole for a reader. */
export const TILE_LONG_LABEL = "A creature with a name far longer than its tile";

/** Twelve tiles, two full rows at the widest step; the third is the long name. */
export const TILE_LABELS = ["One", "Two", TILE_LONG_LABEL, "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"] as const;
