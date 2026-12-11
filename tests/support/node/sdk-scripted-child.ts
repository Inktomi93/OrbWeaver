// Physical executable bytes only; native Query owns sessions, controls, classification and cancellation.
// One scripted child serves every agent-sdk test: the `--orb-sdk-scenario=` argument picks what it answers.
//   policy: the engine rooms. A summarize turn and the foreground turn each reply, fail or hold, with optional raw protocol
//           frames and result accounting; `carryUsage` keeps the session's saved usage as the runtime does.
//   script: the accounting rooms. Every turn re-reads one reply file, mirrors the turn into the resumed transcript and
//           reports raw usage, cost and thinking.
//   frames: the inference-level scenarios. A closed frame list answered whole, a model catalog, a catalog refusal, a hang
//           and an in-process MCP probe.
//   stats:  the one-turn subscription reply of the live-stats suite: a thinking delta, a hold until SIGUSR2, then the reply
//           with one hour of cache creation billed.
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { brandedId } from "@orb/kit/ids";
import { z } from "zod";
import type { SdkScriptInput } from "./contract/sdk-process.ts";
import type { SdkOutputFrame, SdkUserInput } from "./sdk-process-control.ts";
import { parseSdkStdinMessage, readSdkProcessInput, readSdkResumeTranscript, sdkUserPromptText, writeSdkControlReply } from "./sdk-process-control.ts";
import type { SdkFrames, SdkPolicy, SdkReceipt, SdkScriptedReply } from "./sdk-scenario.ts";
import {
  modelUsageSchema,
  SDK_CHILD_RECEIPT,
  SDK_ROOM_MARKER,
  SDK_ROOM_MODEL,
  SDK_ROOM_REPLY,
  SDK_SCENARIO_ARG,
  SDK_STATS_CACHE_1H,
  SDK_STATS_REPLY,
  SDK_STATS_THINKING,
  sdkScenarioSchema,
  sdkScriptedReplySchema,
} from "./sdk-scenario.ts";

// Usage records only ever serialize, so their counters stay as the protocol wrote them.
type ModelUsage = Readonly<Record<string, unknown>>;
type PolicyFrames = NonNullable<SdkPolicy["frames"]>;

interface Writer {
  readonly writeAs: (slot: string, value: SdkOutputFrame) => SdkOutputFrame;
  readonly write: (value: SdkOutputFrame) => SdkOutputFrame;
}

// The parent's identity record, and the resume directory its native Query materialized for this spawn.
interface ChildInput extends SdkScriptInput {
  readonly runtime: string | undefined;
}

// Where the runtime mirrors a turn: the resumed transcript's file, and the identities its entries take.
interface Transcript {
  readonly file: string;
  readonly input: SdkScriptInput;
}

interface ImportedHistory {
  readonly sessionId: string;
  readonly rowCount: number;
  readonly firstText: string;
  readonly lastText: string;
}

interface TurnProtocol {
  readonly frames: PolicyFrames;
  readonly modelUsage: ModelUsage;
  readonly permissionDenials: NonNullable<SdkPolicy["permissionDenials"]>;
  readonly savedModels: readonly string[] | undefined;
  readonly mirror: ((message: SdkUserInput, assistant: SdkOutputFrame | undefined) => void) | undefined;
}

const SUMMARIZE_LEAD = "Conversation to summarize:";
const MARKER_INPUT_TOKENS = 1;
const SCRIPTED_USAGE = {
  ["input_tokens"]: 10,
  ["output_tokens"]: 20,
  ["cache_creation_input_tokens"]: 3,
  ["cache_read_input_tokens"]: 2,
  ["output_tokens_details"]: { ["thinking_tokens"]: 4 },
};
// Every counter continues from the saved totals; the per-call ceilings are this turn's own.
const CONTINUED_COUNTERS = ["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "costUSD", "webSearchRequests"] as const;

// Every frame the child writes names its protocol type.
const protocolFrameSchema = z.looseObject({ type: z.string() });
const usageRecordSchema = z.record(z.string(), z.unknown()).catch({});
const transcriptRowSchema = z.object({
  type: z.enum(["user", "assistant"]),
  message: z.object({ content: z.union([z.string(), z.array(z.looseObject({ type: z.string(), text: z.string().optional() }))]) }),
});
// A scripted model call's own billed counts; a frame that is not a model call bills nothing.
const callUsageSchema = z
  .object({
    message: z.object({
      usage: z.object({
        ["input_tokens"]: z.number(),
        ["output_tokens"]: z.number(),
        ["cache_read_input_tokens"]: z.number().optional(),
        ["cache_creation_input_tokens"]: z.number().optional(),
      }),
    }),
  })
  .transform(({ message: { usage } }) => usage);
type CallUsage = Readonly<Record<"input_tokens" | "output_tokens" | "cache_read_input_tokens" | "cache_creation_input_tokens", number>>;
const NO_CALL_USAGE: CallUsage = { ["input_tokens"]: 0, ["output_tokens"]: 0, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 };

// The result's turn usage sums every model call the turn made, as the runtime's main loop does: the reply's call and
// each scripted call before it.
function turnUsageOf(frames: readonly { readonly frame: Record<string, unknown> }[], reply: CallUsage): CallUsage {
  return frames.reduce<CallUsage>((sum, { frame }) => {
    const call = frame["type"] === "assistant" ? callUsageSchema.safeParse(frame) : undefined;
    if (call?.success !== true) {
      return sum;
    }
    return {
      ["input_tokens"]: sum["input_tokens"] + call.data["input_tokens"],
      ["output_tokens"]: sum["output_tokens"] + call.data["output_tokens"],
      ["cache_read_input_tokens"]: sum["cache_read_input_tokens"] + (call.data["cache_read_input_tokens"] ?? 0),
      ["cache_creation_input_tokens"]: sum["cache_creation_input_tokens"] + (call.data["cache_creation_input_tokens"] ?? 0),
    };
  }, reply);
}

const costStateSchema = z.object({ type: z.literal("cost-state"), sessionId: brandedId("AgentSdkSessionId"), modelUsage: modelUsageSchema });

function receipt(value: SdkReceipt): void {
  process.stderr.write(`${SDK_CHILD_RECEIPT}${JSON.stringify(value)}\n`);
}

function writeLine(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function frameWriter({ sdkSessionId, frameId }: SdkScriptInput): Writer {
  const writeAs = (slot: string, value: SdkOutputFrame): SdkOutputFrame => {
    const frame = { ...value, uuid: frameId(slot), ["session_id"]: sdkSessionId };
    writeLine(frame);
    return frame;
  };
  return { writeAs, write: (value) => writeAs(value.type === "system" ? "init" : value.type, value) };
}

// The resume directory the native Query materialized for this spawn. The room reads it off the spawn's environment and
// hands it over in the scenario, so the child loads no contract module for it.
function materializedRuntime({ runtime }: ChildInput): string {
  if (runtime === undefined) {
    throw new Error("the actual native SDK spawn has no materialized configuration directory");
  }
  return runtime;
}

function rowText(content: z.infer<typeof transcriptRowSchema>["message"]["content"]): string {
  return typeof content === "string"
    ? content
    : content
        .filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join("");
}

function counter(usage: ModelUsage, key: string): number {
  const value = usage[key];
  return typeof value === "number" ? value : 0;
}

function continuedUsage(saved: ModelUsage, own: ModelUsage): ModelUsage {
  return Object.fromEntries(
    [...new Set([...Object.keys(saved), ...Object.keys(own)])].map((model) => {
      const before = usageRecordSchema.parse(saved[model]);
      const turn = usageRecordSchema.parse(own[model]);
      const counters = Object.fromEntries(CONTINUED_COUNTERS.map((key) => [key, counter(before, key) + counter(turn, key)]));
      return [model, { ...before, ...turn, ...counters }];
    }),
  );
}

// The transcript entries the runtime mirrors after a turn: the user line, the assistant line and the session's saved usage.
function mirrorTurn({ file, input }: Transcript, message: SdkUserInput, assistant: SdkOutputFrame | undefined, modelUsage: ModelUsage): void {
  const entries = [
    { ...message, uuid: input.frameId("user"), ["sessionId"]: input.sdkSessionId },
    ...(assistant === undefined ? [] : [assistant]),
    { type: "cost-state", ["sessionId"]: input.sdkSessionId, modelUsage },
  ];
  writeLine({ type: "transcript_mirror", filePath: file, entries });
}

async function importedHistory(input: ChildInput): Promise<ImportedHistory> {
  const imported = await readSdkResumeTranscript(materializedRuntime(input), input.sdkSessionId);
  const rows = imported.frames.flatMap((entry) =>
    ["user", "assistant"].includes(protocolFrameSchema.parse(entry).type) ? [transcriptRowSchema.parse(entry)] : [],
  );
  const first = rows.at(0);
  const last = rows.at(-1);
  return {
    sessionId: input.sdkSessionId,
    rowCount: rows.length,
    firstText: first === undefined ? "" : rowText(first.message.content),
    lastText: last === undefined ? "" : rowText(last.message.content),
  };
}

// The policy's protocol frames and result accounting ride the foreground turn only; each frame names its own parent
// frame identity. Under `carryUsage` the executable saves a `cost-state` entry into the transcript after the turn, and a
// resumed turn's `modelUsage` continues from the latest one.
async function turnProtocol(policy: SdkPolicy, marker: boolean, input: ChildInput): Promise<TurnProtocol> {
  if (marker) {
    return { frames: [], modelUsage: {}, permissionDenials: [], savedModels: undefined, mirror: undefined };
  }
  const own = { frames: policy.frames ?? [], modelUsage: policy.modelUsage ?? {}, permissionDenials: policy.permissionDenials ?? [] };
  if (policy.carryUsage !== true) {
    return { ...own, savedModels: undefined, mirror: undefined };
  }
  const transcript = await readSdkResumeTranscript(materializedRuntime(input), input.sdkSessionId);
  const saved =
    transcript.frames
      .flatMap((entry) => {
        const state = costStateSchema.safeParse(entry);
        return state.success && state.data.sessionId === input.sdkSessionId ? [state.data.modelUsage] : [];
      })
      .at(-1) ?? {};
  const modelUsage = continuedUsage(saved, own.modelUsage);
  return {
    ...own,
    modelUsage,
    savedModels: Object.keys(saved).toSorted(),
    mirror: (message, assistant) => mirrorTurn({ file: transcript.file, input }, message, assistant, modelUsage),
  };
}

async function policyTurn(policy: SdkPolicy, message: SdkUserInput, writer: Writer, input: ChildInput): Promise<void> {
  const prompt = sdkUserPromptText(message);
  const marker = prompt.includes(SUMMARIZE_LEAD);
  const importedSeed = policy.inspectHistory === true && !marker ? await importedHistory(input) : undefined;
  const behavior = marker ? policy.marker : policy.foreground;
  // The listener exists before the receipt tells the room this child is holding, so the release cannot land first.
  const released = behavior === "hold" ? once(process, "SIGUSR2") : undefined;
  const protocol = await turnProtocol(policy, marker, input);
  receipt({
    kind: "turn",
    marker,
    prompt,
    held: released !== undefined,
    argv: process.argv.slice(2).filter((argument) => !argument.startsWith(SDK_SCENARIO_ARG)),
    ...(importedSeed === undefined ? {} : { importedSeed }),
    ...(protocol.savedModels === undefined ? {} : { savedModels: [...protocol.savedModels] }),
  });
  writer.write({ type: "system", subtype: "init", apiKeySource: "none", model: SDK_ROOM_MODEL });
  if (released !== undefined) {
    await released;
  }
  const failed = behavior === "fail";
  const reply = marker ? SDK_ROOM_MARKER : SDK_ROOM_REPLY;
  for (const { slot, frame } of protocol.frames) {
    writer.writeAs(slot, protocolFrameSchema.parse(frame));
  }
  const assistant = failed
    ? undefined
    : writer.write({
        type: "assistant",
        message: {
          role: "assistant",
          model: SDK_ROOM_MODEL,
          content: [{ type: "text", text: reply }],
          ["stop_reason"]: "end_turn",
          // The model call's own usage, as the runtime forwards each call's message: this turn's prompt, never the session's.
          usage: {
            ["input_tokens"]: marker ? MARKER_INPUT_TOKENS : policy.inputTokens,
            ["output_tokens"]: 1,
            ["cache_read_input_tokens"]: 0,
            ["cache_creation_input_tokens"]: 0,
          },
        },
      });
  protocol.mirror?.(message, assistant);
  writer.write({
    type: "result",
    subtype: "success",
    ["duration_ms"]: 1,
    ["duration_api_ms"]: 1,
    ["is_error"]: failed,
    ["terminal_reason"]: failed ? "api_error" : "end_turn",
    ["num_turns"]: 1,
    result: failed ? "controlled native engine API refusal" : reply,
    ["stop_reason"]: "end_turn",
    ["total_cost_usd"]: 0,
    usage: turnUsageOf(protocol.frames, { ...NO_CALL_USAGE, ["input_tokens"]: marker ? MARKER_INPUT_TOKENS : policy.inputTokens, ["output_tokens"]: 1 }),
    modelUsage: protocol.modelUsage,
    ["permission_denials"]: protocol.permissionDenials,
  });
}

async function serveTurns(input: SdkScriptInput, turn: (message: SdkUserInput) => Promise<void>): Promise<void> {
  for await (const line of input.lines) {
    const message = parseSdkStdinMessage(line);
    if (writeSdkControlReply(message)) {
      continue;
    }
    if (message.type !== "user") {
      throw new Error(`unscripted physical SDK input ${message.type}`);
    }
    await turn(message);
  }
}

function scriptedAssistantContent(script: SdkScriptedReply): readonly Record<string, string>[] {
  return [
    ...(script.thinking === undefined ? [] : [{ type: "thinking", thinking: script.thinking, signature: "controlled-core-thinking-signature" }]),
    { type: "text", text: script.text },
  ];
}

async function scriptedTurn(scriptPath: string, message: SdkUserInput, writer: Writer, transcript: Transcript): Promise<void> {
  const script = sdkScriptedReplySchema.parse(JSON.parse(await readFile(scriptPath, "utf8")));
  receipt({ kind: "reply", text: script.text, failed: script.failed, cost: script.cost });
  writer.write({ type: "system", subtype: "init", apiKeySource: "none", model: SDK_ROOM_MODEL });
  if (script.deltaThinking !== undefined) {
    writer.writeAs("stream", {
      type: "stream_event",
      event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: script.deltaThinking } },
    });
  }
  if (script.thinkingTokens !== undefined) {
    writer.writeAs("thinking-tokens", { type: "system", subtype: "thinking_tokens", ["estimated_tokens"]: script.thinkingTokens });
  }
  const assistant = writer.write({
    type: "assistant",
    ...(script.failed ? { error: "invalid_request" } : {}),
    message: {
      id: "msg_core_paid",
      type: "message",
      role: "assistant",
      model: SDK_ROOM_MODEL,
      content: scriptedAssistantContent(script),
      ["stop_reason"]: "end_turn",
      usage: SCRIPTED_USAGE,
    },
  });
  const modelUsage: ModelUsage = {
    [SDK_ROOM_MODEL]: {
      inputTokens: 10,
      outputTokens: 20,
      thinkingTokens: 4,
      cacheReadInputTokens: 2,
      cacheCreationInputTokens: 3,
      webSearchRequests: 0,
      costUSD: script.cost,
      contextWindow: 200_000,
      maxOutputTokens: 8192,
    },
  };
  mirrorTurn(transcript, message, assistant, modelUsage);
  writer.write({
    type: "result",
    subtype: "success",
    ["is_error"]: script.failed,
    ["api_error_status"]: script.failed ? 400 : null,
    ["duration_ms"]: 10,
    ["duration_api_ms"]: 5,
    ["num_turns"]: 3,
    result: script.text,
    ["stop_reason"]: "end_turn",
    ["total_cost_usd"]: script.cost,
    usage: SCRIPTED_USAGE,
    modelUsage,
    ["permission_denials"]: [],
    ["terminal_reason"]: script.failed ? "api_error" : "completed",
  });
}

async function serveScript(scriptPath: string, input: ChildInput): Promise<void> {
  const resume = process.argv.find((argument) => argument.startsWith("--resume="))?.slice("--resume=".length);
  if (resume !== input.sdkSessionId) {
    throw new Error("the actual native SDK seed and physical session identity disagree");
  }
  const imported = await readSdkResumeTranscript(materializedRuntime(input), input.sdkSessionId);
  receipt({ kind: "import", sessionId: input.sdkSessionId, resume, frames: imported.frames.map((frame) => z.json().parse(frame)) });
  const writer = frameWriter(input);
  await serveTurns(input, (message) => scriptedTurn(scriptPath, message, writer, { file: imported.file, input }));
}

// The hook callbacks the runtime registered at initialize, by event: the ids a hook_callback request may name.
const hookRegistrySchema = z.record(z.string(), z.array(z.looseObject({ hookCallbackIds: z.array(z.string()) })));
type HookRegistry = z.infer<typeof hookRegistrySchema>;

const framesInputSchema = z.looseObject({
  type: z.string(),
  ["request_id"]: z.string().optional(),
  request: z.looseObject({ subtype: z.string(), sdkMcpServers: z.array(z.string()).optional(), hooks: hookRegistrySchema.optional() }).optional(),
  response: z.looseObject({ response: z.json().optional() }).optional(),
});
const mcpReplySchema = z.looseObject({ ["mcp_response"]: z.json() });

// `begin` returns the report when there is nothing to ask. `answer` takes the control reply's body and returns the report
// once the last reply is in, and null while a step is still outstanding.
interface ControlProbe {
  readonly begin: () => string | null;
  readonly answer: (reply: unknown) => string | null;
}
const toolsListSchema = z.object({
  result: z.object({ tools: z.array(z.looseObject({ name: z.string(), description: z.string().optional(), inputSchema: z.json().optional() })) }),
});
const toolsCallSchema = z.object({ result: z.json() });

type McpCalls = NonNullable<SdkFrames["mcpCalls"]>;

const MCP_INITIALIZE = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "regression-edge", version: "0" } };

// The runtime's half of the in-process MCP handshake, for a scenario that reads what each mounted server offers: the
// SDK-owned server answers these exactly as it answers the runtime. The report names every tool with its description,
// or, when the scenario names calls, each call's own result.
function mcpProbe(names: readonly string[], calls: McpCalls): ControlProbe {
  const steps: { server: string; method: string; params: unknown; tool?: string }[] =
    calls.length > 0
      ? [
          ...names.map((server) => ({ server, method: "initialize", params: MCP_INITIALIZE })),
          ...calls.map(({ server, tool, arguments: args }) => ({ server, method: "tools/call", params: { name: tool, arguments: args }, tool })),
        ]
      : names.flatMap((server) => [
          { server, method: "initialize", params: MCP_INITIALIZE },
          { server, method: "tools/list", params: {} },
        ]);
  const replies: unknown[] = [];
  const send = (): void => {
    const step = steps[replies.length];
    if (step === undefined) {
      throw new Error("the MCP probe has no step left to send");
    }
    writeLine({
      type: "control_request",
      ["request_id"]: `mcp-${String(replies.length)}`,
      request: {
        subtype: "mcp_message",
        ["server_name"]: step.server,
        message: { jsonrpc: "2.0", id: replies.length, method: step.method, params: step.params },
      },
    });
  };
  return {
    begin: (): string | null => {
      send();
      return null;
    },
    answer: (reply): string | null => {
      replies.push(mcpReplySchema.parse(reply)["mcp_response"]);
      if (replies.length < steps.length) {
        send();
        return null;
      }
      if (calls.length > 0) {
        return JSON.stringify(
          steps.flatMap((step, index) =>
            step.method === "tools/call" ? [{ server: step.server, tool: step.tool, result: toolsCallSchema.parse(replies[index]).result }] : [],
          ),
        );
      }
      const offered = steps.flatMap((step, index) =>
        step.method === "tools/list"
          ? [
              {
                server: step.server,
                tools: toolsListSchema.parse(replies[index]).result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
              },
            ]
          : [],
      );
      return JSON.stringify(offered);
    },
  };
}

// The runtime's hook calls around a tool: one hook_callback request per callback id registered for the event, in order. The
// report states each callback's own answer, so a case reads what the product's hook decided.
function hookProbe(registry: HookRegistry, calls: NonNullable<SdkFrames["hookCalls"]>): ControlProbe {
  const steps = calls.flatMap(({ event, input }) => (registry[event] ?? []).flatMap((matcher) => matcher.hookCallbackIds).map((id) => ({ event, id, input })));
  const replies: unknown[] = [];
  const send = (): void => {
    const step = steps[replies.length];
    if (step === undefined) {
      throw new Error("the hook probe has no step left to send");
    }
    writeLine({
      type: "control_request",
      ["request_id"]: `hook-${String(replies.length)}`,
      request: { subtype: "hook_callback", ["callback_id"]: step.id, input: step.input, ["tool_use_id"]: "toolu_hook_probe" },
    });
  };
  const report = (): string => JSON.stringify(steps.map((step, index) => ({ event: step.event, response: replies[index] })));
  return {
    begin: (): string | null => {
      if (steps.length === 0) {
        return report();
      }
      send();
      return null;
    },
    answer: (reply): string | null => {
      replies.push(reply);
      if (replies.length < steps.length) {
        send();
        return null;
      }
      return report();
    },
  };
}

// The model catalog the runtime asks for at initialize, or the refusal the scenario scripts in its place.
function catalogReply(scenario: SdkFrames, requestId: string | undefined): unknown {
  return scenario.catalogError === undefined
    ? {
        subtype: "success",
        ["request_id"]: requestId,
        response: { commands: [], agents: [], models: scenario.models ?? [], account: {}, ["hooks_applied"]: true },
      }
    : { subtype: "error", ["request_id"]: requestId, error: scenario.catalogError };
}

// A stream frame takes a uuid counted off the parent's one stream identity, so a scenario may write many of them.
interface FrameStream {
  readonly uuid: string;
  index: number;
  /** How many frames outside the named kinds have taken a neutral identity so far. */
  neutral: number;
}

// The identity a frame takes from the parent: the init frame, an assistant or result frame and a user frame by their
// kind, every other frame (a retry notice, a rate-limit event) the next neutral name.
function slotOf(frame: { readonly type: string; readonly subtype?: unknown }, stream: FrameStream): string {
  if ((frame.type === "system" && frame.subtype === "init") || frame.type === "assistant" || frame.type === "result" || frame.type === "user") {
    return frame.type === "system" ? "init" : frame.type;
  }
  stream.neutral += 1;
  return `frame-${stream.neutral}`;
}

const messageBodySchema = z.looseObject({});

// A probing scenario states what the servers offered as the assistant's text, so the turn's reply carries it.
function statedFrame(frame: SdkOutputFrame, report: string | undefined): SdkOutputFrame {
  if (report === undefined || frame.type !== "assistant") {
    return frame;
  }
  return { ...frame, message: { ...messageBodySchema.parse(frame["message"]), content: [{ type: "text", text: report }] } };
}

// The scenario's frames, written once the turn may answer. True when the child has said all it will say.
async function answerWithFrames(scenario: SdkFrames, input: SdkScriptInput, stream: FrameStream, report: string | undefined): Promise<boolean> {
  await sleep(scenario.delayMs ?? 0);
  for (const scripted of scenario.frames ?? []) {
    const frame = protocolFrameSchema.parse(scripted);
    writeLine({
      ...(frame.type === "result" ? { ["duration_ms"]: 1, result: "controlled reply" } : {}),
      ...statedFrame(frame, report),
      // Undefined drops out of the JSON line, so an omitted frame carries no `session_id` even when the scripted frame named one.
      ["session_id"]: scenario.omitSessionIdOn?.includes(frame.type) === true ? undefined : input.sdkSessionId,
      uuid: frame.type === "stream_event" ? `${stream.uuid.slice(0, -12)}${stream.index.toString(16).padStart(12, "0")}` : input.frameId(slotOf(frame, stream)),
    });
    stream.index += 1;
  }
  if (scenario.hang === true) {
    return false;
  }
  process.stdout.end();
  process.stdin.destroy();
  return true;
}

interface FramesSession {
  readonly scenario: SdkFrames;
  readonly input: SdkScriptInput;
  readonly stream: FrameStream;
  readonly servers: string[];
  hooks: HookRegistry;
  probe: ControlProbe | null;
  seedReported: boolean;
}

// The transcript the query seeded this spawn with, as the child reads it back from the materialized resume directory.
async function reportSeed(session: FramesSession): Promise<void> {
  const { scenario, input } = session;
  session.seedReported = true;
  const resume = process.argv.find((argument) => argument.startsWith("--resume="))?.slice("--resume=".length);
  if (scenario.reportImport !== true || resume === undefined) {
    return;
  }
  const imported = await readSdkResumeTranscript(scenario.runtime, input.sdkSessionId);
  receipt({ kind: "import", sessionId: input.sdkSessionId, resume, frames: imported.frames.map((frame) => z.json().parse(frame)) });
}

// What a user message tells a scenario that asks: the prompt it carries, and on the first one the seed it resumed.
async function reportUserMessage(session: FramesSession, message: z.infer<typeof framesInputSchema>): Promise<void> {
  if (session.scenario.reportPrompt === true) {
    receipt({ kind: "prompt", message: z.json().parse(message["message"]) });
  }
  if (!session.seedReported) {
    await reportSeed(session);
  }
}

// The probe a scenario asks for, or null when it asks for none.
function probeOf(session: FramesSession): ControlProbe | null {
  const { scenario } = session;
  if (scenario.hookCalls !== undefined) {
    return hookProbe(session.hooks, scenario.hookCalls);
  }
  return scenario.probeMcp === true ? mcpProbe(session.servers, scenario.mcpCalls ?? []) : null;
}

// An interrupt the scenario leaves unanswered, so the teardown that sent it stays in flight.
function holdsInterrupt(scenario: SdkFrames, message: z.infer<typeof framesInputSchema>): boolean {
  return scenario.interruptHold === true && message.type === "control_request" && message.request?.subtype === "interrupt";
}

// One stdin line of a frames scenario. True once the scenario has answered for good.
async function framesLine(session: FramesSession, line: string): Promise<boolean> {
  const { scenario, input, stream } = session;
  const message = framesInputSchema.parse(JSON.parse(line));
  if (message.type === "control_request" && message.request?.subtype === "initialize") {
    session.servers.push(...(message.request.sdkMcpServers ?? []));
    session.hooks = message.request.hooks ?? {};
    if (scenario.catalogHold === true) {
      return false;
    }
    writeLine({ type: "control_response", response: catalogReply(scenario, message["request_id"]) });
    return false;
  }
  if (holdsInterrupt(scenario, message)) {
    return false;
  }
  if (writeSdkControlReply(parseSdkStdinMessage(line))) {
    return false;
  }
  if (message.type === "control_response" && session.probe !== null) {
    const report = session.probe.answer(message.response?.response);
    return report !== null && (await answerWithFrames(scenario, input, stream, report));
  }
  if (message.type !== "user") {
    throw new Error("unscripted physical SDK scenario input");
  }
  await reportUserMessage(session, message);
  session.probe = probeOf(session);
  if (session.probe !== null) {
    const report = session.probe.begin();
    return report !== null && (await answerWithFrames(scenario, input, stream, report));
  }
  return await answerWithFrames(scenario, input, stream, undefined);
}

async function serveFrames(scenario: SdkFrames, input: SdkScriptInput): Promise<void> {
  const session: FramesSession = {
    scenario,
    input,
    stream: { uuid: input.frameId("stream"), index: 0, neutral: 0 },
    servers: [],
    hooks: {},
    probe: null,
    seedReported: false,
  };
  for await (const line of input.lines) {
    if (await framesLine(session, line)) {
      return;
    }
  }
}

// The listener exists before the thinking delta tells the suite to release the turn, so the release cannot land first.
// The frame identities are single-use, so a second turn on one child is refused.
async function statsTurn(writer: Writer): Promise<void> {
  writer.write({ type: "system", subtype: "init", apiKeySource: "none", model: SDK_ROOM_MODEL });
  const released = once(process, "SIGUSR2");
  writer.writeAs("stream", {
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: SDK_STATS_THINKING } },
  });
  await released;
  writer.writeAs("partial", {
    type: "stream_event",
    event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: SDK_STATS_REPLY } },
  });
  writer.write({
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        { type: "thinking", thinking: SDK_STATS_THINKING, signature: "controlled-stats-signature" },
        { type: "text", text: SDK_STATS_REPLY },
      ],
      ["stop_reason"]: "end_turn",
    },
  });
  writer.write({
    type: "result",
    subtype: "success",
    ["duration_ms"]: 400,
    ["duration_api_ms"]: 400,
    ["is_error"]: false,
    ["num_turns"]: 1,
    result: SDK_STATS_REPLY,
    ["stop_reason"]: "end_turn",
    ["total_cost_usd"]: 0,
    ["warm_spare_claimed"]: true,
    usage: {
      ["input_tokens"]: 10,
      ["output_tokens"]: 20,
      ["cache_read_input_tokens"]: 0,
      ["cache_creation_input_tokens"]: SDK_STATS_CACHE_1H,
      ["cache_creation"]: { ["ephemeral_5m_input_tokens"]: 0, ["ephemeral_1h_input_tokens"]: SDK_STATS_CACHE_1H },
    },
    modelUsage: {},
    ["permission_denials"]: [],
  });
}

async function run(): Promise<void> {
  const argument = process.argv.find((candidate) => candidate.startsWith(SDK_SCENARIO_ARG));
  if (argument === undefined) {
    throw new Error("the scripted SDK child received no scenario");
  }
  const scenario = sdkScenarioSchema.parse(JSON.parse(argument.slice(SDK_SCENARIO_ARG.length)));
  const input = await readSdkProcessInput();
  if (scenario.kind === "policy") {
    const child: ChildInput = { ...input, runtime: scenario.runtime };
    const writer = frameWriter(input);
    await serveTurns(input, (message) => policyTurn(scenario.policy, message, writer, child));
  } else if (scenario.kind === "script") {
    await serveScript(scenario.scriptPath, { ...input, runtime: scenario.runtime });
  } else if (scenario.kind === "stats") {
    const writer = frameWriter(input);
    await serveTurns(input, () => statsTurn(writer));
  } else {
    await serveFrames(scenario, input);
  }
}

await run();
