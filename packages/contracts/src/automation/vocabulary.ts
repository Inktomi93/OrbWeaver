// @orb/contracts/automation — THE CLOSED VOCABULARY and the caps that describe it, in a LEAF module.
//
// WHY A LEAF: the barrel re-exports the host's words (`rule-labels.ts`) and the engine's teaching (`teaching.ts`),
// and both must name these tuples/caps at RUNTIME — a label switch reads the trigger tuple, a budget line prints
// the fire caps. Importing them from `./index.ts` would make each of those modules a dependency of the barrel that
// depends on it: an import cycle, which `noImportCycles` refuses. Nothing here imports `./index.ts`; the barrel
// imports and re-exports this module, so consumers keep the one door.
//
// The tuples are the db's bus↔type CHECK source (`packages/db/src/schema/automation.ts`, tuple-DERIVED DDL), so a
// widening is a generated-baseline edit as well as a tuple edit.

import type { ChatBusEvent } from "#chat";
import type { DomainEventType } from "#events";

/** `ChatBusEvent` discriminators automation may trigger on — a subset of the frozen chat-bus union. Each
 *  member carries or reads back its cascade depth (`packages/server/src/domain/automation/substrate/fact-resolver.ts`). */
export const CHAT_TRIGGER_TYPES = [
  "chatOpened",
  "messageCommitted",
  "messageEdited",
  "variantSelected",
  "turnStarted",
  "turnCompleted",
  "turnAborted",
  "worldInfoActivated",
  "personaSwitched",
  "chatCreated",
  // A member reacted to a reply. The one trigger whose fact is a HUMAN's in-room signal rather than a turn or a
  // config edit; its fact carries the emoji and the add/remove direction, so a predicate can select on both.
  "reactionsChanged",
  "messageHidden",
  "messagesDeleted",
  "chatUpdated",
  "wiEntryAttached",
  "wiEntryDetached",
] as const satisfies readonly ChatBusEvent["type"][];
export type ChatTriggerType = (typeof CHAT_TRIGGER_TYPES)[number];

/** `DomainEvent` types automation may trigger on. The agents/rpg members are reserved — they enter
 *  service when their domains land their domain-event mirrors.
 *
 *  IT CARRIES ALL FOUR LIVE DOMAIN EVENTS. An event that exists on no bus is NOT vocabulary: the
 *  `crew.*`/`rpg.*` mirrors stay documented in `@orb/contracts/events`'s own header, never tupled here.
 *  Every member of this tuple is paired with the `automation_rules` bus↔type CHECK, which is
 *  tuple-DERIVED DDL — so any widening here is a generated-baseline edit (`db/schema/automation.ts`). */
export const DOMAIN_TRIGGER_TYPES = [
  "character.updated",
  "asset.created",
  // The entity→room freshness bridge's two events, also trigger vocabulary.
  "persona.updated",
  "world-info.updated",
] as const satisfies readonly DomainEventType[];
export type DomainTriggerType = (typeof DOMAIN_TRIGGER_TYPES)[number];

/** Shared authoring/storage bounds; live admission remains the domain's responsibility. */
export const AUTOMATION_RULE_NAME_MAX_CHARS = 120;
export const AUTOMATION_RULE_MAX_FIRES_PER_HOUR = 240;
export const AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR = 30;

// ── the per-chat rate cap (loop safety) ──────────────────────────────────────────────────────────
// The per-chat FIRE-RATE ceiling — the loop-safety belt that bounds a runaway automation (a rule that keeps
// re-firing) from hammering a paid API. It is a FIXED ceiling with no stored override (owner ruling): the
// dispatch rate gate and the atomic fire reservation both import THIS const. It is a rate cap, never a spend
// ceiling — cost visibility stays, enterprise spend enforcement does not.

/** The per-chat fire-rate ceiling: every chat's rules together admit at most this many fires per hour. */
export const AUTOMATION_CHAT_MAX_FIRES_PER_HOUR = 120;

// The ordered action arms.
export const AUTOMATION_ACTION_TYPES = [
  "set_variable",
  "transform_draft",
  "insert_world_info_entry",
  "surface_quick_reply",
  "post_notification",
  "trigger_turn",
  "generate_image",
  "set_chat_background",
  // The quiet-analysis arm. Placed BEFORE `run_tool` deliberately: it is a first-party model-lane
  // arm and `run_tool` stays the tuple's closing closed/open BOUNDARY member (the D146-a comment below).
  // The tuple position is also the arm-vocabulary display order (`rule-copy.ts::ARM_LABELS` derives it).
  "run_analysis",
  "run_tool",
] as const;
export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number];
