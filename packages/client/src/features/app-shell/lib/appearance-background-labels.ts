// The Background section's control names, read from the settings catalog so the control, the Settings map and a spec name one string.
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";

const BACKGROUND_LEAVES = CONFIG_CATALOG.appearance.background.settings;

/** The Background section's library grid and the Settings map's label for the same setting. */
export const BACKGROUND_IMAGE_NAME = BACKGROUND_LEAVES["background-image"].label;

/** The Background section's fit and blur controls and their Settings map labels. */
export const BACKGROUND_FIT_LABEL = BACKGROUND_LEAVES["background-fit"].label;
export const BACKGROUND_BLUR_LABEL = BACKGROUND_LEAVES["background-blur"].label;
