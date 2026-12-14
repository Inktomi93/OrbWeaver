// The two non-turn calls a caller makes on a CHAT connection, each behind one neutral input so the caller never
// branches on the connection's backend: a one-shot structured-output call (`runStructuredChat`) and a forced tool round
// (`toForcedToolRoundRequest`, built only on a turn route whose forced round rides). Which request arm serves each
// backend is decided here; what to ask for and when to ask stays with the caller.

import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type { ChatId } from "@orb/kit/ids";
import { ownText } from "#contract";
import type { ProviderExecutor } from "../contract/backend.ts";
import type { ChatRequest, ChatTool, ChatTurnTask, TranscriptChatRequest } from "../contract/chat.ts";
import { holdsTranscript } from "../contract/chat.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import { statedSentOnConnection } from "../contract/resolved.ts";
import type { ForcedToolRoundInput, StructuredChatInput } from "../contract/turn-route.ts";
import type { SentIntent } from "../contract/words.ts";
import { sideGenChatRequest, sideGenReplyOf } from "./side-gen.ts";

/** A forced round's demand: the model answers with calls, never prose. The tools planner sends it as `auto` where
 *  the model rejects forced tool use, and says so. The turn route asks with it for a forced round. */
export const FORCED_TOOL_CHOICE: LanguageModelV4ToolChoice = { type: "required" };

/** The connection a forced round rides on this route, or `null` where none: a route whose tools ride a `tools[]` array
 *  takes a forced choice; one that mounts them as a server the runtime drives (`toolCarriage: "mcp-server"`) cannot be
 *  forced to call one. A caller asks the route its round is sent on, through the turn route's `forcedRound`. */
export function forcedRoundConnection(connection: Resolved<ChatTurnTask>): TranscriptChatRequest["connection"] | null {
  // The route data decides; the arm's type also needs the history-shaped wire, which an `array` carriage always is.
  return connection.features.toolCarriage === "array" && holdsTranscript(connection) ? connection : null;
}

/** Can this connection offer the caller's tools at all, as a `tools[]` array or a server the runtime drives? A caller
 *  asks before attaching tools it only offers. */
export function carriesOfferedTools(connection: Pick<Resolved, "features" | "capability">): boolean {
  return connection.capability.kind === "generation" && connection.capability.generation.tools !== undefined && connection.features.toolCarriage !== "none";
}

// The arm on `connection` that carries a forced round: the tools under the forced choice, with the caller's params.
function forcedRoundRequest(
  connection: TranscriptChatRequest["connection"],
  input: Omit<ForcedToolRoundInput, "chatId" | "route"> & { readonly chatId?: ChatId | undefined },
  asked: { readonly params: SentIntent; readonly tools: readonly ChatTool[] },
): TranscriptChatRequest {
  // One entry per input field, so a field added to the round's input fails `tsc` here until the request carries it.
  const copied: { readonly [K in Exclude<keyof ForcedToolRoundInput, "route">]: TranscriptChatRequest[K] } = {
    onObservedResult: input.onObservedResult,
    chatId: input.chatId,
    systemPrompt: { static: input.systemPrompt, dynamic: "" },
    history: input.history,
    signal: input.signal,
  };
  // The round sends the params and the tools its route was asked with; a value no offered route's model takes never
  // reaches it (D68).
  return { ...copied, connection, params: statedSentOnConnection(asked.params, connection), tools: asked.tools, toolChoice: FORCED_TOOL_CHOICE };
}

/** Project a forced tool round onto the request arm of the route it is sent on. A route the round does not ride on is
 *  refused: the turn route's `forcedRound` is the caller's gate, so here it is an invariant, never a branch a caller
 *  handles. */
export function toForcedToolRoundRequest(input: ForcedToolRoundInput): ChatRequest {
  const { connection } = input.route;
  const forced = input.route.forcedRound ? forcedRoundConnection(connection) : null;
  if (forced === null) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`connection ${connection.connectionId} cannot carry a forced tool round`,
    });
  }
  return forcedRoundRequest(forced, input, input.route);
}

/** Run a structured-output call as one side-generation chat turn on the connection's own api, and return the model's
 *  JSON payload (`""` where a tool vehicle went uncalled). The chat id rides for wire-capture correlation. */
export async function runStructuredChat(executor: Pick<ProviderExecutor, "runChatTurn">, input: StructuredChatInput): Promise<string> {
  const { send } = input;
  const result = await executor.runChatTurn(
    sideGenChatRequest({
      connection: send.ask.connection,
      item: { systemPrompt: input.systemPrompt, userPrompt: input.userPrompt },
      params: send.ask.params,
      responseFormat: send.format,
      withheld: send.ask.needs.structured?.withheld,
      chatId: input.chatId,
      signal: input.signal,
    }),
  );
  return sideGenReplyOf(result, send.ask.connection.model);
}
