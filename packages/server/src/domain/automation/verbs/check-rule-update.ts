// verbs: checkRuleUpdate — whether `updateRule` would write this tune for the caller, without writing it. It runs the
// update door's own order: the rule's authority gate (a miss collapses to the same leak-free NOT_FOUND the door
// raises), the place the proposal claims against the row's own, the row's FINGERPRINT against the one the proposer read,
// then the name/trigger/arm/predicate validation as the rule's AUTHOR — a co-host may edit, but the tools the rule
// drives must stay ones its author can reach, exactly as `updateRule` reads it. A refusal comes back as the door's own
// message; nothing is written.

import { AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR, automationRuleFingerprint } from "@orb/contracts/automation";
import { DomainForbiddenError, DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { CheckRuleUpdateParams } from "../contract/params.ts";
import type { AutomationContext, AutomationService } from "../contract/service.ts";
import { requireRuleAuthority } from "../guard.ts";
import { toRuleView } from "../persistence/rules.ts";
import { validateRuleInput } from "../persistence/validate.ts";
import { assertRuleName } from "../substrate/validate.ts";

/** Why a tune is refused when the row moved after the proposer read it. The card and the approval say the same
 *  sentence because both run this check — the approval's re-read calls `checkRuleUpdate`, it does not import this. */
const STALE_RULE_FINGERPRINT = "the rule changed since it was read; read it again before tuning it";

export function createCheckRuleUpdate(ctx: AutomationContext): AutomationService["checkRuleUpdate"] {
  return async (params: CheckRuleUpdateParams): Promise<string | null> => {
    try {
      const rule = await requireRuleAuthority(ctx, params.principal, params.ruleId);
      const view = toRuleView(rule);
      // An unreadable actions blob has no editable projection, so there is no fingerprint to match and no safe PUT to
      // preview: the editor's own repair is the only door for it.
      if (view.actionsCorrupt) {
        return "this rule's stored actions cannot be read, so the familiar cannot tune it safely — open the rule editor";
      }
      // The card shows the place the proposer named, so the row and the claim must agree: an edit can never move a
      // rule's lane, and a proposal that said the wrong one would show a scope the write would not honour.
      if (rule.chatId !== params.chatId) {
        return "this rule watches a different place than the proposal says; find_rules lists where each rule watches";
      }
      if (automationRuleFingerprint(view) !== params.fingerprint) {
        return STALE_RULE_FINGERPRINT;
      }
      assertRuleName(params.name);
      const cooldownSeconds = params.cooldownSeconds ?? 0;
      const maxFiresPerHour = params.maxFiresPerHour ?? AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR;
      await validateRuleInput(
        ctx,
        { chatId: rule.chatId, authorUserId: rule.ownerId },
        {
          trigger: params.trigger,
          predicateCel: params.predicateCel,
          actions: params.actions,
          cooldownSeconds,
          maxFiresPerHour,
          // The rule's OWNER, never the editing caller: reachability is a question about who ACTS (updateRule's own
          // header states it), and the buddy proposes a tune, not a change of author.
          authorUserId: rule.ownerId,
        },
      );
      return null;
    } catch (err) {
      if (err instanceof DomainOperationError || err instanceof DomainNotFoundError || err instanceof DomainForbiddenError) {
        return err.message;
      }
      throw err;
    }
  };
}
