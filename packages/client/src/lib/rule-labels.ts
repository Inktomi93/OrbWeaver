import type { AutomationActionType } from "@orb/contracts/automation";
import { armLabel, triggerLabel } from "@orb/contracts/automation";

/** The rule row's SECOND line: what this rule does, in the words the rule itself carries. A minted rule
 *  stores its catalogue entry's own summary as `description` (`createRuleFromPreset` writes
 *  `description: preset.summary`), so the catalogue's plain-English sentence — the copy the review called
 *  the only place a user learns what a rule does — follows the rule onto the row. A hand-authored rule with
 *  no description falls back to WHEN it looks + WHAT it does, never a discriminator and an arm count.
 *
 *  THE FALLBACK MAY NOT SAY "does nothing" WHEN IT MEANS "cannot be read". `actions` is `[]` in both
 *  cases and only `actionsCorrupt` separates them, so the empty-arm phrasing — a statement about what the
 *  AUTHOR configured — is simply false of an unreadable blob. The unreadable arm names the trigger it still
 *  honestly knows and stops there; the row's error notice carries the rest. */
export function ruleGloss(rule: {
  readonly description: string | null;
  readonly trigger: { readonly type: string };
  readonly actions: readonly { readonly type: AutomationActionType }[];
  readonly actionsCorrupt?: boolean;
}): string {
  if (rule.description !== null && rule.description.trim() !== "") {
    return rule.description;
  }
  if (rule.actionsCorrupt === true) {
    return `Runs ${triggerLabel(rule.trigger.type)}: but what it does can't be read.`;
  }
  const first = rule.actions[0];
  const does = first === undefined ? "does nothing" : armLabel(first.type);
  const more = rule.actions.length > 1 ? `, +${rule.actions.length - 1} more` : "";
  return `Runs ${triggerLabel(rule.trigger.type)}: ${does}${more}.`;
}
