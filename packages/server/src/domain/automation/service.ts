// Automation owns one ordering engine and arm dispatcher shared by watcher, manual and confirmed entries.
// Cross-feature operations remain injected; per-call rules stay with their owners.

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { createSerialLanes } from "@orb/kit/serial-lanes";
import type { AutomationContext, AutomationService, AutomationServiceDeps } from "./contract/service.ts";
import { runAnalysisConfirm } from "./engine/analysis-confirm.ts";
import { createArmExecutors } from "./engine/arm-executors.ts";
import { buildCelEnv } from "./engine/cel-env.ts";
import { createHandleEvent } from "./engine/handle-event.ts";
import { dispatchRuleNow, runStashedContinuation } from "./engine/run-now.ts";
import { hasActiveGame, isBookAttachedToChat, isBookOwnedBy } from "./persistence/canon-reads.ts";
import { createDispatchLifetimes } from "./substrate/dispatch-lifetimes.ts";
import { createCheckCondition } from "./verbs/check-condition.ts";
import { createCheckRule } from "./verbs/check-rule.ts";
import { createCheckRuleFromPreset } from "./verbs/check-rule-from-preset.ts";
import { createCheckRuleUpdate } from "./verbs/check-rule-update.ts";
import { createConfirmSuggestion } from "./verbs/confirm-suggestion.ts";
import { createCreateRule, createPlanRule } from "./verbs/create-rule.ts";
import { createCreateRuleFromPreset } from "./verbs/create-rule-from-preset.ts";
import { createDeleteGlobalVariable } from "./verbs/delete-global-variable.ts";
import { createDeleteRule } from "./verbs/delete-rule.ts";
import { createDisableBuddyRules } from "./verbs/disable-buddy-rules.ts";
import { createDismissSuggestion } from "./verbs/dismiss-suggestion.ts";
import { createGetGlobalVariable } from "./verbs/get-global-variable.ts";
import { createGetOwnerBudgets } from "./verbs/get-owner-budgets.ts";
import { createListBuddyFires } from "./verbs/list-buddy-fires.ts";
import { createListChatActivity } from "./verbs/list-chat-activity.ts";
import { createListFires } from "./verbs/list-fires.ts";
import { createListOwnerRules } from "./verbs/list-owner-rules.ts";
import { createListRulePresets } from "./verbs/list-rule-presets.ts";
import { createListRuleTools } from "./verbs/list-rule-tools.ts";
import { createListRules } from "./verbs/list-rules.ts";
import { createReorderRules } from "./verbs/reorder-rules.ts";
import { createResolveStreamAuthority } from "./verbs/resolve-stream-authority.ts";
import { createRunRuleNow } from "./verbs/run-rule-now.ts";
import { createSetGlobalVariable } from "./verbs/set-global-variable.ts";
import { createSetOwnerBudgets } from "./verbs/set-owner-budgets.ts";
import { createSetRuleEnabled } from "./verbs/set-rule-enabled.ts";
import { createSetRuleSuggestOnRefusal } from "./verbs/set-rule-suggest-on-refusal.ts";
import { createTestRule } from "./verbs/test-rule.ts";
import { createUpdateRule } from "./verbs/update-rule.ts";

export function createAutomationService(input: DbAssemblyInput<AutomationServiceDeps>): AutomationService {
  const deps: AutomationServiceDeps = { ...input, db: databaseForOwner(input.db) };
  const serialLanes = createSerialLanes();
  const ctx: AutomationContext = {
    ...deps,
    serialLanes,
    lifetimes: createDispatchLifetimes(deps.backgroundSignal),
    runArm: createArmExecutors({
      serialLanes,
      db: deps.db,
      ops: deps.ops,
      prng: deps.prng,
      notify: deps.notify,
      suggestions: deps.suggestions,
      newSuggestionId: deps.newSuggestionId,
      logger: deps.logger,
    }),
    runAnalysisConfirm,
    dispatchRuleNow: (rule, chatId, manualBy) => dispatchRuleNow(ctx, rule, chatId, manualBy),
    runStashedContinuation: (continuation, frame) => runStashedContinuation(ctx, continuation, frame),
    ruleConsentReads: {
      isBookAttachedToChat: (chatId, bookId) => isBookAttachedToChat(deps.db, chatId, bookId),
      isBookOwnedBy: (bookId, userId) => isBookOwnedBy(deps.db, bookId, userId),
      hasActiveGame: (chatId) => hasActiveGame(deps.db, chatId),
    },
    buildCelPlanes: (args) => buildCelEnv({ ops: deps.ops, db: deps.db, ...args }),
  };
  // Built ONCE and injected into BOTH mints: a preset's rule set is validated and shaped by the SAME planner
  // a hand-authored rule goes through (one validation, one row shape), and the dependency stays visible at
  // the composition root instead of hiding inside a verb→verb import. The two differ only in how they
  // COMMIT — one row, or one all-or-nothing batch.
  const planRule = createPlanRule(ctx);
  const createRule = createCreateRule(ctx, planRule);
  return {
    getGlobalVariable: createGetGlobalVariable(ctx),
    setGlobalVariable: createSetGlobalVariable(ctx),
    deleteGlobalVariable: createDeleteGlobalVariable(ctx),
    createRule,
    createRuleFromPreset: createCreateRuleFromPreset(ctx, planRule),
    listRulePresets: createListRulePresets(),
    updateRule: createUpdateRule(ctx),
    setRuleEnabled: createSetRuleEnabled(ctx),
    disableBuddyRules: createDisableBuddyRules(ctx),
    setRuleSuggestOnRefusal: createSetRuleSuggestOnRefusal(ctx),
    deleteRule: createDeleteRule(ctx),
    reorderRules: createReorderRules(ctx),
    listRules: createListRules(ctx),
    listOwnerRules: createListOwnerRules(ctx),
    listRuleTools: createListRuleTools(ctx),
    listFires: createListFires(ctx),
    listChatActivity: createListChatActivity(ctx),
    listBuddyFires: createListBuddyFires(ctx),
    getOwnerBudgets: createGetOwnerBudgets(ctx),
    setOwnerBudgets: createSetOwnerBudgets(ctx),
    testRule: createTestRule(ctx),
    checkCondition: createCheckCondition(),
    checkRule: createCheckRule(ctx),
    checkRuleUpdate: createCheckRuleUpdate(ctx),
    checkRuleFromPreset: createCheckRuleFromPreset(ctx),
    runRuleNow: createRunRuleNow(ctx),
    confirmSuggestion: createConfirmSuggestion(ctx),
    dismissSuggestion: createDismissSuggestion(ctx),
    resolveStreamAuthority: createResolveStreamAuthority(ctx),
    handleEvent: createHandleEvent(ctx),
  };
}
