// verbs: checkRuleFromPreset — what `createRuleFromPreset` would mint for the caller, without minting it. It runs the
// mint door's own order: the preset/chat SCOPE pairing, the chat's host gate, then the shared preset planner and
// `validateRuleCreate` for every member. The preview therefore shows the titles, arms (with their defaults parsed)
// and budgets the mint would write, planned by the VERY function the mint plans through, so a card can never show a
// set the approval would not write. Nothing is stored, no id is drawn and no `rulesChanged` is announced.

import { automationTriggerFor } from "@orb/contracts/automation";
import { DomainForbiddenError, DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { CheckRuleFromPresetParams, CheckRuleFromPresetResult, RulePresetPreviewRule } from "../contract/params.ts";
import type { ErasedRulePresetDef } from "../contract/presets.ts";
import { RULE_PRESETS } from "../contract/presets.ts";
import type { AutomationContext, AutomationService } from "../contract/service.ts";
import { requireChatHost } from "../guard.ts";
import { validateRuleCreate } from "../persistence/validate.ts";
import { assertRulePresetScope, planRulePresetRules } from "../substrate/presets.ts";

export function createCheckRuleFromPreset(ctx: AutomationContext): AutomationService["checkRuleFromPreset"] {
  return async (params: CheckRuleFromPresetParams): Promise<CheckRuleFromPresetResult> => {
    try {
      // The id is a closed union and `RULE_PRESETS` is exhaustive over it — the lookup is total by `tsc`.
      const preset: ErasedRulePresetDef = RULE_PRESETS[params.presetId];
      assertRulePresetScope(preset, params.chatId);
      return { ok: true, rules: await previewPresetRules(ctx, params, preset) };
    } catch (err) {
      if (err instanceof DomainOperationError || err instanceof DomainNotFoundError || err instanceof DomainForbiddenError) {
        return { ok: false, refusal: err.message };
      }
      throw err;
    }
  };
}

/** The mint's own chat-host gate, planner and per-member validation, with no write and no id drawn. */
async function previewPresetRules(
  ctx: AutomationContext,
  params: CheckRuleFromPresetParams,
  preset: ErasedRulePresetDef,
): Promise<readonly RulePresetPreviewRule[]> {
  const chatId = preset.scope === "global" ? null : params.chatId;
  if (chatId !== null) {
    await requireChatHost(ctx, params.principal, chatId);
  }
  const set = planRulePresetRules(preset, params.knobs ?? {});
  const rules: RulePresetPreviewRule[] = [];
  for (const rule of set.rules) {
    const trigger = automationTriggerFor(rule.triggerType);
    // The creating host IS the author on this path (`checkRule`'s own reading), so the tool-reachability probe
    // asks about the human who is about to approve, exactly as the mint will.
    const validated = await validateRuleCreate(
      ctx,
      { chatId, authorUserId: params.principal.userId },
      {
        name: rule.name,
        trigger,
        predicateCel: rule.predicateCel,
        actions: rule.arms,
        cooldownSeconds: rule.cooldownSeconds,
        ...(rule.maxFiresPerHour === undefined ? {} : { maxFiresPerHour: rule.maxFiresPerHour }),
      },
    );
    rules.push({
      name: rule.name,
      description: rule.description,
      trigger,
      predicateCel: rule.predicateCel,
      actions: validated.actions,
      cooldownSeconds: validated.cooldownSeconds,
      maxFiresPerHour: validated.maxFiresPerHour,
    });
  }
  return rules;
}
