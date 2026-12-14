// The words a rule is named in: its trigger as a phrase, each action arm as the thing it does, where it watches, and the
// one-line gloss. The rules surface, the buddy's approval cards and the buddy's chat tools read the same vocabulary, so
// it lives beside the vocabulary it names rather than in a client feature.
//
// THE DISPATCHES ARE SWITCHES, NOT OBJECT LITERALS: the wire vocabularies are snake_case (`set_variable`) and dotted
// (`character.updated`), and an object literal keyed by them fights `useNamingConvention`. Each switch is exhaustive over
// its closed tuple with a `never` default, so a new trigger or arm fails `tsc` HERE until it is given copy.
//
// `triggerLabel` takes a plain `string` on purpose: `FireView.triggerType` is a stored column typed `string`, not the
// union, so a fire written before a vocabulary change must still render. An unknown value falls back to itself.

import type { ChatId } from "@orb/kit/ids";
import type { AutomationActionType, ChatTriggerType, DomainTriggerType } from "./vocabulary.ts";
import { CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "./vocabulary.ts";

/** The plain-English phrase for a CHAT-bus trigger — "when this rule looks", in the room's own terms. */
function chatTriggerLabel(type: ChatTriggerType): string {
  switch (type) {
    case "chatOpened":
      return "when you open this chat";
    case "messageCommitted":
      return "after every message";
    case "messageEdited":
      return "when a message is edited";
    case "variantSelected":
      return "when a swipe is picked";
    case "turnStarted":
      return "when a reply starts";
    case "turnCompleted":
      return "after each reply";
    case "turnAborted":
      return "when a reply is stopped";
    case "worldInfoActivated":
      return "when a world book entry fires";
    case "personaSwitched":
      return "when this chat switches persona";
    case "chatCreated":
      return "when the chat is created";
    case "messageHidden":
      return "when a message is hidden";
    case "messagesDeleted":
      return "when messages are deleted";
    case "reactionsChanged":
      return "when someone reacts to a message";
    case "chatUpdated":
      return "when this chat's settings change";
    case "wiEntryAttached":
      return "when a world book entry is attached";
    case "wiEntryDetached":
      return "when a world book entry is detached";
    default: {
      const exhaustive: never = type;
      throw new Error(`unhandled chat trigger type: ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** The plain-English phrase for a DOMAIN-bus trigger (library events, not room events). Each names the library, so none reads
 *  like a room event of the same noun. */
function domainTriggerLabel(type: DomainTriggerType): string {
  switch (type) {
    case "character.updated":
      return "when a library character is edited";
    case "asset.created":
      return "when an image is saved";
    case "persona.updated":
      return "when a library persona is edited";
    case "world-info.updated":
      return "when a library world book is edited";
    default: {
      const exhaustive: never = type;
      throw new Error(`unhandled domain trigger type: ${JSON.stringify(exhaustive)}`);
    }
  }
}

function isChatTriggerType(type: string): type is ChatTriggerType {
  return (CHAT_TRIGGER_TYPES as readonly string[]).includes(type);
}

function isDomainTriggerType(type: string): type is DomainTriggerType {
  return (DOMAIN_TRIGGER_TYPES as readonly string[]).includes(type);
}

/** A trigger discriminator as a host-facing phrase. Unknown values (a stored fire from an older
 *  vocabulary) fall back to the raw value rather than throwing away the row. */
export function triggerLabel(type: string): string {
  if (isChatTriggerType(type)) {
    return chatTriggerLabel(type);
  }
  return isDomainTriggerType(type) ? domainTriggerLabel(type) : type;
}

/** One action arm as the THING IT DOES, not its wire discriminator. */
export function armLabel(type: AutomationActionType): string {
  switch (type) {
    case "set_variable":
      return "set a variable";
    case "transform_draft":
      return "rewrite part of the prompt";
    case "insert_world_info_entry":
      return "write a lore entry";
    case "surface_quick_reply":
      return "offer quick replies";
    case "post_notification":
      return "post a notice";
    case "trigger_turn":
      return "ask for a reply";
    case "generate_image":
      return "generate an image";
    case "set_chat_background":
      return "change the background";
    // The quiet think-first pass (S5). "Study", not "analyze": the label names what the host FEELS the rule
    // doing (reading the scene and steering quietly), not the wire mechanism.
    case "run_analysis":
      return "study the story";
    // Names the ACT, not the mechanism: the arm's payload carries WHICH tool, and a label that said "run_tool"
    // would leak the wire discriminator into the one surface whose job is to not speak it.
    case "run_tool":
      return "run a tool";
    default: {
      const exhaustive: never = type;
      throw new Error(`unhandled automation action type: ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** What a rule does, read from its trigger and every action and never from its description: the line an approval shows
 *  when the description is a proposer's own words. A `run_tool` action names its tool, the only identity it carries. */
export function ruleActsLine(rule: {
  readonly trigger: { readonly type: string };
  readonly actions: readonly ({ readonly type: Exclude<AutomationActionType, "run_tool"> } | { readonly type: "run_tool"; readonly name: string })[];
}): string {
  const does = rule.actions.map((action) => (action.type === "run_tool" ? `${armLabel(action.type)} "${action.name}"` : armLabel(action.type)));
  return `Runs ${triggerLabel(rule.trigger.type)}: ${does.join(", ")}.`;
}

const RULE_SCOPE_LABELS = { room: "This chat", everyChat: "Every chat" } as const;

/** Where a rule watches: its own room, or every chat for an owner-global rule (`chatId: null`). */
export function ruleScopeLabel(chatId: ChatId | null): string {
  return chatId === null ? RULE_SCOPE_LABELS.everyChat : RULE_SCOPE_LABELS.room;
}
