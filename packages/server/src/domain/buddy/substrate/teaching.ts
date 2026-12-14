import type { AutomationActionType, ChatTriggerType, DomainTriggerType } from "@orb/contracts/automation";
import { AUTOMATION_CHAT_MAX_FIRES_PER_HOUR, AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR, AUTOMATION_RULE_MAX_FIRES_PER_HOUR } from "@orb/contracts/automation";
import { AUTOMATION_DEPTH_HARD_CAP } from "@orb/contracts/chat";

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
 *  row fails `tsc`, and `tests/server/domain/buddy/substrate/teaching.contract.test.ts` fails until the row is given its fields. */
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
