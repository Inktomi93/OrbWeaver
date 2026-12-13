// verb: isMemoryEnabled — whether memory runs for a host: the host has not opted out and the admin default mode is not
// off. Both facts are settings data, so the memory sweeps and the embeddings receipt gate read it here, below chat.

import type { IsMemoryEnabledOp } from "@orb/contracts/settings";
import type { SettingsContext } from "../contract/service.ts";
import { readUserSettings } from "../persistence/queries.ts";

export function createIsMemoryEnabled(ctx: SettingsContext): IsMemoryEnabledOp {
  return async (hostUserId) => (await readUserSettings(ctx.db, hostUserId)).config.memory.enabled && ctx.getEffectiveConfig().memoryDefaults.mode !== "off";
}
