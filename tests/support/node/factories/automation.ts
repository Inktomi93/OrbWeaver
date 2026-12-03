// Automation seeds run the production verbs and return their outcomes; rows-tier twins in `rows/automation.ts` read the
// rows. The one fixture no verb can produce, an unreadable stored rule, is named for what it is and planted by
// `seedUndecodableAutomationRule`.

import { automationRuleToolsSchema, fireViewSchema, rulePresetViewSchema, ruleViewSchema } from "@orb/contracts/automation";
import type { automationFires, automationOwnerBudgets, automationRuleState, globalVariables } from "@orb/db";
import { automationRules } from "@orb/db";
import type { ServicesResult } from "@orb/server/entry/compose";
import { sql } from "drizzle-orm";
import type { ServerProducerRoot } from "../server.ts";

export type AutomationService = ServicesResult["services"]["automation"];

export type AutomationRuleRow = typeof automationRules.$inferSelect;
export type AutomationOwnerBudgetRow = typeof automationOwnerBudgets.$inferSelect;
export type GlobalVariableRow = typeof globalVariables.$inferSelect;
type AutomationFireRow = typeof automationFires.$inferSelect;
type AutomationRuleStateRow = typeof automationRuleState.$inferSelect;

/** Run the owner's rule creation; the public view it returns is the seed's whole result. */
export async function seedAutomationRule(
  root: ServerProducerRoot,
  params: Parameters<AutomationService["createRule"]>[0],
): Promise<Awaited<ReturnType<AutomationService["createRule"]>>> {
  return await root.services.automation.createRule(params);
}

/** Run the owner's rule creation, then replace its stored actions with bytes the schema cannot decode. The create and
 *  update doors decode through that schema, so no verb can write this row: it is the only door to the read surfaces'
 *  unreadable-rule arm, and it is named for the state rather than for a table. */
export async function seedUndecodableAutomationRule(
  root: ServerProducerRoot,
  params: Parameters<AutomationService["createRule"]>[0],
): Promise<Awaited<ReturnType<AutomationService["createRule"]>>> {
  const created = await root.services.automation.createRule(params);
  await root.db.run(sql`UPDATE ${automationRules} SET actions = ${JSON.stringify([{ not: "an arm" }])} WHERE id = ${created.id}`);
  return created;
}

export interface SeededCreatedAutomationRule {
  readonly view: Awaited<ReturnType<AutomationService["createRule"]>>;
  readonly row: AutomationRuleRow;
}

type AutomationViewParams = Parameters<AutomationService["listRules"]>[0] & Pick<Parameters<AutomationService["listFires"]>[0], "ruleId">;

export interface CapturedAutomationViews {
  readonly rules: Awaited<ReturnType<AutomationService["listRules"]>>;
  readonly ownerRules: Awaited<ReturnType<AutomationService["listOwnerRules"]>>;
  readonly presets: ReturnType<AutomationService["listRulePresets"]>;
  readonly tools: Awaited<ReturnType<AutomationService["listRuleTools"]>>;
  readonly fires: Awaited<ReturnType<AutomationService["listFires"]>>;
  readonly activity: Awaited<ReturnType<AutomationService["listChatActivity"]>>;
}

/** Read the actual management projections without deriving them from private rule or fire rows. */
export async function captureAutomationViews(root: ServerProducerRoot, params: AutomationViewParams): Promise<CapturedAutomationViews> {
  const automation = root.services.automation;
  const presets = automation.listRulePresets();
  const [rules, ownerRules, tools, fires, activity] = await Promise.all([
    automation.listRules(params),
    automation.listOwnerRules(params),
    automation.listRuleTools(params),
    automation.listFires(params),
    automation.listChatActivity(params),
  ]);
  return {
    rules: rules.map((view) => ruleViewSchema.parse(view)),
    ownerRules: ownerRules.map((view) => ruleViewSchema.parse(view)),
    presets: presets.map((view) => rulePresetViewSchema.parse(view)),
    tools: automationRuleToolsSchema.parse(tools),
    fires: fires.map((view) => fireViewSchema.parse(view)),
    activity: activity.map((view) => fireViewSchema.parse(view)),
  };
}

export type SeededAutomationConfirmation = Omit<SeededAutomationRun, "result">;

/** Run the rule dry run; the verb's own result is the seed's whole result. */
export async function seedAutomationTestFires(
  root: ServerProducerRoot,
  params: Parameters<AutomationService["testRule"]>[0],
): Promise<Awaited<ReturnType<AutomationService["testRule"]>>> {
  return await root.services.automation.testRule(params);
}

export interface SeededAutomationTestFires {
  readonly result: Awaited<ReturnType<AutomationService["testRule"]>>;
  readonly fires: readonly AutomationFireRow[];
}
export interface SeededAutomationRun {
  readonly result: Awaited<ReturnType<AutomationService["runRuleNow"]>>;
  readonly fires: readonly AutomationFireRow[];
  readonly state: AutomationRuleStateRow | undefined;
}
