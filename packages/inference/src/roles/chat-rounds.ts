// The two non-turn calls a caller makes on a CHAT connection, each behind one neutral input so the caller never
// branches on the connection's backend: a one-shot structured-output call (`runStructuredChat`) and a forced
// tool round (`toForcedToolRoundRequest`, gated by `carriesForcedToolRound`). Which request arm serves each backend
// is decided here; what to ask for and when to ask stays with the caller.

import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type { StructuredVehicle } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatId } from "@orb/kit/ids";
import { ownText } from "#contract";
import type { ProviderExecutor } from "../contract/backend.ts";
import type { ChatRequest, ChatTool, ForcedToolRoundInput, StructuredChatInput, TranscriptChatRequest } from "../contract/chat.ts";
import { carriesHistory, holdsTranscript } from "../contract/chat.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import { statedOnConnection } from "../contract/resolved.ts";
import { structuredTargetOf } from "../plan/target.ts";
import { composedTurnOf, selectChatRequest } from "../route/index.ts";
import { sideGenChatRequest, sideGenReplyOf } from "./side-gen.ts";

// A forced round's demand: the model answers with calls, never prose. The tools planner sends it as `auto` where
// the model rejects forced tool use, and says so.
const FORCED_TOOL_CHOICE: LanguageModelV4ToolChoice = { type: "required" };

// The connection a forced round rides, or `null` where none: a route whose tools ride a `tools[]` array takes a
// forced choice; one that mounts them as a server the runtime drives (`toolCarriage: "mcp-server"`) cannot be forced
// to call one.
function forcedRoundConnection(connection: Resolved<"chat">): TranscriptChatRequest["connection"] | null {
  // The route data decides; the arm's type also needs the history-shaped wire, which an `array` carriage always is.
  return connection.features.toolCarriage === "array" && holdsTranscript(connection) ? connection : null;
}

/** Can this connection's backend carry a forced tool round? A caller asks before building one, and takes its
 *  own fallback when the answer is no. */
export function carriesForcedToolRound(connection: Resolved<"chat">): boolean {
  return forcedRoundConnection(connection) !== null;
}

/** Can this connection offer the caller's tools at all, as a `tools[]` array or a server the runtime drives? A caller
 *  asks before attaching tools it only offers. */
export function carriesOfferedTools(connection: Pick<Resolved, "features" | "capability">): boolean {
  return connection.capability.kind === "generation" && connection.capability.generation.tools !== undefined && connection.features.toolCarriage !== "none";
}

// The forced round's request with no turn behind it, for asking where the round would go: the tools and the forced
// choice are the round's own, and the history is one empty user row.
function probeForcedRound(connection: Resolved<"chat">, tools: readonly ChatTool[], params: UserIntent): ChatRequest | null {
  const forced = forcedRoundConnection(connection);
  return forced === null
    ? null
    : forcedRoundRequest(forced, {
        systemPrompt: "",
        history: [{ role: "user", content: [{ type: "text", text: "" }] }],
        tools,
        params,
        signal: new AbortController().signal,
      });
}

/** Does a forced round with these tools and the round's own `params` go out forced on this connection? `false` where
 *  the composed turn sends `required` as `auto` (the tools planner's own fallback, or a row such as thinking on a route
 *  that cannot force a call while it thinks), so the model may answer without a call, or where the route refuses the
 *  turn outright. It judges the route the selector sends the round on, which an `auto` row may move off the first
 *  route, so a caller's fallback and the wire agree. */
export function forcesToolRound(connection: Resolved<"chat">, tools: readonly ChatTool[], params: UserIntent): boolean {
  const probe = probeForcedRound(connection, tools, params);
  if (probe === null) {
    return false;
  }
  const selected = selectChatRequest(probe);
  if (!(selected.ok && carriesHistory(selected.request))) {
    return false;
  }
  const composed = composedTurnOf(selected.request);
  return composed.ok && composed.chosen.tools.trait === "forced";
}

/** Does this connection carry any structured payload at all (a native format, or one tool), once the caller withholds
 *  the vehicles it will not send? A caller asks before offering a structured-only feature, passes the same `withheld`
 *  to {@link runStructuredChat}, and degrades visibly when the answer is no. */
export function carriesStructured(connection: Resolved, { withheld = [] }: { readonly withheld?: readonly StructuredVehicle[] } = {}): boolean {
  return structuredTargetOf(connection).vehicles.some((vehicle) => !withheld.includes(vehicle));
}

// The arm on `connection` that carries a forced round: the tools under the forced choice, with the caller's params.
function forcedRoundRequest(
  connection: TranscriptChatRequest["connection"],
  input: Omit<ForcedToolRoundInput, "chatId" | "connection"> & { readonly chatId?: ChatId | undefined },
): TranscriptChatRequest {
  // One entry per input field, so a field added to the round's input fails `tsc` here until the request carries it.
  const copied: { readonly [K in Exclude<keyof ForcedToolRoundInput, "connection">]: TranscriptChatRequest[K] } = {
    onObservedResult: input.onObservedResult,
    chatId: input.chatId,
    // A value no offered route's model takes never reaches the round (D68).
    params: statedOnConnection(input.params, connection),
    systemPrompt: { static: input.systemPrompt, dynamic: "" },
    history: input.history,
    tools: input.tools,
    signal: input.signal,
  };
  return { ...copied, connection, toolChoice: FORCED_TOOL_CHOICE };
}

/** Project a forced tool round onto its connection's request arm. A connection that cannot carry one is refused:
 *  {@link carriesForcedToolRound} is the caller's gate, so here it is an invariant, never a branch a caller handles. */
export function toForcedToolRoundRequest(input: ForcedToolRoundInput): ChatRequest {
  const forced = forcedRoundConnection(input.connection);
  if (forced === null) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`connection ${input.connection.connectionId} cannot carry a forced tool round`,
    });
  }
  return forcedRoundRequest(forced, input);
}

/** Run a structured-output call as one side-generation chat turn on the connection's own api, and return the model's
 *  JSON payload (`""` where a tool vehicle went uncalled). The chat id rides for wire-capture correlation. */
export async function runStructuredChat(executor: Pick<ProviderExecutor, "runChatTurn">, input: StructuredChatInput): Promise<string> {
  const result = await executor.runChatTurn(
    sideGenChatRequest({
      connection: input.connection,
      item: { systemPrompt: input.systemPrompt, userPrompt: input.userPrompt },
      params: input.params,
      responseFormat: input.responseFormat,
      withheld: input.withheld,
      chatId: input.chatId,
      signal: input.signal,
    }),
  );
  return sideGenReplyOf(result, input.connection.model);
}
