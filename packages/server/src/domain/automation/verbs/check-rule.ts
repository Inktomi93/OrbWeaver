// verbs: checkRule — whether `createRule` would mint a rule for the caller, without minting it. It runs the create
// door's own checks in its order: the scope's host gate for a chat rule, then the per-rule validation the planner runs,
// as the caller. A refusal comes back as the door's own message; nothing is written and no id is drawn.

import { DomainForbiddenError, DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { CheckRuleParams } from "../contract/params.ts";
import type { AutomationContext, AutomationService } from "../contract/service.ts";
import { requireChatHost } from "../guard.ts";
import { validateRuleCreate } from "../persistence/validate.ts";

export function createCheckRule(ctx: AutomationContext): AutomationService["checkRule"] {
  return async (params: CheckRuleParams): Promise<string | null> => {
    try {
      if (params.chatId !== null) {
        await requireChatHost(ctx, params.principal, params.chatId);
      }
      await validateRuleCreate(ctx, { chatId: params.chatId, authorUserId: params.principal.userId }, params);
      return null;
    } catch (err) {
      if (err instanceof DomainOperationError || err instanceof DomainNotFoundError || err instanceof DomainForbiddenError) {
        return err.message;
      }
      throw err;
    }
  };
}
