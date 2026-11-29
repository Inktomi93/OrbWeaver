// verbs: the chat area's expert tools (D364), registered at compose on the tool-use registry's agent partition, area
// `chat`. They answer from the live registries (the settings schema, the rule proposal schema, the rule mint's own
// condition check) and never touch a workspace, so they run in a chat turn with no session.
//
// SECURITY: every answer is for the human the buddy acts for, read through that human's own doors, and the agent
// principal never gains a role of its own. A setting's stored value is shown only for a setting the buddy may propose,
// so the excluded classes the security note names stay out of the model's context. A draft goes through `writeDraft`,
// which re-reads the kind's grant and stores only what the kind's parse admits; the user applies it, never the buddy.

import type { BuddyProposalKind, BuddySettingReference } from "@orb/contracts/buddy";
import { BUDDY_OFFERED_TRIGGERS, buddyRuleProposalSchema, buddySettingsReference, buddySettingsSectionSchema } from "@orb/contracts/buddy";
import type { AgentToolExecutionData, ToolHandlerResult } from "@orb/contracts/tool-use";
import { z } from "zod";
import { BUDDY_INSTANCE_SETTINGS_TOOL } from "../contract/loop.ts";
import type { BuddyContext, BuddyService, RegisterAgentTool } from "../contract/service.ts";
import { requireCallerAgent } from "../substrate/agent.ts";

// The kinds draft_proposal writes. Every other kind has its own drafting tool, so each kind has one way in.
const DRAFT_PROPOSAL_KINDS = ["rule", "settings"] as const satisfies readonly BuddyProposalKind[];

/** The expert tools' names, in the order a chat turn offers them. */
export const BUDDY_CHAT_TOOL_NAMES = ["find_settings", "explain_setting", "describe_rule", "check_condition", "draft_proposal"] as const;

// The one source the settings tools read. The settings catalog replaces this line when it lands.
const settingsReference = buddySettingsReference;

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
const draftProposalArgs = z.strictObject({
  kind: z.enum(DRAFT_PROPOSAL_KINDS).describe("What the draft proposes."),
  json: z.string().describe("The draft as JSON text, in the shape a proposal file of this kind holds."),
});
const draftInstanceSettingsArgs = z.strictObject({
  json: z.string().describe('The draft as JSON text: {"changes":[{"key":"logLevel","value":"debug"}]}. A value of null clears the override.'),
});

const listed = (entry: BuddySettingReference): { readonly section: string; readonly key: string; readonly proposable: boolean } => ({
  section: entry.section,
  key: entry.key,
  proposable: entry.proposable,
});

async function explainSetting(ctx: BuddyContext, exec: AgentToolExecutionData<"chat">, args: z.infer<typeof explainSettingArgs>): Promise<ToolHandlerResult> {
  const entry = settingsReference().find((candidate) => candidate.section === args.section && candidate.key === args.key);
  if (entry === undefined) {
    return { ok: false, error: `explain_setting: there is no setting ${args.section}.${args.key}; find_settings lists them` };
  }
  const section = buddySettingsSectionSchema.safeParse(entry.section);
  const value = entry.proposable && section.success ? await ctx.expertOps.readSetting(exec.principal, section.data, entry.key) : undefined;
  return { ok: true, value: { ...listed(entry), schema: jsonSchemaOf(entry.schema), ...(value === undefined ? {} : { value }) } };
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
  return (register) => {
    register({
      name: "find_settings",
      source: "agent",
      area: "chat",
      description: "List the user's settings by section and key, and which of them you may propose a change to.",
      argsSchema: findSettingsArgs,
      handler: async ({ section }, exec) => {
        await requireCallerAgent(ctx, exec.principal.userId);
        return {
          ok: true,
          value: settingsReference()
            .filter((entry) => section === undefined || entry.section === section)
            .map(listed),
        };
      },
    });
    register({
      name: "explain_setting",
      source: "agent",
      area: "chat",
      description: "Explain one setting: its schema, whether you may propose it, and, when you may, the value the user holds now.",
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
      handler: ({ json }, exec) => draftInstanceSettings(writeDraft, exec.principal, json),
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
