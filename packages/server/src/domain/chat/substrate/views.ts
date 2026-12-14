import { proseSlotIdSchema } from "@orb/contracts";
import type {
  ActionTemplatePreview,
  ActionTemplatesPreview,
  AssemblyPreview,
  ChatInjectionView,
  ChatLineageView,
  ChatVariables,
  ForkResult,
  MessageVariantSummary,
  StartChatResult,
  TurnOutcome,
  UserMacroPickDef,
  UserMacroPicksView,
  VariablePicksView,
} from "@orb/contracts/chat";
import { chatDetailSchema, chatSummarySchema, messageViewSchema, TURN_ABORT_REASONS } from "@orb/contracts/chat";
import type { TemplateDefId } from "@orb/contracts/preset";
import { choiceBlockSchema, guidedActionKindSchema, promptConfigSchema, userMacroSchema, userMacroValuesSchema } from "@orb/contracts/preset";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { UserMacroInputDef } from "@orb/kit/macro";
import { MACRO_SOURCE_KINDS } from "@orb/kit/macro";
import { z } from "zod";
import { assembledPromptSchema, assembleTraceSchema, assemblyBudgetPreviewSchema, chatInjectionSchema } from "./assemble.ts";

export const chatLineageViewSchema = z.strictObject({
  chain: z.array(chatSummarySchema).readonly(),
}) satisfies z.ZodType<ChatLineageView>;
export const messageVariantSummarySchema = z.strictObject({
  variantId: typeIdSchema(ID_PREFIX.messageVariant),
  idx: z.number(),
}) satisfies z.ZodType<MessageVariantSummary>;
export const assemblyPreviewSchema: z.ZodType<AssemblyPreview> = z.strictObject({
  prompt: assembledPromptSchema,
  trace: assembleTraceSchema,
  budget: assemblyBudgetPreviewSchema,
});
const templateDefIdSchema = z.union([
  guidedActionKindSchema,
  promptConfigSchema.shape.formatStrings.unwrap().keyof(),
  proseSlotIdSchema,
]) satisfies z.ZodType<TemplateDefId>;
const actionTemplatePreviewSchema = z.strictObject({ id: templateDefIdSchema, resolved: z.string() }) satisfies z.ZodType<ActionTemplatePreview>;
export const actionTemplatesPreviewSchema: z.ZodType<ActionTemplatesPreview> = z.strictObject({
  identity: z.strictObject({ user: z.string() }),
  templates: z.array(actionTemplatePreviewSchema).readonly(),
});
export const chatInjectionViewSchema = chatInjectionSchema.extend({ id: typeIdSchema(ID_PREFIX.chatInjection) }) satisfies z.ZodType<ChatInjectionView>;
export const chatVariablesSchema = z.record(z.string(), z.string()) satisfies z.ZodType<ChatVariables>;
const macroInputSchema = userMacroSchema.shape.inputs.unwrap().element;
const macroInputViewSchema = macroInputSchema
  .strict()
  .extend({ options: z.array(macroInputSchema.shape.options.unwrap().element.strict()).readonly() }) satisfies z.ZodType<UserMacroInputDef>;
const userMacroPickDefSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  inputs: z.array(macroInputViewSchema).readonly(),
  source: z.enum(MACRO_SOURCE_KINDS),
}) satisfies z.ZodType<UserMacroPickDef>;
export const userMacroPicksViewSchema = z.strictObject({
  macros: z.array(userMacroPickDefSchema).readonly(),
  values: userMacroValuesSchema,
}) satisfies z.ZodType<UserMacroPicksView>;
export const variablePicksViewSchema = z.strictObject({
  variables: z.array(choiceBlockSchema.strict().extend({ options: z.array(choiceBlockSchema.shape.options.element.strict()) })).readonly(),
  values: chatVariablesSchema,
}) satisfies z.ZodType<VariablePicksView>;
export const turnOutcomeSchema = z.strictObject({
  messages: z.array(messageViewSchema).readonly(),
  aborted: z.boolean(),
  abortReason: z.enum(TURN_ABORT_REASONS).optional(),
}) satisfies z.ZodType<TurnOutcome>;
export const startChatResultSchema = z.strictObject({ chat: chatDetailSchema, opening: turnOutcomeSchema.nullable() }) satisfies z.ZodType<StartChatResult>;
export const forkResultSchema = z.strictObject({ chat: chatDetailSchema }) satisfies z.ZodType<ForkResult>;
