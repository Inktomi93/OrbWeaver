import type { ConfigGroupId } from "@orb/contracts/settings-catalog";
import { CONFIG_GROUP_IDS } from "@orb/contracts/settings-catalog";

export function isConfigGroupId(v: unknown): v is ConfigGroupId {
  return typeof v === "string" && (CONFIG_GROUP_IDS as readonly string[]).includes(v);
}
