// verbs: the chat area's expert tools (D364), registered at compose on the tool-use registry's agent partition, area
// `chat`. They answer from the live registries (the settings schema, the settings catalog's places and teaching copy,
// the rule proposal schema, the rule mint's own condition check) and never touch a workspace, so they run in a chat
// turn with no session.
//
// SECURITY: every answer is for the human the buddy acts for, read through that human's own doors, and the agent
// principal never gains a role of its own. A role-gated place in the catalog shows only when the kernel allows the
// human its action, asked on every call of the human's principal as read at that call, so a role change applies at
// the buddy's next step; a place hidden by role answers as a place that does not exist. A setting's stored value is
// shown only for a setting the buddy may propose, so the excluded classes the security note names stay out of the
// model's context. A draft goes through `writeDraft`, which re-reads the kind's grant and stores only what the kind's
// parse admits; the user applies it, never the buddy. An instance setting drafts only through its own tool, which a
// turn whose human is not an admin is never offered, and its draft parses for the human's role as read at that call.

import type { BuddyProposalKind, BuddySettingReference } from "@orb/contracts/buddy";
import {
  BUDDY_INSTANCE_SETTINGS_TOOL,
  BUDDY_LINK_SETTING_TOOL,
  BUDDY_OFFERED_TRIGGERS,
  buddyRuleProposalSchema,
  buddySettingsReference,
  buddySettingsSectionSchema,
} from "@orb/contracts/buddy";
import { CONFIG_CATALOG, catalogServedGaps } from "@orb/contracts/settings-catalog";
import type { AgentToolExecutionData, ToolHandlerResult } from "@orb/contracts/tool-use";
import { z } from "zod";
import type { BuddyContext, BuddyService, RegisterAgentTool } from "../contract/service.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import type { AllowsGlobal } from "../substrate/catalog.ts";
import { visiblePane, visiblePanes, visiblePlace, visiblePlaceOf } from "../substrate/catalog.ts";

// The kinds draft_proposal writes. Every other kind has its own drafting tool, so each kind has one way in.
const DRAFT_PROPOSAL_KINDS = ["rule", "settings"] as const satisfies readonly BuddyProposalKind[];

// A schema as JSON Schema for the model; a part JSON Schema cannot state reads as any value.
const jsonSchemaOf = (schema: z.ZodType): unknown => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });

const findSettingsArgs = z.strictObject({
  section: z.string().optional().describe("A settings section such as chat; leave it out to list every section."),
});
const explainSettingArgs = z.strictObject({
  section: z.string().describe("The setting's section, such as chat."),
  key: z.string().describe("The setting's key in that section, such as enterSends."),
});
const describeRuleArgs = z.strictObject({
  field: z.string().optional().describe("One field of a rule proposal, such as trigger; leave it out for the whole shape."),
});
const checkConditionArgs = z.strictObject({
  condition: z.string().min(1).describe("The rule's CEL condition."),
  global: z.boolean().describe("True for a rule with no chat, which may not read a room's state."),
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

async function explainSetting(ctx: BuddyContext, exec: AgentToolExecutionData<"chat">, args: z.infer<typeof explainSettingArgs>): Promise<ToolHandlerResult> {
  const entry = buddySettingsReference().find((candidate) => candidate.section === args.section && candidate.key === args.key);
  if (entry === undefined) {
    return { ok: false, error: `explain_setting: there is no setting ${args.section}.${args.key}; find_settings lists them` };
  }
  const allows = await allowsFor(ctx, exec);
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

function describeRule(args: z.infer<typeof describeRuleArgs>): ToolHandlerResult {
  if (args.field === undefined) {
    return { ok: true, value: { schema: jsonSchemaOf(buddyRuleProposalSchema), offeredTriggers: BUDDY_OFFERED_TRIGGERS } };
  }
  const field: unknown = Object.entries(buddyRuleProposalSchema.shape).find(([name]) => name === args.field)?.[1];
  return field instanceof z.ZodType
    ? { ok: true, value: { field: args.field, schema: jsonSchemaOf(field) } }
    : { ok: false, error: `describe_rule: a rule proposal has no field ${args.field}` };
}

/** The draft write, injected by the service so this verb never imports another verb. */
type WriteDraft = BuddyService["writeDraft"];

export function createRegisterChatTools(ctx: BuddyContext, writeDraft: WriteDraft): (register: RegisterAgentTool<"chat">) => void {
  // The settings tools explain a setting from its catalog leaf alone, so a proposable setting with no single leaf
  // fails registration instead of leaving the buddy nothing true to say.
  const gaps = catalogServedGaps(
    CONFIG_CATALOG,
    buddySettingsReference().filter((entry) => entry.proposable),
  );
  if (gaps.length > 0) {
    throw new Error(`the buddy's settings tools have no teaching for: ${gaps.join("; ")}`);
  }
  return (register) => {
    register({
      name: "find_settings",
      source: "agent",
      area: "chat",
      description: "List the user's settings by section and key, which of them you may propose a change to, and the place in Settings that holds each one.",
      argsSchema: findSettingsArgs,
      handler: async ({ section }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        const allows = await allowsFor(ctx, exec);
        return {
          ok: true,
          value: buddySettingsReference()
            .filter((entry) => section === undefined || entry.section === section)
            .map((entry) => listed(allows, entry)),
        };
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
      description: "Describe the shape of an automation rule proposal, or one of its fields, and the triggers a rule may watch.",
      argsSchema: describeRuleArgs,
      handler: async (args, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return describeRule(args);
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
        "Draft a rule or a settings change for the user to approve. The host checks it; a draft that passes waits on the user's approval screen, and nothing changes until they approve it.",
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
