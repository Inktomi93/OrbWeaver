// verb: disableBuddyRules — the one control that turns off every rule the caller's buddy made (D364). It acts on the
// caller's own rows only, by `owner_id`, and goes through the same index and ask upkeep `setRuleEnabled` runs, so a
// rule it turned off stops firing at once. One-shot: a rule the user turns back on afterwards stays on.

import type { DisableBuddyRulesParams } from "../contract/params.ts";
import type { AutomationContext, AutomationService } from "../contract/service.ts";
import { disableBuddyRuleRows } from "../persistence/rules.ts";
import { notifyRulesChanged } from "../substrate/rule-feed.ts";

export function createDisableBuddyRules(ctx: AutomationContext): AutomationService["disableBuddyRules"] {
  return async ({ principal }: DisableBuddyRulesParams): Promise<number> => {
    const disabled = await disableBuddyRuleRows(ctx.db, principal.userId, ctx.now());
    for (const rule of disabled) {
      ctx.suggestions.voidRule(rule.id);
      ctx.lifetimes.endRule(rule.id);
    }
    await ctx.enabled.refresh();
    await ctx.transforms.refresh();
    for (const chatId of new Set(disabled.map((rule) => rule.chatId))) {
      notifyRulesChanged(ctx, chatId);
    }
    return disabled.length;
  };
}
