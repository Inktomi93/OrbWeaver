// domain/automation/substrate/rule-feed — the ONE place that answers "announce this rule event to whom?".
//
// It exists because the answer stopped being unconditional at C5. `AutomationBusEvent` is a per-CHAT feedback
// bus: `rulesChanged` carries a `chatId`, and the transport source fans it to that chat's subscribers
// (`transport/trpc/stream/sources/automation.ts`). An owner-GLOBAL rule has no chat, so a lifecycle write on
// one has nobody on that bus to tell — and the five verbs that emit this event would each have had to
// re-derive that, which is exactly how one of them ends up emitting a fabricated chat id and delivering an
// owner's private rule churn into an unrelated room.
//
// THE RULE-SET GAP IS NAMED, NOT PAPERED OVER: `rulesChanged` still has no owner-plane arm, and the
// owner-global surface (the Automation settings pane) reconciles through each mutation's own `invalidates`
// instead. What `notifyRulesChanged` guarantees meanwhile is that no verb quietly invents a room.
//
// A RULE TERMINAL HAS BOTH ARMS (4621). `ruleFired`/`ruleErrored` follow a durable `automation_fires` write,
// and that ledger's reader — the Den's Rule fires tab (`listBuddyFires`) — is owner-scoped and NOT inside a
// chat. The per-chat arm alone left a cold Den with no chat surface receiving nothing until a remount, and a
// chat-less rule had no arm at all. So the terminal also announces on the per-USER bus as `firesChanged`. It
// is not a second driver for a chat surface: the automation room's client map no longer names the ledger, so
// a client hearing both rooms re-reads it once. `ruleAutoDisabled` deliberately has no owner arm — the
// corrupt-blob disable writes no fire row, so there is no ledger move to announce.

import type { AutomationRuleId, ChatId, UserId } from "@orb/kit/ids";
import type { AutomationContext } from "../contract/service.ts";

/** Announce that a chat's rule set moved, when there IS a chat. A chat-less (owner-global) rule emits
 *  nothing — see the header for why that is the honest answer rather than a missing case. */
export function notifyRulesChanged(ctx: Pick<AutomationContext, "notify">, chatId: ChatId | null): void {
  if (chatId === null) {
    return;
  }
  ctx.notify({ type: "rulesChanged", chatId });
}

/** One rule lifecycle terminal, the scope it happened in, and the rule's owner (the per-USER arm's address). */
interface RuleTerminalNotice {
  readonly type: "ruleFired" | "ruleErrored" | "ruleAutoDisabled";
  /** The rule's chat, or NULL for an owner-GLOBAL rule (C5). */
  readonly chatId: ChatId | null;
  readonly ruleId: AutomationRuleId;
  readonly ownerId: UserId;
}

/** Announce one rule terminal on every plane it is visible on: the chat's own feedback bus when there is a
 *  room, and the owner's user bus for the two terminals that wrote a fire row (see the header). */
export function notifyRuleTerminal(ctx: Pick<AutomationContext, "notify" | "emitUserEvent">, notice: RuleTerminalNotice): void {
  if (notice.chatId !== null) {
    ctx.notify({ type: notice.type, chatId: notice.chatId, ruleId: notice.ruleId });
  }
  if (notice.type !== "ruleAutoDisabled") {
    ctx.emitUserEvent(notice.ownerId, { type: "firesChanged", ruleId: notice.ruleId });
  }
}
