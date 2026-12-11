// The Configuration group vocabulary: the closed tuple the client's config-group registry is total over, and the type of the
// shell's `openConfigTo` navigation. The settings categories, the member collections and the persona surface are one
// vocabulary, sorted into four shelves the LIST paints as named groups.
//
// A collection group keeps the id its owner already exports (`worldInfo`, `rosterPreset`): each is the one home of its kind,
// rides the `data-collection` attributes the CTs address, and keys the per-device disclosure store. A config-local kebab id
// would fork the id from the kind everywhere else, and `rosterPreset` is never renamed.

/** The config-group vocabulary. Tuple order is the `agent-nav` capability order and the within-shelf tiebreak when two groups
 *  share an `order`; the LIST paints `(shelf, order, id)`.
 *
 *  `plugins` is the one `extensions`-shelf group: a plugin's own settings ride its row inside it, so the door never grows per
 *  install. `admin` is `when`-gated on its definition; `about` is ungated, so a member can read the install version. */
export const CONFIG_GROUP_IDS = [
  // user shelf
  "personas",
  "appearance",
  "chat-behavior",
  "notifications",
  "workloads",
  "backup",
  // app shelf
  "connections",
  "automation",
  "admin",
  "about",
  "regex",
  "wordLists",
  "worldInfo",
  "rosterPreset",
  // extensions shelf
  "plugins",
  "buddy",
] as const;
export type ConfigGroupId = (typeof CONFIG_GROUP_IDS)[number];

export function isConfigGroupId(v: unknown): v is ConfigGroupId {
  return typeof v === "string" && (CONFIG_GROUP_IDS as readonly string[]).includes(v);
}
