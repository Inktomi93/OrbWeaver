// verb: testRule — the dry-run (host-only, 04 §2). Builds a TriggerFact synthesized from the rule's trigger, evaluates the predicate, and MACRO-RENDERS every arm's
// template — executing NOTHING (no injected op, no budget debit). Logs an `outcome:"test_run"` fire row for
// provenance. The dry-run env is the planes a live dispatch reads (`engine/cel-env.ts`, through `ctx.buildCelPlanes`): the tester's globals, the chat's
// variables and picks, and its message count.

import type { TestRunResult } from "@orb/contracts/automation";
import type { TestRuleParams } from "../contract/params.ts";
import type { AutomationContext, AutomationService } from "../contract/service.ts";
import { requireRuleAuthority } from "../guard.ts";
import { insertFire } from "../persistence/fires.ts";
import { toRuleView } from "../persistence/rules.ts";
import { evaluatePredicate, renderArmPreview, ruleClock, synthFact } from "../substrate/dry-run.ts";

export function createTestRule(ctx: AutomationContext): AutomationService["testRule"] {
  return async ({ principal, ruleId }: TestRuleParams): Promise<TestRunResult> => {
    const rule = await requireRuleAuthority(ctx, principal, ruleId);
    const view = toRuleView(rule);
    const nowMs = ctx.now();
    const chatId = rule.chatId;
    // An owner-GLOBAL rule has no room, so there is no message count to read — its dry run has to be honest
    // about that rather than count someone's messages. `chatScoped` then keeps the three chat-keyed CEL roots
    // UNBOUND for the whole preview, so a template that reads one previews as the error it would really be at
    // fire time (`substrate/macro-render.ts` states the rule).
    const chatScoped = chatId !== null;
    // The planes a live dispatch reads (the chat's variables and picks, the globals, the message count), so a
    // preview of `{{getvar}}` or `{{expr::vars.x}}` shows the value the live render will. The globals are the TESTER's,
    // never the rule owner's: a live fire needs its owner to still hold the host seat, but a dry run by a later host
    // would otherwise show that host the former host's private globals. Read-only: nothing here is written back, and
    // a `{{setvar}}` in a preview lands in a copy.
    const planes = await ctx.buildCelPlanes({ authorUserId: principal.userId, chatId, fact: synthFact(view.trigger, chatId) });
    const env = { ...planes, ...ruleClock(nowMs, rule.timeZone) };

    const predicate = evaluatePredicate(view.predicateCel, env, chatScoped);
    const arms = view.actions.map((action) => renderArmPreview(action, { env, chatScoped, nowMs, prng: ctx.prng }));

    await insertFire(ctx.db, {
      id: ctx.newFireId(),
      ruleId,
      chatId,
      triggerType: view.trigger.type,
      outcome: "test_run",
      detail: { predicate, arms },
      automationDepth: 0,
      firedAt: nowMs,
    });
    return { predicate, arms };
  };
}
