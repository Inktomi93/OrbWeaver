// verbs: the chat area's expert tools (D364), registered at compose on the tool-use registry's agent partition, area
// `chat`. They answer from the live registries (the settings schema, the settings catalog's places and teaching copy,
// the rule proposal schema, the rule vocabulary and its teaching, the rule mint's own condition check) and never touch a
// workspace, so they run in a chat turn with no session.
//
// THE RULE TOOLS TEACH THE ENGINE, NOT THE FILE. `describe_rule` answers from `@orb/contracts/automation`'s teaching
// tables — every trigger's fact shape and readable fields, every action's arguments and what it needs or spends, the
// CEL roots and the no-room rule, the budget fields — the same tables the resolver and the write edge enforce from, so
// the two cannot drift. `find_rules` and `explain_rule` read the caller's own rules through the doors the rules surface
// uses, and `list_rule_presets` reads the shipped catalogue by what each preset does.
//
// EVERY ANSWER IS PAGED TO FIT ONE TOOL RESULT. The record clips a tool result at TOOL_RESULT_CHARS_MAX, and a clipped
// JSON answer is not JSON, so `find_settings` with no section answers the SECTION INDEX — every settings section with the
// keys it holds — and one section's rows per call (every setting's label and place together is past the cap), and
// `describe_rule` returns the field index and ONE field's schema per call (the whole proposal schema and every fact
// shape together do not fit), and `list_rule_presets` lists knob KEYS with one preset's knob descriptors read by id.
// `find_rules` and `explain_rule` check their own size and say so rather than let a long list or a rule with huge
// templates arrive as half a JSON document.
//
// SECURITY: every answer is for the human the buddy acts for, read through that human's own doors, and the agent
// principal never gains a role of its own. A role-gated place in the catalog shows only when the kernel allows the
// human its action, asked on every call of the human's principal as read at that call, so a role change applies at
// the buddy's next step; a place hidden by role answers as a place that does not exist. A setting's stored value is
// shown only for a setting the buddy may propose, so the excluded classes the security note names stay out of the
// model's context. A rule reads only from a chat the human HOSTS (the list door is host-gated) or from their own
// owner-global lane, so a rule in somebody else's chat is not this caller's to see or tune. A draft goes through
// `writeDraft`, which re-reads the kind's grant and stores only what the kind's parse admits; the user applies it,
// never the buddy. An instance setting drafts only through its own tool, which a turn whose human is not an admin is
// never offered, and its draft parses for the human's role as read at that call.

import type { AutomationActionType, ChatTriggerType, DomainTriggerType, RulePresetView } from "@orb/contracts/automation";
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_CEL_ROOTS,
  AUTOMATION_TRIGGER_FACT_SHAPE,
  armLabel,
  automationRuleEditableOf,
  automationRuleFingerprint,
  automationTriggerFor,
  CHAT_KEYED_CEL_ROOTS,
  CHAT_LESS_CEL_ROOTS,
  CHAT_TRIGGER_TYPES,
  DOMAIN_TRIGGER_TYPES,
  ruleActsLine,
  ruleScopeLabel,
  triggerLabel,
} from "@orb/contracts/automation";
import type { BuddyProposalKind, BuddySettingReference } from "@orb/contracts/buddy";
import { BUDDY_INSTANCE_SETTINGS_TOOL, BUDDY_LINK_SETTING_TOOL, BUDDY_OFFERED_TRIGGERS } from "@orb/contracts/buddy";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ToolHandlerResult } from "@orb/contracts/tool-use";
import { DomainInternalFaultError } from "@orb/kit/errors";
import { z } from "zod";
import type { AgentToolExecutionData } from "#src/ports/tool-use.ts";
import { TOOL_RESULT_CHARS_MAX } from "../contract/loop.ts";
import type { BuddyContext, BuddyHostedRule, BuddyService, RegisterAgentTool } from "../contract/service.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import type { AllowsGlobal } from "../substrate/catalog.ts";
import { visibleKeyedLeaves, visiblePane, visiblePanes, visiblePlace, visiblePlaceOf } from "../substrate/catalog.ts";
import { catalogKeyGaps, catalogServedGaps } from "../substrate/check.ts";
import { buddyRuleProposalFieldSchemas, buddyRuleProposalFields, buddySettingsReference, buddySettingsSectionSchema } from "../substrate/index.ts";
import { automationBudgetTeaching, RULE_ACTION_TEACHING, RULE_TRIGGER_TEACHING } from "../substrate/teaching.ts";

// The kinds draft_proposal writes. Every other kind has its own drafting tool, so each kind has one way in.
const DRAFT_PROPOSAL_KINDS = ["rule", "settings"] as const satisfies readonly BuddyProposalKind[];

// A schema as JSON Schema for the model; a part JSON Schema cannot state reads as any value.
const jsonSchemaOf = (schema: z.ZodType): unknown => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });

/** A listing tool's reference argument: a model fills an optional argument, so "all", a wildcard or a blank one asks
 *  for the whole catalogue exactly as leaving it out does; any other text names one row. The row's own spelling is
 *  kept, since a field or preset id is camelCase. */
function listingRef(value: string | undefined): string | undefined {
  const ref = value?.trim();
  return ref === undefined || ref === "" || ref === "*" || ref.toLowerCase() === "all" ? undefined : ref;
}

const findSettingsArgs = z.strictObject({
  section: z.string().optional().describe("A settings section such as chat; leave it out to list every section."),
});
const explainSettingArgs = z.strictObject({
  section: z.string().describe("The setting's section, such as chat — or the Settings pane that shows it, such as appearance."),
  key: z.string().describe("The setting's key in that section, such as enterSends — or the key the pane's row lists for it."),
});
const describeRuleArgs = z.strictObject({
  field: z
    .string()
    .optional()
    .describe('One field of a rule proposal, such as trigger; leave it out, or say "all", for the whole shape and the engine\'s teaching.'),
});
const checkConditionArgs = z.strictObject({
  condition: z.string().min(1).describe("The rule's CEL condition."),
  global: z.boolean().describe("True for a rule with no chat, which may not read a room's state."),
});
const findRulesArgs = z.strictObject({
  query: z.string().optional().describe("Only rules whose name, description or chat title contains this text; leave it out to list every rule."),
});
// A rule reference the model read from find_rules: a raw string, never a branded id. A tool's args schema is projected
// with `projectJsonSchema` for the model, and every id schema here carries a `.transform()` that projection throws on
// (`packages/contracts/src/rpg/tools.ts` states the law for this surface). The handler only matches the string against
// the rows the caller may see, so an invented reference answers as a rule that does not exist.
const explainRuleArgs = z.strictObject({
  ruleRef: z.string().describe("The rule's id, as find_rules lists it."),
});
// The ids ride in the argument's own description, so a model that fills the argument reads the refs it may name
// instead of inventing one; the refusal below carries them again for a model that guessed anyway.
const listRulePresetsArgsFor = (presetIds: readonly string[]): z.ZodObject<{ presetRef: z.ZodOptional<z.ZodString> }, z.core.$strict> =>
  z.strictObject({
    presetRef: z
      .string()
      .optional()
      .describe(`One rule preset's id, exactly one of ${presetIds.join(", ")}; leave it out, or say "all", to list every rule preset.`),
  });
const listPaneArgs = z.strictObject({
  group: z.string().optional().describe("A settings pane such as chat-behavior; leave it out to list every pane."),
});
const linkSettingArgs = z.strictObject({
  group: z.string().describe("The pane, such as chat-behavior."),
  sub: z.string().describe("The section in that pane, such as streaming."),
  setting: z.string().optional().describe("One setting in that section, such as smooth-stream; leave it out to point at the section."),
});
const draftProposalArgs = z.strictObject({
  kind: z.enum(DRAFT_PROPOSAL_KINDS).describe("What the draft proposes."),
  json: z.string().describe("The draft as JSON text, in the shape a proposal file of this kind holds."),
});
const draftInstanceSettingsArgs = z.strictObject({
  json: z.string().describe('The draft as JSON text: {"changes":[{"key":"corpusAutoindex","value":false}]}. A value of null clears the override.'),
});

/** One trigger in the host's words, with what its fact carries and whether the familiar may propose it. */
function triggerTeaching(type: ChatTriggerType | DomainTriggerType): Record<string, unknown> {
  return {
    trigger: automationTriggerFor(type),
    meaning: triggerLabel(type),
    offered: BUDDY_OFFERED_TRIGGERS.includes(type),
    factShape: AUTOMATION_TRIGGER_FACT_SHAPE[type],
    fields: RULE_TRIGGER_TEACHING[type].fields,
  };
}

const triggerCatalogue = (): readonly Record<string, unknown>[] => [...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES].map((type) => triggerTeaching(type));

/** One action in the host's words, and what it needs or spends. Its ARGUMENTS ride in the `actions` field's JSON
 *  schema, which is the shape a proposal is parsed against; spelling them again here would duplicate that shape. */
function actionTeaching(type: AutomationActionType): Record<string, unknown> {
  return {
    type,
    meaning: armLabel(type),
    needsChat: RULE_ACTION_TEACHING[type].needsChat,
    spends: RULE_ACTION_TEACHING[type].spends,
  };
}

const actionCatalogue = (): readonly Record<string, unknown>[] => AUTOMATION_ACTION_TYPES.map((type) => actionTeaching(type));

/** The predicate's vocabulary and the one scope rule a global condition lives under. */
function celTeaching(): Record<string, unknown> {
  return {
    roots: AUTOMATION_CEL_ROOTS,
    globalRule: `A rule with chatId null watches the library, so its condition may not name ${CHAT_KEYED_CEL_ROOTS.join(", ")} — only ${CHAT_LESS_CEL_ROOTS.join(", ")}. An optional event field is absent rather than defaulted, so guard every read with has().`,
    templates: "An action's text fields are templates; {{expr::<condition>}} evaluates at fire time with no event in scope.",
  };
}

// The engine's teaching, PAGED: the record clips a tool result at TOOL_RESULT_CHARS_MAX and a clipped JSON answer is
// not JSON, so the whole proposal schema and every trigger's fact shape cannot ride in one answer. No field named is
// the index a model reads first; naming a field adds its schema and, for the three that carry a closed vocabulary,
// that vocabulary. Each page is sized to clear the cap with room to spare.
function describeRule(args: z.infer<typeof describeRuleArgs>): ToolHandlerResult {
  const field = listingRef(args.field);
  if (field === undefined) {
    return {
      ok: true,
      value: {
        fields: buddyRuleProposalFields(),
        howToAsk:
          'Ask for one field to read its schema: "trigger" lists every trigger with the fields its event carries, "actions" every action with its arguments, "predicateCel" the condition roots.',
        cel: celTeaching(),
        budgets: automationBudgetTeaching(),
      },
    };
  }
  const schema = Object.hasOwn(buddyRuleProposalFieldSchemas, field) ? buddyRuleProposalFieldSchemas[field] : undefined;
  if (schema === undefined) {
    return { ok: false, error: `describe_rule: a rule proposal has no field ${field}` };
  }
  return {
    ok: true,
    value: {
      field,
      schema: jsonSchemaOf(schema),
      ...(field === "trigger" ? { triggers: triggerCatalogue() } : {}),
      ...(field === "actions" ? { actions: actionCatalogue() } : {}),
      ...(field === "predicateCel" ? { cel: celTeaching() } : {}),
    },
  };
}

// A rule as the lists show it: the words it is named in, where it watches, and the fingerprint an edit must name.
function listedRule(hosted: BuddyHostedRule): Record<string, unknown> {
  const { rule } = hosted;
  return {
    id: rule.id,
    name: rule.name,
    chatId: rule.chatId,
    chatTitle: hosted.chatTitle,
    scope: ruleScopeLabel(rule.chatId),
    enabled: rule.enabled,
    autoDisabled: rule.autoDisabled,
    origin: rule.origin,
    trigger: triggerLabel(rule.trigger.type),
    actions: rule.actionsCorrupt ? [] : rule.actions.map((action) => armLabel(action.type)),
    actionsCorrupt: rule.actionsCorrupt,
    fingerprint: rule.actionsCorrupt ? null : automationRuleFingerprint(rule),
  };
}

// Whether a listed rule answers a find_rules query: its name, its description or the room it lives in.
function matchesQuery(hosted: BuddyHostedRule, query: string): boolean {
  const needle = query.toLowerCase();
  return [hosted.rule.name, hosted.rule.description ?? "", hosted.chatTitle ?? ""].some((text) => text.toLowerCase().includes(needle));
}

// The kernel's answer for the human the buddy acts for, as their principal reads now rather than when the turn began.
async function allowsFor(ctx: BuddyContext, exec: AgentToolExecutionData<"chat">): Promise<AllowsGlobal> {
  const principal = await ctx.resolvePrincipal(exec.principal.userId);
  return (action) => ctx.allowsGlobal(principal, action);
}

// A setting as the lists show it, with the place in Settings that holds it when the human can see one.
function listed(allows: AllowsGlobal, entry: BuddySettingReference): Record<string, unknown> {
  const place = visiblePlaceOf(allows, entry);
  return {
    section: entry.section,
    key: entry.key,
    proposable: entry.proposable,
    ...(place === undefined ? {} : { label: place.label, place: place.address }),
  };
}

// One settings section as the no-section answer lists it: the key the next call takes, how many settings it holds, how
// many the buddy may propose, and the KEYS themselves, so the model knows which door to ask for. The keys alone name
// what each section holds; every setting's label and place together is past TOOL_RESULT_CHARS_MAX, which the section
// call answers one setting at a time.
function settingsIndex(reference: readonly BuddySettingReference[]): readonly Record<string, unknown>[] {
  const bySection = new Map<string, BuddySettingReference[]>();
  for (const entry of reference) {
    const entries = bySection.get(entry.section);
    if (entries === undefined) {
      bySection.set(entry.section, [entry]);
    } else {
      entries.push(entry);
    }
  }
  return [...bySection].map(([section, entries]) => ({
    section,
    settings: entries.length,
    proposable: entries.filter((entry) => entry.proposable).length,
    keys: entries.map((entry) => entry.key),
  }));
}

// A setting addressed by its Settings-pane seat rather than its own settings section: the visible leaf under `pane`
// whose wire key is `key`, resolved through the section the leaf declares its key lives in. Only a leaf that names one
// distinct setting answers — a pane with two such leaves, or a leaf whose key is a path below a setting (a delivery
// kind's entry) resolves to nothing, and the caller refuses.
function seatSetting(
  reference: readonly BuddySettingReference[],
  allows: AllowsGlobal,
  args: { readonly section: string; readonly key: string },
): BuddySettingReference | undefined {
  const hits = new Map<string, BuddySettingReference>();
  for (const leaf of visibleKeyedLeaves(allows, args.section, args.key)) {
    for (const entry of reference) {
      if (entry.section === leaf.settingsSection && entry.key === leaf.key) {
        hits.set(`${entry.section}.${entry.key}`, entry);
      }
    }
  }
  return hits.size === 1 ? [...hits.values()][0] : undefined;
}

async function explainSetting(ctx: BuddyContext, exec: AgentToolExecutionData<"chat">, args: z.infer<typeof explainSettingArgs>): Promise<ToolHandlerResult> {
  const allows = await allowsFor(ctx, exec);
  const reference = buddySettingsReference();
  const entry = reference.find((candidate) => candidate.section === args.section && candidate.key === args.key) ?? seatSetting(reference, allows, args);
  if (entry === undefined) {
    return {
      ok: false,
      error: `explain_setting: there is no setting ${args.section}.${args.key}; find_settings lists them by section, and list_pane names each row's own section`,
    };
  }
  const section = buddySettingsSectionSchema.safeParse(entry.section);
  const value = entry.proposable && section.success ? await ctx.expertOps.readSetting(exec.principal, section.data, entry.key) : undefined;
  const teach = visiblePlaceOf(allows, entry)?.teach;
  return {
    ok: true,
    value: {
      ...listed(allows, entry),
      ...(teach === undefined || teach === null ? {} : { teach }),
      schema: jsonSchemaOf(entry.schema),
      ...(value === undefined ? {} : { value }),
    },
  };
}

// One rule as its own tune reads it: the row's words and state, then the EXACT editable projection an edit proposal
// carries, so a tune starts from the values the write will replace rather than from a guess. A rule whose projection
// cannot ride in one answer (the record clips at TOOL_RESULT_CHARS_MAX) is still read by its row, and says plainly that
// the user tunes it in the editor — half a rule is not a tune.
async function explainRule(ctx: BuddyContext, exec: AgentToolExecutionData<"chat">, ruleId: string): Promise<ToolHandlerResult> {
  const hosted = (await ctx.expertOps.listRules(exec.principal)).find((candidate) => candidate.rule.id === ruleId);
  if (hosted === undefined) {
    return { ok: false, error: `explain_rule: there is no rule ${ruleId} in a chat you host; find_rules lists the rules you can tune` };
  }
  const { rule } = hosted;
  const row = {
    ...listedRule(hosted),
    description: rule.description,
    position: rule.position,
    acts: rule.actionsCorrupt ? null : ruleActsLine(rule),
    cooldownSeconds: rule.cooldownSeconds,
    maxFiresPerHour: rule.maxFiresPerHour,
    matchAutomationEvents: rule.matchAutomationEvents,
    suggestOnRefusal: rule.suggestOnRefusal,
    timeZone: rule.timeZone,
    lastError: rule.lastError,
    lastFiredAt: rule.lastFiredAt,
    createdAt: rule.createdAt,
    rulePresetId: rule.rulePresetId,
    rulePresetKnobs: rule.rulePresetKnobs,
  };
  if (rule.actionsCorrupt) {
    return {
      ok: true,
      value: { ...row, tunable: false, why: "this rule's stored actions cannot be read, so it cannot be tuned; the user edits it in the rule editor" },
    };
  }
  const full = {
    ...row,
    tunable: true,
    editable: automationRuleEditableOf(rule),
    howToTune:
      'Draft mode "edit" with this id as ruleId, this fingerprint, this chatId and the editable fields you mean to change; the fingerprint is read again when the user approves, and a row that moved since is refused stale.',
  };
  return {
    ok: true,
    value:
      JSON.stringify(full).length <= TOOL_RESULT_CHARS_MAX
        ? full
        : { ...row, tunable: false, why: "this rule's editable fields are longer than one tool answer can carry; the user tunes it in the rule editor" },
  };
}

// One catalogue row: the preset's words, its scope, what it spends, and the KEYS its knobs are addressed by. The knob
// descriptors themselves are what a single-preset answer carries — the whole catalogue's would not fit in one tool
// result (the record clips at TOOL_RESULT_CHARS_MAX, and a clipped JSON answer is not JSON).
const presetSummary = (preset: RulePresetView): Record<string, unknown> => ({
  id: preset.id,
  scope: preset.scope,
  title: preset.title,
  summary: preset.summary,
  ruleCount: preset.ruleCount,
  spends: preset.spends,
  knobKeys: preset.knobs.map((knob) => knob.key),
});

function listRulePresets(presets: readonly RulePresetView[], presetRef: string | undefined): ToolHandlerResult {
  const ref = listingRef(presetRef);
  if (ref === undefined) {
    return {
      ok: true,
      value: {
        rulePresets: presets.map((row) => presetSummary(row)),
        howToPropose:
          'Propose one with mode "preset": name its presetId and its chatId (null for a library-wide rule preset, or the chat a one-chat rule preset should watch). Overrides go in "knobs", keyed by knobKeys; list_rule_presets with one presetRef reads every knob in full.',
      },
    };
  }
  const preset = presets.find((candidate) => candidate.id === ref);
  return preset === undefined
    ? {
        ok: false,
        error: `list_rule_presets: there is no rule preset ${ref}; the rule presets are ${presets.map((row) => row.id).join(", ")}; list_rule_presets with no presetRef lists them`,
      }
    : { ok: true, value: preset };
}

function listPane(allows: AllowsGlobal, group: string | undefined): ToolHandlerResult {
  if (group === undefined) {
    return { ok: true, value: visiblePanes(allows) };
  }
  const sections = visiblePane(allows, group);
  return sections === undefined
    ? { ok: false, error: `list_pane: there is no pane ${group}; list_pane with no group lists them` }
    : { ok: true, value: { group, sections } };
}

function linkSetting(allows: AllowsGlobal, args: z.infer<typeof linkSettingArgs>): ToolHandlerResult {
  const place = visiblePlace(allows, args.group, args.sub, args.setting);
  if (place === undefined) {
    const named = [args.group, args.sub, ...(args.setting === undefined ? [] : [args.setting])].join("/");
    return { ok: false, error: `link_setting: there is no place ${named} in Settings; list_pane lists them` };
  }
  return { ok: true, value: { link: place.address, label: place.label, ...(place.teach === null ? {} : { teach: place.teach }) } };
}

/** The draft write, injected by the service so this verb never imports another verb. */
type WriteDraft = BuddyService["writeDraft"];

/** The buddy's settings tools answer from catalog leaves alone, so the shipped catalog must place every setting they
 *  explain: a proposable setting with no single leaf, or a keyed leaf whose key belongs to no setting of the section
 *  it names, leaves the buddy an address no door answers. Both lists are static properties of the catalog and the
 *  reference, so this is a registration-time assertion; both come in as arguments so a test can force the throw with a
 *  synthetic reference instead of shipping a broken catalog. */
export function requireSettingsPlaced(catalog: typeof CONFIG_CATALOG, reference: readonly BuddySettingReference[]): void {
  const gaps = [
    ...catalogServedGaps(
      catalog,
      reference.filter((entry) => entry.proposable),
    ),
    ...catalogKeyGaps(catalog, reference),
  ];
  if (gaps.length > 0) {
    throw new DomainInternalFaultError(`the buddy's settings tools cannot place: ${gaps.join("; ")}`);
  }
}

export function createRegisterChatTools(ctx: BuddyContext, writeDraft: WriteDraft): (register: RegisterAgentTool<"chat">) => void {
  // Fail registration rather than teach the model an address no door answers.
  requireSettingsPlaced(CONFIG_CATALOG, buddySettingsReference());
  return (register) => {
    register({
      name: "find_settings",
      source: "agent",
      area: "chat",
      description:
        "List the user's settings sections and the keys each holds; name a section to list its settings with what you may propose and the place in Settings that holds each one.",
      argsSchema: findSettingsArgs,
      handler: async ({ section }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        const allows = await allowsFor(ctx, exec);
        const reference = buddySettingsReference();
        return section === undefined
          ? {
              ok: true,
              value: {
                sections: settingsIndex(reference),
                howToAsk:
                  'Ask for one section to list its settings with their label, their place in Settings and whether you may propose them: find_settings({section: "chat"}).',
              },
            }
          : { ok: true, value: reference.filter((entry) => entry.section === section).map((entry) => listed(allows, entry)) };
      },
    });
    register({
      name: "explain_setting",
      source: "agent",
      area: "chat",
      description:
        "Explain one setting in the app's own words: what it does and what it affects, its schema, whether you may propose it, and, when you may, the value the user holds now.",
      argsSchema: explainSettingArgs,
      handler: async (args, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return await explainSetting(ctx, exec, args);
      },
    });
    register({
      name: "describe_rule",
      source: "agent",
      area: "chat",
      description:
        'Describe the rule engine: the proposal\'s fields with what each is for, the condition vocabulary and what the budget fields mean. Name a field to read its schema; "trigger" also lists every trigger with the fields its event carries, "actions" every action with its arguments and whether it needs a chat or spends money, "predicateCel" the condition roots.',
      argsSchema: describeRuleArgs,
      handler: async (args, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return describeRule(args);
      },
    });
    register({
      name: "find_rules",
      source: "agent",
      area: "chat",
      description:
        "List the automation rules the user hosts, each in the host's own words with where it watches and its fingerprint. The fingerprint is what an edit proposal must name; explain_rule reads one rule in full.",
      argsSchema: findRulesArgs,
      handler: async ({ query }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        const hosted = await ctx.expertOps.listRules(exec.principal);
        const matching = query === undefined ? hosted : hosted.filter((candidate) => matchesQuery(candidate, query));
        const rows = matching.map((candidate) => listedRule(candidate));
        // The record clips a tool result at TOOL_RESULT_CHARS_MAX and a clipped JSON answer is not JSON. The shipped
        // answers are sized to clear the cap; this list is the user's own, so a list that cannot fit is REFUSED with
        // the way to narrow it, never handed over as half a list the model would read as the whole.
        return JSON.stringify(rows).length <= TOOL_RESULT_CHARS_MAX
          ? { ok: true, value: rows }
          : { ok: false, error: `find_rules: ${String(matching.length)} rules do not fit in one answer; narrow with query` };
      },
    });
    register({
      name: "explain_rule",
      source: "agent",
      area: "chat",
      description:
        "Read one automation rule in full: its words, state and budgets, where it watches, its fingerprint, and the EXACT editable values an edit proposal replaces. Use it before tuning a rule; a rule whose fields cannot fit in one answer says so and stays the user's to edit.",
      argsSchema: explainRuleArgs,
      handler: async ({ ruleRef }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return await explainRule(ctx, exec, ruleRef);
      },
    });
    register({
      name: "list_rule_presets",
      source: "agent",
      area: "chat",
      description:
        "List the shipped rule presets, each by what it does, its scope, what it spends and its knob keys; name one id to read its knobs in full. A rule preset is a tested automation pattern the user can add instead of a hand-written rule; proposing one keeps its scope and lineage.",
      argsSchema: listRulePresetsArgsFor(ctx.expertOps.listRulePresets().map((row) => row.id)),
      handler: async ({ presetRef }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return listRulePresets(ctx.expertOps.listRulePresets(), presetRef);
      },
    });
    register({
      name: "check_condition",
      source: "agent",
      area: "chat",
      description: "Check a rule's CEL condition exactly as saving the rule would. Returns ok, or why saving would refuse it.",
      argsSchema: checkConditionArgs,
      handler: async ({ condition, global }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        const refusal = ctx.expertOps.checkCondition({ global, predicateCel: condition });
        return refusal === null ? { ok: true, value: { condition, passes: true } } : { ok: false, error: `check_condition: ${refusal}` };
      },
    });
    register({
      name: "draft_proposal",
      source: "agent",
      area: "chat",
      description:
        'Draft a rule or a settings change for the user to approve. A rule draft names a mode: "create" for a new rule, "edit" to tune an existing one (name its ruleId and the fingerprint find_rules gave), or "preset" to mint a shipped rule preset. The host checks it; a draft that passes waits on the user\'s approval screen, and nothing changes until they approve it.',
      argsSchema: draftProposalArgs,
      handler: async ({ kind, json }, exec) => {
        let value: unknown;
        try {
          value = JSON.parse(json);
        } catch (err) {
          if (err instanceof SyntaxError) {
            return { ok: false, error: `draft_proposal: the json is not valid JSON: ${err.message}` };
          }
          throw err;
        }
        const written = await writeDraft({ principal: exec.principal, kind, value });
        return written.kind === "stored"
          ? { ok: true, value: { draftId: written.draftId, waiting: "on the user's approval screen" } }
          : { ok: false, error: `draft_proposal: refused:\n${written.issues.join("\n")}` };
      },
    });
    register({
      name: BUDDY_INSTANCE_SETTINGS_TOOL,
      source: "agent",
      area: "chat",
      description:
        "Draft a change to this server's instance settings for your user, an admin, to approve. The host checks it against your user's role; a draft that passes waits on their approval screen, and nothing changes until they approve it.",
      argsSchema: draftInstanceSettingsArgs,
      handler: async ({ json }, exec) => draftInstanceSettings(writeDraft, await ctx.resolvePrincipal(exec.principal.userId), json),
    });
    register({
      name: "list_pane",
      source: "agent",
      area: "chat",
      description:
        "List the panes of Settings the user can open, or one pane's sections with what each is for and the settings in it, by the ids link_setting takes.",
      argsSchema: listPaneArgs,
      handler: async ({ group }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return listPane(await allowsFor(ctx, exec), group);
      },
    });
    register({
      name: BUDDY_LINK_SETTING_TOOL,
      source: "agent",
      area: "chat",
      description:
        "Point the user at a section or a setting in Settings. The chat shows the link as a card that opens it; the answer also carries what the app teaches about that place.",
      argsSchema: linkSettingArgs,
      handler: async (args, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return linkSetting(await allowsFor(ctx, exec), args);
      },
    });
  };
}

// The tool's role gate is the turn's offer; writeDraft parses the draft for the human's role again, so a call that
// reached this handler without the role is still refused by name.
async function draftInstanceSettings(writeDraft: WriteDraft, principal: AgentToolExecutionData<"chat">["principal"], json: string): Promise<ToolHandlerResult> {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (err) {
    if (err instanceof SyntaxError) {
      return { ok: false, error: `${BUDDY_INSTANCE_SETTINGS_TOOL}: the json is not valid JSON: ${err.message}` };
    }
    throw err;
  }
  const written = await writeDraft({ principal, kind: "instanceSettings", value });
  return written.kind === "stored"
    ? { ok: true, value: { draftId: written.draftId, waiting: "on the user's approval screen" } }
    : { ok: false, error: `${BUDDY_INSTANCE_SETTINGS_TOOL}: refused:\n${written.issues.join("\n")}` };
}
