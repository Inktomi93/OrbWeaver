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

import { AUTOMATION_DEPTH_HARD_CAP } from "#chat";
import type { AutomationCelEnv } from "./cel.ts";
import type { AutomationActionType, ChatTriggerType, DomainTriggerType } from "./vocabulary.ts";
import { AUTOMATION_CHAT_MAX_FIRES_PER_HOUR, AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR, AUTOMATION_RULE_MAX_FIRES_PER_HOUR } from "./vocabulary.ts";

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

/** `event.chatId` is on every fact: a room's id on a chat event, `null` on a library event. It is the one field a
 *  predicate must `has()`-guard before comparing when it may run in either lane. */
const CHAT_ONLY_FIELDS = ["chatId"] as const;
const MESSAGE_FIELDS = [
  ...CHAT_ONLY_FIELDS,
  "message.id",
  "message.role",
  "message.authorUserId",
  "message.characterId",
  "message.seq",
  "message.content",
] as const;
const TURN_FIELDS = [...CHAT_ONLY_FIELDS, "turn.intent", "turn.api", "turn.provider", "turn.model", "turn.speakerCharacterId", "turn.automationDepth"] as const;
const REACTION_FIELDS = [...CHAT_ONLY_FIELDS, "reaction.messageId", "reaction.variantId", "reaction.emoji", "reaction.added"] as const;

/** What a trigger's fact carries — the dotted fields a predicate may read under `event`. Unpopulated fields are
 *  ABSENT (never a default), so every read of an optional slot is `has()`-guarded. */
interface RuleTriggerFactTeaching {
  readonly fields: readonly string[];
}

/** One row per trigger type. `satisfies` over the closed union is the exhaustiveness pin: a new tuple member without a
 *  row fails `tsc`, and `tests/contracts/automation/teaching.contract.test.ts` fails until the row is given its fields. */
export const RULE_TRIGGER_TEACHING = {
  // chat bus
  chatOpened: { fields: CHAT_ONLY_FIELDS },
  chatCreated: { fields: CHAT_ONLY_FIELDS },
  messageCommitted: { fields: MESSAGE_FIELDS },
  messageEdited: { fields: MESSAGE_FIELDS },
  variantSelected: { fields: MESSAGE_FIELDS },
  messageHidden: { fields: MESSAGE_FIELDS },
  messagesDeleted: { fields: CHAT_ONLY_FIELDS },
  turnStarted: { fields: TURN_FIELDS },
  turnCompleted: { fields: TURN_FIELDS },
  turnAborted: { fields: [...TURN_FIELDS, "turn.abortReason"] },
  worldInfoActivated: { fields: [...CHAT_ONLY_FIELDS, "worldInfo.entryIds"] },
  personaSwitched: { fields: [...CHAT_ONLY_FIELDS, "persona.from", "persona.to"] },
  reactionsChanged: { fields: REACTION_FIELDS },
  chatUpdated: { fields: CHAT_ONLY_FIELDS },
  wiEntryAttached: { fields: CHAT_ONLY_FIELDS },
  wiEntryDetached: { fields: CHAT_ONLY_FIELDS },
  // domain bus
  ["character.updated"]: { fields: [...CHAT_ONLY_FIELDS, "character.id", "character.contentChanged"] },
  ["asset.created"]: { fields: [...CHAT_ONLY_FIELDS, "assetId"] },
  ["persona.updated"]: { fields: [...CHAT_ONLY_FIELDS, "personaId"] },
  ["world-info.updated"]: { fields: [...CHAT_ONLY_FIELDS, "worldBookId"] },
} as const satisfies Record<ChatTriggerType | DomainTriggerType, RuleTriggerFactTeaching>;

/** What an action needs and costs, beyond the arguments its arm schema declares. */
interface RuleActionTeaching {
  /** A room to act in. An owner-global rule (`chatId: null`) may not carry it. */
  readonly needsChat: boolean;
  /** A model call or a contributor's code the rule author funds; a rate refusal on one offers "run it now?". */
  readonly spends: boolean;
}

/** One row per action. The `label` the host reads comes from `armLabel` beside this file; the arguments from
 *  `automationActionSchema`. `needsChat`/`spends` are declared here and pinned to the engine's own records by the
 *  teaching test, so a row that disagrees with `AUTOMATION_ARM_SCOPE`/`SPEND_ARM_TYPES` is red. */
export const RULE_ACTION_TEACHING = {
  ["set_variable"]: { needsChat: false, spends: false },
  ["transform_draft"]: { needsChat: true, spends: false },
  ["insert_world_info_entry"]: { needsChat: false, spends: false },
  ["surface_quick_reply"]: { needsChat: true, spends: false },
  ["post_notification"]: { needsChat: true, spends: false },
  ["trigger_turn"]: { needsChat: true, spends: true },
  ["generate_image"]: { needsChat: false, spends: true },
  ["set_chat_background"]: { needsChat: true, spends: false },
  ["run_analysis"]: { needsChat: true, spends: true },
  ["run_tool"]: { needsChat: false, spends: true },
} as const satisfies Record<AutomationActionType, RuleActionTeaching>;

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

/** One budget field's meaning. */
interface RuleBudgetTeaching {
  readonly field: string;
  readonly teach: string;
}

/** The caps a rule lives under, read when a tool asks. A FUNCTION, not a constant: this module is a dependency of
 *  the barrel that re-exports it, so reading the barrel's constants at module load would be a dead-zone read. */
export function automationBudgetTeaching(): readonly RuleBudgetTeaching[] {
  return [
    {
      field: "cooldownSeconds",
      teach: "The least number of seconds between two fires of this rule; 0 means no cooldown. A `post_notification` arm forces at least 60.",
    },
    {
      field: "maxFiresPerHour",
      teach: `The most times this rule may fire in one hour, counting only fires that actually ran. 0..${AUTOMATION_RULE_MAX_FIRES_PER_HOUR}; the default is ${AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR}.`,
    },
    {
      field: "matchAutomationEvents",
      teach:
        "When false (the default), a rule ignores events another rule caused, so rules do not react to themselves. When true it sees them, up to the depth cap below.",
    },
    {
      field: "chatFiresPerHour",
      teach: `Across every rule in one chat, at most ${AUTOMATION_CHAT_MAX_FIRES_PER_HOUR} fires an hour by default (the owner's own ceiling can lower it).`,
    },
    {
      field: "automationDepth",
      teach: `A rule-caused event carries its cascade depth, and no rule may chain past depth ${AUTOMATION_DEPTH_HARD_CAP}. A depth of 0 is a human act.`,
    },
  ];
}
