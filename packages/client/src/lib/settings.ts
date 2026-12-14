import { NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import { DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";

// Per-kind delivery choices, stored sparse: a kind the user never chose is absent and follows
// `NOTIFICATION_DELIVERY_DEFAULTS`, so a default that moves reaches everyone who never chose. A patch writes one
// kind at a time (`deepMergePlain` recurses), and `null` returns a kind to its default (the parse drops it).
/** The settings keys that hold an override map: a sparse record whose entries have no default of their own, keyed by a
 *  closed tuple. A settings leaf may bind one entry of such a map, and only a member of its tuple. */
export const SETTINGS_OVERRIDE_MAP_ENTRIES = {
  "notifications.delivery": NOTIFICATION_TYPES,
} as const satisfies Readonly<Record<string, readonly string[]>>;

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = DEFAULT_USER_SETTINGS.appearance;
