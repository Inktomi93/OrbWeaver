import type { ProseSlotId } from "@orb/contracts";
import { CHAT_PROSE_SLOTS } from "@orb/contracts/chat";

/** The `react` tool's registered description — the slot's SHIPPED default, resolved at module load (the
 *  `IMAGERY_GENERATE_IMAGE_TOOL_DESCRIPTION` posture: compose-time registration has no user in scope). */
export const CHAT_REACT_TOOL_DESCRIPTION = CHAT_PROSE_SLOTS["chat.tool.reactDescription"].text;

/** `formatStrings` key → slot id. The ONE map every `formatStrings` reader funnels through (`turn.ts`'s
 *  nudges, the assembler's `wiFormat`), so no reader can re-spell an id or re-spell a fallback. */
export const PRESET_FORMAT_SLOT_IDS = {
  continueNudge: "preset.format.continueNudge",
  impersonateNudge: "preset.format.impersonateNudge",
  responseNudge: "preset.format.responseNudge",
  wiFormat: "preset.format.wiFormat",
  newChatMarker: "preset.format.newChatMarker",
} as const satisfies Record<string, ProseSlotId>;
