import type {
  AssembleCharacter,
  AssembledPrompt,
  AssembleMacroDiagnostic,
  AssembleTrace,
  AssemblyBudgetPart,
  AssemblyBudgetPreview,
  AssemblyBudgetSlice,
  AssemblySectionCost,
  AssemblySectionRow,
  ChatInjection,
  MacroSlice,
  MacroSliceEntry,
  MemoryRecallCandidate,
  MemoryRecallSlice,
  ShapeTrace,
  ShapeTraceRow,
  VariantWireView,
} from "@orb/contracts/chat";
import {
  ASSEMBLY_SOURCES,
  CHAT_INJECTION_ORIGINS,
  CHAT_INJECTION_POSITIONS,
  contextLimitSchema,
  MEMORY_RECALL_VERDICTS,
  macroFreezeSchema,
  messageKindSchema,
  messageRoleSchema,
  SHAPE_BREAKPOINT_DECISIONS,
  SHAPE_ROW_SOURCES,
  sentPromptSchema,
  tokenLogprobSchema,
  userMacroDrawsSchema,
} from "@orb/contracts/chat";
import { SYSTEM_ROW_FOLDS } from "@orb/contracts/inference";
import { promptSectionIdSchema, userIntentViewSchema } from "@orb/contracts/preset";
import { memoryRetrievalModeSchema } from "@orb/contracts/search";
import { wordCutSchema } from "@orb/contracts/word-lists";
import { CEL_EVAL_ERROR_CODES } from "@orb/kit/cel";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { MacroSourceRef, MacroSpan } from "@orb/kit/macro";
import { MACRO_CARD_FIELDS, MACRO_DIAGNOSTIC_CODES, MACRO_DIAGNOSTIC_SEVERITIES } from "@orb/kit/macro";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { AUTHORS_NOTE_EDGES, ENTRY_POSITIONS } from "@orb/kit/world-info";
import { z } from "zod";
import { databankPassageSchema } from "./index.ts";

/** How many REJECTED candidates a {@link MemoryRecallSlice} carries beside the admitted set. A bound, not a
 *  policy: the admitted blocks are always all present, and the counts stay exact. */
export const MEMORY_RECALL_REJECTS_SHOWN = 12;

/** The most {@link AssembleMacroDiagnostic} entries one assembly keeps. Card prose is untrusted and a render
 *  yields one diagnostic per bad call, so the trace stops at a bound; the first entries are the ones a host reads. */
export const MACRO_DIAGNOSTICS_SHOWN = 100;

// WHY a system-role row reached the wire as user text instead of a real `system` row — the fold axis of
//  {@link ShapeTraceRow}:
//   • `level`     — the turn's message-handling level folds every system row (`semi-strict`, `strict`);
//   • `slot`      — the level keeps a system run only in its legal slot, and this run sat outside it (the row
//                   before is not a user row, or the row after is not an assistant row);
//   • `tail`      — the run ended the history, and the model takes no system row there
//                   (`turns.midConversationSystem`);
//   • `mid-array` — the run sat inside the history, and the model takes no system row there
//                   (`turns.historySystemRows`).
const SHAPE_FOLD_REASONS = SYSTEM_ROW_FOLDS;

const sentPromptViewSchema = sentPromptSchema.strict().extend({ afterHistory: z.array(sentPromptSchema.shape.afterHistory.element.strict()) });

export const chatInjectionSchema = z.strictObject({
  position: z.enum(CHAT_INJECTION_POSITIONS),
  depth: z.number(),
  role: messageRoleSchema,
  content: z.string(),
  order: z.number().exactOptional(),
  origin: z.enum(CHAT_INJECTION_ORIGINS).exactOptional(),
  originLabel: z.string().exactOptional(),
  seatedAt: z.enum(AUTHORS_NOTE_EDGES).exactOptional(),
}) satisfies z.ZodType<ChatInjection>;

const memoryRecallCandidateSchema = z.strictObject({
  tier: z.number(),
  blockIdx: z.number(),
  scopedCharacterId: typeIdSchema(ID_PREFIX.character),
  verdict: z.enum(MEMORY_RECALL_VERDICTS),
  relevance: z.number().exactOptional(),
  rank: z.number().exactOptional(),
}) satisfies z.ZodType<MemoryRecallCandidate>;

const memoryRecallSliceSchema = z.strictObject({
  mode: memoryRetrievalModeSchema,
  queryText: z.string().nullable(),
  queryEmbedded: z.boolean(),
  poolSize: z.number(),
  candidateCount: z.number(),
  surfaced: z.number(),
  note: z.string().nullable(),
  candidates: z.array(memoryRecallCandidateSchema).readonly(),
}) satisfies z.ZodType<MemoryRecallSlice>;

const macroSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("preset"), id: typeIdSchema(ID_PREFIX.preset).nullable() }),
  z.strictObject({ kind: z.literal("game"), id: typeIdSchema(ID_PREFIX.chat) }),
  z.strictObject({ kind: z.literal("plugin"), id: typeIdSchema(ID_PREFIX.plugin) }),
]) satisfies z.ZodType<MacroSourceRef>;

const macroSliceEntrySchema = z.strictObject({
  name: z.string(),
  source: macroSourceSchema,
  deferred: z.literal(true).exactOptional(),
  aliasOf: z.string().exactOptional(),
}) satisfies z.ZodType<MacroSliceEntry>;

const macroSliceSchema = z.strictObject({
  registered: z.array(macroSliceEntrySchema).readonly(),
  rejected: z.array(macroSliceEntrySchema.extend({ reason: z.string() })).readonly(),
}) satisfies z.ZodType<MacroSlice>;

const macroSpanSchema = z.strictObject({
  offset: z.number(),
  line: z.number(),
  col: z.number(),
  length: z.number(),
}) satisfies z.ZodType<MacroSpan>;

const assembleMacroDiagnosticSchema = z.strictObject({
  source: z.string(),
  severity: z.enum(MACRO_DIAGNOSTIC_SEVERITIES),
  code: z.enum(MACRO_DIAGNOSTIC_CODES),
  refusal: z.enum(CEL_EVAL_ERROR_CODES).exactOptional(),
  // A macro names a card field by the card's own key; the `satisfies` fails `tsc` when a kit key is not one of them.
  field: z.enum(MACRO_CARD_FIELDS satisfies readonly (keyof AssembleCharacter)[]).exactOptional(),
  message: z.string(),
  span: macroSpanSchema,
}) satisfies z.ZodType<AssembleMacroDiagnostic>;

/** The macro slice inside a stored prompt snapshot: the one part of a stored trace the host reads back
 *  ({@link VariantWireView.macros}). A snapshot with no slice, or a malformed one, fails the parse and reads as none. */
export const storedMacroSliceSchema = z.looseObject({ trace: z.looseObject({ macros: macroSliceSchema }) });

export const assembleTraceSchema = z.strictObject({
  staticSections: z.array(z.string()),
  dynamicSections: z.array(z.string()),
  worldInfoIncluded: z.number(),
  worldInfoDropped: z.array(z.strictObject({ id: z.string(), reason: z.literal("budget") })),
  worldInfoActivated: z.array(z.strictObject({ id: typeIdSchema(ID_PREFIX.worldEntry), title: z.string(), keys: z.array(z.string()) })),
  worldInfoDynamicEntries: z
    .array(z.strictObject({ id: typeIdSchema(ID_PREFIX.worldEntry), title: z.string(), position: z.enum(ENTRY_POSITIONS) }))
    .exactOptional(),
  matchedKeys: z.array(z.strictObject({ key: z.string(), matchedLatestUserMessage: z.boolean() })),
  compactSummaryIncluded: z.boolean(),
  memoryIncluded: z.boolean(),
  memoryRecall: memoryRecallSliceSchema.nullable(),
  macros: macroSliceSchema.exactOptional(),
  macroDiagnostics: z.array(assembleMacroDiagnosticSchema).readonly().exactOptional(),
  databankIncluded: z.boolean(),
  databankPassages: z.array(databankPassageSchema).readonly().exactOptional(),
  guidedInstructionIncluded: z.boolean(),
  staticCacheBusters: z.array(z.string()),
  chatInjectionsIncluded: z.number(),
  afterHistorySections: z.array(z.string()),
  overrideSources: z
    .strictObject({
      mainPrompt: z.string().exactOptional(),
      postHistory: z.string().exactOptional(),
      scenario: z.string().exactOptional(),
      authorsNote: z.string().exactOptional(),
    })
    .exactOptional(),
  mergedFallbackTruncated: z
    .strictObject({ mainPrompt: z.array(z.string()).exactOptional(), postHistory: z.array(z.string()).exactOptional() })
    .exactOptional(),
}) satisfies z.ZodType<AssembleTrace>;

const assemblyBudgetPartSchema = z.strictObject({ label: z.string(), tokens: z.number(), text: z.string() }) satisfies z.ZodType<AssemblyBudgetPart>;

const assemblyBudgetSliceSchema = z.strictObject({
  source: z.enum(ASSEMBLY_SOURCES),
  detail: z.string(),
  tokens: z.number(),
  parts: z.array(assemblyBudgetPartSchema).readonly(),
  text: z.string(),
}) satisfies z.ZodType<AssemblyBudgetSlice>;

const assemblySectionRowSchema = z.strictObject({ label: z.string(), tokens: z.number() }) satisfies z.ZodType<AssemblySectionRow>;

const assemblySectionCostSchema = z.strictObject({
  sectionId: promptSectionIdSchema,
  tokens: z.number(),
  rows: z.array(assemblySectionRowSchema).readonly(),
}) satisfies z.ZodType<AssemblySectionCost>;

export const assemblyBudgetPreviewSchema = z.strictObject({
  ceilingTokens: z.number(),
  reserveOutputTokens: z.number(),
  limit: contextLimitSchema.nullable(),
  ceilingEstimated: z.boolean(),
  countMechanism: z.enum(TOKEN_COUNT_MECHANISMS),
  totalTokens: z.number(),
  sources: z.array(assemblyBudgetSliceSchema).readonly(),
  sections: z.array(assemblySectionCostSchema).readonly(),
}) satisfies z.ZodType<AssemblyBudgetPreview>;

const shapeTraceRowSchema = z.strictObject({
  role: messageRoleSchema,
  name: z.string().exactOptional(),
  source: z.enum(SHAPE_ROW_SOURCES),
  kind: messageKindSchema.exactOptional(),
  chars: z.number(),
  folded: z.enum(SHAPE_FOLD_REASONS).exactOptional(),
}) satisfies z.ZodType<ShapeTraceRow>;

export const shapeTraceSchema = z.strictObject({
  multiCharacter: z.boolean(),
  stageCounts: z.strictObject({ withTail: z.number(), injected: z.number(), squashed: z.number(), named: z.number() }),
  squashMerges: z.number(),
  cacheBreakpointFromEnd: z.number().exactOptional(),
  breakpointDecision: z.enum(SHAPE_BREAKPOINT_DECISIONS),
  rows: z.array(shapeTraceRowSchema).readonly(),
}) satisfies z.ZodType<ShapeTrace>;

export const assembledPromptSchema = z.strictObject({
  static: z.string(),
  dynamic: z.string(),
  afterHistory: z.array(chatInjectionSchema),
  sendHistory: z.boolean(),
  trace: assembleTraceSchema,
}) satisfies z.ZodType<AssembledPrompt>;

export const variantWireViewSchema = z.strictObject({
  prompt: sentPromptViewSchema.nullable(),
  params: userIntentViewSchema.nullable(),
  macroDraws: userMacroDrawsSchema.nullable(),
  rawContent: z.string().nullable(),
  macroFreezes: z.array(macroFreezeSchema.strict()).nullable(),
  logprobs: z.array(tokenLogprobSchema).readonly().nullable(),
  wordCuts: z.array(wordCutSchema).readonly().nullable(),
  macros: macroSliceSchema.nullable().exactOptional(),
}) satisfies z.ZodType<VariantWireView>;
