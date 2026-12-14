import type { DroppedAppendFanEvent, DurableChatBusEvent } from "@orb/contracts/chat";
import { DROPPED_APPEND_FANS } from "@orb/contracts/chat";

/** The most {@link REGEX_SCRIPT_NOT_APPLIED_CODE} warnings one turn or edit writes, the first in pass order. Each is a
 *  durable row any member's turn can cause, so a host library of broken scripts must not grow the room's log per
 *  script. */
export const REGEX_NOT_APPLIED_NAMED_MAX = 8;

/** The maximum length of a transform's ABORT reason — the string a refused turn tells its author. Capped
 *  because it is untrusted text (a guest writes it) that reaches a refusal surface. */
export const PROMPT_TRANSFORM_ABORT_REASON_MAX = 200;

/** Narrow a dropped event to one that still fans live, read off {@link DROPPED_APPEND_FANS}. */
export function fansWhenDropped(event: DurableChatBusEvent): event is DroppedAppendFanEvent {
  return DROPPED_APPEND_FANS[event.type];
}
