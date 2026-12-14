import type { TriggerFact } from "@orb/contracts/automation";
import type { TurnOrigin } from "@orb/contracts/chat";
import type { PluginSuggestedAct } from "@orb/contracts/plugin";
import type { ChatId, MessageId, PluginId, UserId } from "@orb/kit/ids";

/** The owner's per-user global plane as one chat turn's macro read cache; automation owns the table. */
export type LoadGlobalVariablesOp = (ownerId: UserId) => Promise<Record<string, string>>;

// A turn's origin as the cascade guard reads it (chat's `getTurnOrigin`) — the depth
//  the turn ran at. `null` when the ref names no committed reply slot in the chat.
export interface ChatAutomationReads {
  /** The triggering message projected to the CEL fact (the SELECTED variant's content, D26). `null` when
   *  the id names no live slot (a raced delete). */
  readonly getMessageFact: (chatId: ChatId, messageId: MessageId) => Promise<NonNullable<TriggerFact["message"]> | null>;

  /** The cascade-guard depth read off a committed reply slot. `null` = no such slot / a human turn. */
  readonly getTurnOrigin: (chatId: ChatId, messageId: MessageId) => Promise<TurnOrigin | null>;

  /** The chat's CURRENT runtime variables — the materialized delta-fold cache (CEL `vars`). */
  readonly readVariables: (chatId: ChatId) => Promise<Record<string, string>>;

  /** The chat's config-plane ChoiceBlock picks (CEL `choice`). */
  readonly readChoicePicks: (chatId: ChatId) => Promise<Record<string, string>>;
}

/** Execute a CONFIRMED plugin-origin act through `domain/plugin`'s own bridge — declared here as a TYPE and
 *  wired at `entry/compose` (the cake: automation never imports plugin). The op rebuilds the plugin's bridge
 *  from the `pluginId` + installer, so the confirmed act takes the plugin's OWN gates and belts, and re-checks
 *  nothing about authority: the confirm verb already gated the host, claimed the ask take-once, and re-ran
 *  the actor's host authority. Rejects on any refusal; the verb surfaces it as `action_error`. */
export type ExecutePluginSuggestion = (req: {
  readonly pluginId: PluginId;
  readonly installerUserId: UserId;
  readonly chatId: ChatId;
  readonly act: PluginSuggestedAct;
}) => Promise<void>;
