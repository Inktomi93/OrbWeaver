import { ST_CHAT_PRESET_FAMILY } from "@orb/contracts/import";

/** The file stem SillyTavern names a preset by, for a preset named here: the qualifier comes off again. */
export function stChatPresetStem(name: string): string {
  const qualifier = ` (${ST_CHAT_PRESET_FAMILY})`;
  return name.endsWith(qualifier) ? name.slice(0, -qualifier.length) : name;
}
