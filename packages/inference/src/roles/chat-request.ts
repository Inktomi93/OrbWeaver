// `toChatRequest` — the ONE projection from a backend-neutral chat turn (`ChatTurnInput`) onto the `ChatRequest`
// arm the connection's wire reads. The caller hands over a history array and its tools as definitions plus an
// execute callback; how those reach a backend — Agent SDK seed frames, a prompt and an MCP server, or a
// `tools[]` array on a history wire — is decided here and in the backend's own projection, never by the caller
// (D177).

import { toAgentSdkChatRequest } from "#backends/agent-sdk";
import type { ChatRequest, ChatTool, ChatToolDefinition, ChatTurnInput, ChatTurnTools, TranscriptChatRequest } from "../contract/chat.ts";
import { holdsSession } from "../contract/chat.ts";

// A definition as an array wire declares it — the `ChatTool` it extends, without the zod shape only the MCP
// projection reads.
function wireToolOf(definition: ChatToolDefinition): ChatTool {
  const { inputShape: _inputShape, ...wire } = definition;
  return wire;
}

/** The declarations an array wire sends for `definitions`, in order. A caller that budgets the prompt's tool bytes
 *  counts this projection, never the registered definitions: the zod shape is registered, never serialized. */
export function wireToolsOf(definitions: readonly ChatToolDefinition[]): readonly ChatTool[] {
  return definitions.map(wireToolOf);
}

// The declarations an array wire sends: the executable tools first, then the terminal ones — one `tools[]`,
// told apart downstream by NAME only (the caller's partition). `null` ⇒ no tool rides. A chat turn states no tool
// choice: the tools planner (`plan/tools.ts`) lets the model decide on offered tools, and a caller that genuinely
// needs a forced call (a structured extraction round) builds its own array-wire request.
function arrayWireTools(tools: ChatTurnTools | undefined): readonly ChatTool[] | null {
  if (tools === undefined || (tools.offer === undefined && tools.terminal === undefined)) {
    return null;
  }
  return [...wireToolsOf(tools.offer?.definitions ?? []), ...(tools.terminal ?? [])];
}

// The input fields the request does not take by name: the connection is narrowed to the wire, the tools become the
// declaration array, and the route offer is the route selector's alone, stamped after this projection.
type CopiedField = Exclude<keyof ChatTurnInput, "connection" | "tools" | "routeOffer">;

// The HISTORY-ARRAY wires (chat-completions / anthropic-messages): the transcript travels as real rows, the
// tools as declarations the caller's own loop answers (`execute` is never called — the calls come back on
// `ChatResult.toolCalls` with `finishReason: "tool"`), and the array-only knobs ride as-is.
function toArrayWireChatRequest(input: ChatTurnInput, connection: TranscriptChatRequest["connection"]): TranscriptChatRequest {
  const tools = arrayWireTools(input.tools);
  // One entry per input field the request carries, so a field added to the input (or renamed on either side) fails
  // `tsc` here until it is copied or named in `CopiedField`'s exclusions. Spreading the input would let a field inference does not
  // model reach the request silently.
  const copied: { readonly [K in CopiedField]: TranscriptChatRequest[K] } = {
    params: input.params,
    posture: input.posture,
    responseCache: input.responseCache,
    onObservedResult: input.onObservedResult,
    onRouteChosen: input.onRouteChosen,
    attachmentQuality: input.attachmentQuality,
    systemPrompt: { static: input.systemPrompt.static, dynamic: input.systemPrompt.dynamic },
    history: input.history,
    // The cache breakpoint DEPTH (role switches from the end — `backends/wire/cache-control.ts` owns the axis).
    cacheBreakpointDepth: input.cacheBreakpointDepth,
    responseFormat: input.responseFormat,
    // Only the openai-compat transport reads the inline-reasoning tags, and only when the row declares no native
    // reasoning delta field.
    reasoningTags: input.reasoningTags,
    // The authored chain of thought the model continues FROM (the `prefix-flag` continue row's seed); a route
    // with no continuation drops it with `prefill_reasoning_dropped` rather than vanishing silently.
    prefillReasoning: input.prefillReasoning,
    slopAllowNames: input.slopAllowNames,
    onEvent: input.onEvent,
    chatId: input.chatId,
    buddyStep: input.buddyStep,
    onDelta: input.onDelta,
    signal: input.signal,
  };
  return {
    ...copied,
    connection,
    ...(tools !== null ? { tools } : {}),
    ...((input.tools?.terminal?.length ?? 0) > 0 ? { terminalToolsAttached: true } : {}),
  };
}

/** Project a neutral chat turn onto the request arm its connection's wire reads. */
export function toChatRequest(input: ChatTurnInput): ChatRequest {
  const { connection } = input;
  return holdsSession(connection) ? toAgentSdkChatRequest(input, connection) : toArrayWireChatRequest(input, connection);
}
