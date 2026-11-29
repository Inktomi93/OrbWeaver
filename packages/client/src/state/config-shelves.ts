// The Configuration LIST's shelves: the named groups the config list paints, in paint order. The group ids themselves are the
// settings catalog's (`@orb/contracts/settings-catalog`).

/** The LIST's four named shelves, in paint order — the settings nav's `SETTINGS_GROUPS` (User/App) with the
 *  two shelves the unification added. `user`, NOT "you" (owner correction 2026-08-30): the mobile "You"
 *  sheet is a different thing that only exists on a phone, and a desktop shelf wearing its name would be
 *  two surfaces called one word. A shelf with zero visible groups paints nothing. */
export const CONFIG_SHELVES = ["user", "app", "collections", "extensions"] as const;
export type ConfigShelf = (typeof CONFIG_SHELVES)[number];
