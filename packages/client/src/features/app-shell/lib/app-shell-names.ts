// The accessible names and texts the shell prints on its chrome. A zero-import leaf, so a spec's node side reads them
// without loading the shell graph.

import type { AssetKind } from "@orb/contracts/assets";

/** The bug report form's note field, which names itself over its visible label. */
export const BUG_REPORT_NOTE_NAME = "What happened?";

const BUG_REPORT_PREPARE_NAME = "Prepare report";
const BUG_REPORT_PREPARING_NAME = "Preparing…";

/** The form's prepare press, by whether the report is being read. */
export function bugReportPrepareLabel(preparing: boolean): string {
  return preparing ? BUG_REPORT_PREPARING_NAME : BUG_REPORT_PREPARE_NAME;
}

/** The ⌘K topbar chip's name, up to the shortcut hint. */
export const COMMAND_CHIP_NAME_LEAD = "Jump, the command menu";

/** The ⌘K topbar chip's name for the platform's `shortcut` hint. */
export function commandChipName(shortcut: string): string {
  return `${COMMAND_CHIP_NAME_LEAD} (${shortcut})`;
}

/** The first tab stop, which moves focus past the chrome to the section's content. */
export const SKIP_TO_CONTENT_NAME = "Skip to content";

/** The You sheet's group of chrome rows, and the heading over its overflow sections. */
export const YOU_SHEET_ACCOUNT_NAME = "Account and settings";
export const YOU_SHEET_MORE_HEADING = "More";

/** The Background section's library grid and the Settings map's label for the same setting, and the press that opens the add-a-background form. */
export const BACKGROUND_IMAGE_NAME = "Background image";
export const ADD_BACKGROUND_NAME = "Add background";

/** The Background section's fit and blur controls and their Settings map labels. */
export const BACKGROUND_FIT_LABEL = "Fit";
export const BACKGROUND_BLUR_LABEL = "Image blur";

/** Why fit and blur are disabled while no background is picked. */
export const BACKGROUND_UNPICKED_REASON = "Pick a background above to set its fit and blur.";

/** The press that opens the Background section's owned-images source, that source's grid, and its two other texts. */
export const OWNED_BACKGROUND_NAME = "From your images";
export const OWNED_BACKGROUND_GRID_NAME = "Your images";
export const OWNED_BACKGROUND_LOAD_MORE_NAME = "Load more images";
export const OWNED_BACKGROUND_EMPTY_TEXT = "No images of yours are in your gallery, generated pictures or backgrounds yet.";

/** How an image's use reads in a tile's name. Closed over the kinds, so a new kind fails the type check. */
const ASSET_USE_NAMES = {
  card: "a character card",
  avatar: "an avatar",
  export: "an export",
  generated: "a generated image",
  gallery: "a gallery image",
  attachment: "a chat attachment",
  document: "a document",
  background: "a background",
  plugin: "a plugin file",
} as const satisfies Record<AssetKind, string>;

const USE_LIST = new Intl.ListFormat("en", { type: "conjunction" });

/** An owned-image tile's name: its place in the grid and every use it has. */
export function ownedBackgroundTileName(position: number, kinds: readonly AssetKind[]): string {
  return `Image ${String(position)}, used as ${USE_LIST.format(kinds.map((kind) => ASSET_USE_NAMES[kind]))}`;
}
