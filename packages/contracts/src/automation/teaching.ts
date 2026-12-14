// @orb/contracts/automation — THE RULE ENGINE'S TEACHING. What a trigger's fact carries, which fields a predicate
// may read, what each action is (and whether it needs a room or spends money), the CEL roots and the no-room rule,
// and what the budget fields mean.
//
// THE TEACHING LIVES BESIDE THE VOCABULARY IT NAMES, and the engine READS the same tables rather than keeping a
// second copy: `FACT_SHAPE` (the resolver's taxonomy filter) and `CHAT_KEYED_CEL_ROOTS` (the write-edge matrix's
// forbidden global roots) moved HERE and are imported back by `fact-resolver.ts` / `validate.ts`. A trigger or an
// arm added to the contracts tuples therefore fails `tsc` in this file (every record below is `satisfies` a
// `Record` over the closed union), and the familiarity's `describe_rule` cannot drift from the engine it describes.
//
// THIS FILE IMPORTS TYPES ONLY FROM `./cel.ts` (the CEL-env shape) and its caps from `./vocabulary.ts`, the LEAF
// modules the barrel re-exports beside this file: a read of an INDEX binding from here would make the barrel a
// dependency of itself (an import cycle). The one table that needs the caps (`automationBudgetTeaching`) is a
// FUNCTION, read when a tool asks, never at module init.
import type { AutomationCelEnv } from "./cel.ts";
import type { ChatTriggerType, DomainTriggerType } from "./vocabulary.ts";

/** How each trigger's event resolves to a fact. The resolver's taxonomy filter: a type absent here is not trigger
 *  vocabulary (a delta/warning beat, a crew/rpg mirror) and its event is skipped. A homed tuple → derived union,
 *  so a new member without a shape fails `tsc`. */
const AUTOMATION_TRIGGER_FACT_SHAPES = [
  "chatScope",
  "message",
  "turn",
  "worldInfo",
  "persona",
  "reaction",
  "character",
  "assetId",
  "personaId",
  "worldBookId",
] as const;
export type AutomationTriggerFactShape = (typeof AUTOMATION_TRIGGER_FACT_SHAPES)[number];

export const AUTOMATION_TRIGGER_FACT_SHAPE = {
  // chat bus
  chatOpened: "chatScope",
  chatCreated: "chatScope",
  messageCommitted: "message",
  messageEdited: "message",
  variantSelected: "message",
  messageHidden: "message",
  messagesDeleted: "chatScope",
  turnStarted: "turn",
  turnCompleted: "turn",
  turnAborted: "turn",
  worldInfoActivated: "worldInfo",
  personaSwitched: "persona",
  // NOT the `message` shape, deliberately: the reaction's own facts (which emoji, added or removed) are the only
  // things a reaction rule can select on, and the reacted-to PROSE is reachable through `messageId`.
  reactionsChanged: "reaction",
  chatUpdated: "chatScope",
  wiEntryAttached: "chatScope",
  wiEntryDetached: "chatScope",
  // domain bus
  ["character.updated"]: "character",
  ["asset.created"]: "assetId",
  ["persona.updated"]: "personaId",
  ["world-info.updated"]: "worldBookId",
} as const satisfies Record<ChatTriggerType | DomainTriggerType, AutomationTriggerFactShape>;

/** One CEL root a predicate may read, and whether only a room can bind it. */
interface RuleCelRootTeaching {
  readonly root: Exclude<keyof AutomationCelEnv, "timeZone">;
  readonly needsChat: boolean;
  readonly teach: string;
}

/** The predicate's vocabulary. `timeZone` is on the env but is never bound into CEL (the clock's `now.hour` is);
 *  `event` is absent under `{{expr::…}}`, where no event exists. */
export const AUTOMATION_CEL_ROOTS = [
  { root: "event", needsChat: false, teach: "The resolved trigger fact: the fields this trigger's row lists, under `event.`." },
  { root: "vars", needsChat: true, teach: "The chat's current runtime variables, as a string map. Absent keys must be `has()`-guarded." },
  { root: "choice", needsChat: true, teach: "The chat's choice-block picks merged over the preset's defaults, as a string map." },
  { root: "global", needsChat: false, teach: "The RULE AUTHOR's own per-user global variables, as a string map — never another member's." },
  { root: "chat", needsChat: true, teach: "Narrow room projections: `chat.id` and `chat.messageCount`." },
  { root: "now", needsChat: false, teach: "The clock sampled once per dispatch in the rule's zone: `now.epochMs`, `now.hour`, `now.dayOfWeek` (0 = Sunday)." },
] as const satisfies readonly RuleCelRootTeaching[];

/** The roots a chat-less rule's condition may not NAME (`validate.ts`'s predicate half of the owner-global matrix).
 *  Derived from the table above, so the refusal and its teaching are one home. A refusal names the first chat-keyed
 *  root in the PREDICATE's AST order (`rootIdentifiers`), never this array's order. */
export const CHAT_KEYED_CEL_ROOTS: readonly string[] = AUTOMATION_CEL_ROOTS.filter((entry) => entry.needsChat).map((entry) => entry.root);

/** The complement: every root a chat-less rule's condition MAY name. Derived from the same table, so the two refusal
 *  messages (the validator's and the familiarity's teaching) cannot drift from the vocabulary. */
export const CHAT_LESS_CEL_ROOTS: readonly string[] = AUTOMATION_CEL_ROOTS.filter((entry) => !entry.needsChat).map((entry) => entry.root);
