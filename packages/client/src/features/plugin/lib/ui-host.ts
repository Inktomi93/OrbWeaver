import type { PluginUiHostCallCode } from "@orb/contracts/plugin";
import { PLUGIN_UI_HOST_CALL_CODES } from "@orb/contracts/plugin";

const PLUGIN_UI_HOST_CALL_CODE_SET: ReadonlySet<string> = new Set(Object.values(PLUGIN_UI_HOST_CALL_CODES));

/** Whether a refusal reason is one a scripted surface's guest may receive. */
export function isPluginUiHostCallCode(reason: string): reason is PluginUiHostCallCode {
  return PLUGIN_UI_HOST_CALL_CODE_SET.has(reason);
}
