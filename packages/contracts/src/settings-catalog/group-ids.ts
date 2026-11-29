/** The Configuration workspace's group vocabulary, in capability order. The client's group registry is total over it. */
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
  "worldInfo",
  "rosterPreset",
  // extensions shelf
  "plugins",
] as const;
export type ConfigGroupId = (typeof CONFIG_GROUP_IDS)[number];

export function isConfigGroupId(v: unknown): v is ConfigGroupId {
  return typeof v === "string" && (CONFIG_GROUP_IDS as readonly string[]).includes(v);
}
