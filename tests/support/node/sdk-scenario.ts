// The one scenario vocabulary of the scripted agent-sdk child (`sdk-scripted-child.ts`) and the rooms that spawn it.
// The child imports only this file's constants and schemas, so a spawn does not load the server graph.
import { z } from "zod";

/** The model the scripted child names in its init frame and the room's connection carries. */
export const SDK_ROOM_MODEL = "claude-opus-5-5";
export const SDK_ROOM_REPLY = "Hi there";
export const SDK_ROOM_MARKER = "MANAGED MARKER";
/** The stored credential secret the room's connection carries, so a case can plant it in what the SDK returns. */
export const SDK_ROOM_CREDENTIAL = "controlled-sdk-room-native-token";

export const SDK_STATS_THINKING = "The subscription keeper weighs this reply.";
export const SDK_STATS_REPLY = "The native subscription reply retains its receipt.";
export const SDK_STATS_CACHE_1H = 4096;

export const SDK_SCENARIO_ARG = "--orb-sdk-scenario=";
export const SDK_CHILD_RECEIPT = "orb-sdk-child:";

const behaviorSchema = z.enum(["reply", "fail", "hold"]);
/** The SDK result's per-model billed usage, verbatim protocol records. */
export const modelUsageSchema = z.record(z.string(), z.json());

/** A summarize turn and the foreground turn each reply, fail or hold; `hold` waits for SIGUSR2 before it answers. */
export const sdkPolicySchema = z.object({
  marker: behaviorSchema,
  foreground: behaviorSchema,
  inputTokens: z.number(),
  inspectHistory: z.literal(true).optional(),
  // Raw SDK protocol frames the foreground turn writes before its reply; `slot` names the parent frame identity each takes.
  frames: z.array(z.object({ slot: z.string(), frame: z.record(z.string(), z.unknown()) })).optional(),
  // The foreground result's billed models and permission denials, verbatim SDK protocol records.
  modelUsage: modelUsageSchema.optional(),
  permissionDenials: z.array(z.json()).optional(),
  // The executable keeps its session's saved usage as the runtime does, so a resumed turn's `modelUsage` is cumulative.
  carryUsage: z.literal(true).optional(),
});
export type SdkPolicy = z.infer<typeof sdkPolicySchema>;

/** One scripted reply with the raw accounting the SDK reports for it. */
export const sdkScriptedReplySchema = z.object({
  text: z.string(),
  failed: z.boolean(),
  cost: z.number(),
  thinking: z.string().optional(),
  deltaThinking: z.string().optional(),
  /** The runtime's own guess at the turn's thinking, written as its `thinking_tokens` frame. */
  thinkingTokens: z.int().nonnegative().optional(),
});
export type SdkScriptedReply = z.infer<typeof sdkScriptedReplySchema>;

/** Closed physical replies written back whole once a turn may answer. */
const sdkFramesSchema = z.object({
  frames: z.array(z.record(z.string(), z.unknown())).optional(),
  models: z.array(z.record(z.string(), z.unknown())).optional(),
  catalogError: z.string().optional(),
  /** Never answer the model catalog, so a listing stays in flight until something outside the child ends it. */
  catalogHold: z.literal(true).optional(),
  /** Never answer an `interrupt`, so a teardown stays in flight until something outside the child ends it. */
  interruptHold: z.literal(true).optional(),
  hang: z.boolean().optional(),
  delayMs: z.number().optional(),
  /** Ask every in-process MCP server the turn mounted what it offers (each tool's name, description and input schema), and state the answer as the assistant's text. */
  probeMcp: z.boolean().optional(),
  /** With `probeMcp`, call these tools as the runtime does, and state each result as the assistant's text instead of the listing. */
  mcpCalls: z.array(z.object({ server: z.string(), tool: z.string(), arguments: z.record(z.string(), z.json()) })).optional(),
  /** Fire these hooks as the runtime does around a tool call, and state each registered callback's answer as the assistant's text. */
  hookCalls: z.array(z.object({ event: z.string(), input: z.record(z.string(), z.json()) })).optional(),
  /** Frame types written without `session_id`, as the runtime can omit it. */
  omitSessionIdOn: z.array(z.string()).optional(),
  /** With `reportImport`, the directory the query materialized for this spawn; the child reports the transcript it was seeded with. */
  runtime: z.string().optional(),
  reportImport: z.literal(true).optional(),
  /** Report each user message the query sends on stdin, so a case reads the prompt the runtime received. */
  reportPrompt: z.literal(true).optional(),
});
export type SdkFrames = z.infer<typeof sdkFramesSchema>;

export const sdkScenarioSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("policy"), policy: sdkPolicySchema, runtime: z.string().optional() }),
  // The path of a file the child re-reads on every turn, so a case changes the reply between turns of one child.
  z.object({ kind: z.literal("script"), scriptPath: z.string(), runtime: z.string().optional() }),
  sdkFramesSchema.extend({ kind: z.literal("frames") }),
  // One thinking delta, then a hold until SIGUSR2, then the reply with one hour of cache creation billed.
  z.object({ kind: z.literal("stats") }),
]);
export type SdkScenario = z.infer<typeof sdkScenarioSchema>;

// What each child reports on stderr, one record per line. The `kind` names the record on the wire; a room's receipts
// carry the fields alone.
export const turnReceiptSchema = z.object({
  marker: z.boolean(),
  prompt: z.string(),
  held: z.boolean(),
  argv: z.array(z.string()),
  importedSeed: z.object({ sessionId: z.uuid(), rowCount: z.number(), firstText: z.string(), lastText: z.string() }).optional(),
  // The models the session's saved `cost-state` already held when this turn started.
  savedModels: z.array(z.string()).optional(),
});
export const replyReceiptSchema = z.object({ text: z.string(), failed: z.boolean(), cost: z.number() });
export const importReceiptSchema = z.object({ sessionId: z.uuid(), resume: z.uuid(), frames: z.array(z.json()) });
/** One user message the query wrote to the runtime's stdin: the `MessageParam` it asks with. */
export const promptReceiptSchema = z.object({ message: z.json() });
export type TurnReceipt = z.infer<typeof turnReceiptSchema>;
export type ReplyReceipt = z.infer<typeof replyReceiptSchema>;
export type ImportReceipt = z.infer<typeof importReceiptSchema>;
export type PromptReceipt = z.infer<typeof promptReceiptSchema>;

const sdkReceiptSchema = z.discriminatedUnion("kind", [
  turnReceiptSchema.extend({ kind: z.literal("turn") }),
  replyReceiptSchema.extend({ kind: z.literal("reply") }),
  importReceiptSchema.extend({ kind: z.literal("import") }),
  promptReceiptSchema.extend({ kind: z.literal("prompt") }),
]);
export type SdkReceipt = z.infer<typeof sdkReceiptSchema>;

/** Read each complete receipt line a child wrote to stderr, whole or split across chunks. */
export function receiptReader(onReceipt: (receipt: SdkReceipt) => void): (bytes: Buffer) => void {
  let pending = "";
  return (bytes) => {
    const lines = `${pending}${bytes.toString("utf8")}`.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith(SDK_CHILD_RECEIPT)) {
        onReceipt(sdkReceiptSchema.parse(JSON.parse(line.slice(SDK_CHILD_RECEIPT.length))));
      }
    }
  };
}
