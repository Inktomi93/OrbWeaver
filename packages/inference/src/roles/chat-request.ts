// `toChatRequest` — the ONE projection from a backend-neutral chat turn (`ChatTurnInput`) onto the `ChatRequest`
// arm the connection's wire reads. The caller hands over a history array and its tools as definitions plus an
// execute callback; how those reach a backend — Agent SDK seed frames, a prompt and an MCP server, or a
// `tools[]` array on a history wire — is decided here and in the backend's own projection, never by the caller
// (D177).
import { toAgentSdkChatRequest } from "../backends/agent-sdk/turn-input.ts";
import type { ChatRequest, ChatTool, ChatToolDefinition, ChatTurnInput, ChatTurnTools, TranscriptChatRequest } from "../contract/chat.ts";
import { holdsSession } from "../contract/chat.ts";

/** A definition as an array wire declares it — the `ChatTool` it extends, without the zod shape only the MCP
 *  projection reads. */
function wireToolOf(definition: ChatToolDefinition): ChatTool {
  const { inputShape: _inputShape, ...wire } = definition;
  return wire;
}

/** The declarations an array wire sends for `definitions`, in order. A caller that budgets the prompt's tool bytes
 *  counts this projection, never the registered definitions: the zod shape is registered, never serialized. */
export function wireToolsOf(definitions: readonly ChatToolDefinition[]): readonly ChatTool[] {
  return definitions.map(wireToolOf);
}

/** The declarations an array wire sends: the executable tools first, then the terminal ones — one `tools[]`,
 *  told apart downstream by NAME only (the caller's partition). `null` ⇒ no tool rides. A chat turn states no tool
 *  choice: the tools planner (`plan/tools.ts`) lets the model decide on offered tools, and a caller that genuinely
 *  needs a forced call (a structured extraction round) builds its own array-wire request. */
function arrayWireTools(tools: ChatTurnTools | undefined): readonly ChatTool[] | null {
  if (tools === undefined || (tools.offer === undefined && tools.terminal === undefined)) {
    return null;
  }
  return [...wireToolsOf(tools.offer?.definitions ?? []), ...(tools.terminal ?? [])];
}

/** The HISTORY-ARRAY wires (chat-completions / anthropic-messages): the transcript travels as real rows, the
 *  tools as declarations the caller's own loop answers (`execute` is never called — the calls come back on
 *  `ChatResult.toolCalls` with `finishReason: "tool"`), and the array-only knobs ride as-is. */
function toArrayWireChatRequest(input: ChatTurnInput, connection: TranscriptChatRequest["connection"]): TranscriptChatRequest {
  const tools = arrayWireTools(input.tools);
  return {
    connection,
    params: input.params,
    ...(input.posture !== undefined ? { posture: input.posture } : {}),
    responseCache: input.responseCache,
    onObservedResult: input.onObservedResult,
    onRouteChosen: input.onRouteChosen,
    attachmentQuality: input.attachmentQuality,
    systemPrompt: { static: input.systemPrompt.static, dynamic: input.systemPrompt.dynamic },
    history: input.history,
    // The cache breakpoint DEPTH (role switches from the end — `backends/wire/cache-control.ts` owns the axis).
    cacheBreakpointDepth: input.cacheBreakpointDepth,
    ...(tools !== null ? { tools } : {}),
    ...((input.tools?.terminal?.length ?? 0) > 0 ? { terminalToolsAttached: true } : {}),
    ...(input.responseFormat !== undefined ? { responseFormat: input.responseFormat } : {}),
    // The inline-reasoning tags (the F-table "Adopt" row) — only the openai-compat transport reads them, and
    // only when the row declares no native reasoning delta field.
    ...(input.reasoningTags !== undefined ? { reasoningTags: input.reasoningTags } : {}),
    // The authored chain of thought the model continues FROM (the `prefix-flag` continue row's seed); a route
    // with no continuation drops it with `prefill_reasoning_dropped` rather than vanishing silently.
    ...(input.prefillReasoning !== undefined ? { prefillReasoning: input.prefillReasoning } : {}),
    ...(input.speakerNames !== undefined ? { speakerNames: input.speakerNames } : {}),
    ...(input.onEvent !== undefined ? { onEvent: input.onEvent } : {}),
    chatId: input.chatId,
    buddyStep: input.buddyStep,
    onDelta: input.onDelta,
    signal: input.signal,
  };
}

/** Project a neutral chat turn onto the request arm its connection's wire reads. */
export function toChatRequest(input: ChatTurnInput): ChatRequest {
  const { connection } = input;
  return holdsSession(connection) ? toAgentSdkChatRequest(input, connection) : toArrayWireChatRequest(input, connection);
}
