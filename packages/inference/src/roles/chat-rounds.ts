// The two non-turn calls a caller makes on a CHAT connection, each behind one neutral input so the caller never
// branches on the connection's backend: a one-shot structured-output call (`runStructuredChat`) and a forced
// tool round (`toForcedToolRoundRequest`, gated by `carriesForcedToolRound`). Which request arm serves each backend
// is decided here; what to ask for and when to ask stays with the caller.

import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type { ChatApi, StructuredVehicle } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import type { ProviderExecutor } from "../contract/backend.ts";
import type { ChatRequest, ChatTool, ForcedToolRoundInput, StructuredChatInput } from "../contract/chat.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import { statedOnConnection } from "../contract/resolved.ts";
import { planStructuredFor } from "../plan/structured.ts";
import { structuredTargetOf } from "../plan/target.ts";
import { planTools } from "../plan/tools.ts";
import { selectChatRequest } from "../route/index.ts";
import { sideGenChatRequest, sideGenReplyOf } from "./side-gen.ts";

/** A forced round's demand: the model answers with calls, never prose. The tools planner sends it as `auto` where
 *  the model rejects forced tool use, and says so. */
const FORCED_TOOL_CHOICE: LanguageModelV4ToolChoice = { type: "required" };

/** The api a forced round rides on this route, or `null` where none: a route whose tools ride a `tools[]` array takes a
 *  forced choice; one that mounts them as a server the runtime drives (`toolCarriage: "mcp-server"`) cannot be forced
 *  to call one. */
function forcedRoundApi(connection: Pick<Resolved, "api" | "features">): HistoryApi | null {
  const { api } = connection;
  // The route data decides; the arm's type also needs the history-shaped api, which an `array` carriage always is.
  return connection.features.toolCarriage === "array" && api !== null && api !== "agent-sdk" ? api : null;
}

/** The apis whose request arm carries a history and a tools array. */
type HistoryApi = Exclude<ChatApi, "agent-sdk">;

/** Can this connection's backend carry a forced tool round? A caller asks before building one, and takes its
 *  own fallback when the answer is no. */
export function carriesForcedToolRound(connection: Resolved<"chat">): boolean {
  return forcedRoundApi(connection) !== null;
}

/** Can this connection offer the caller's tools at all, as a `tools[]` array or a server the runtime drives? A caller
 *  asks before attaching tools it only offers. */
export function carriesOfferedTools(connection: Pick<Resolved, "features" | "capability">): boolean {
  return connection.capability.kind === "generation" && connection.capability.generation.tools !== undefined && connection.features.toolCarriage !== "none";
}

/** The forced round's request with no turn behind it, for asking where the round would go: the tools and the forced
 *  choice are the round's own, and the history is one empty user row. */
function probeForcedRound(connection: Resolved<"chat">, tools: readonly ChatTool[]): ChatRequest | null {
  const api = forcedRoundApi(connection);
  return api === null
    ? null
    : forcedRoundRequest(api, {
        connection,
        systemPrompt: "",
        history: [{ role: "user", content: [{ type: "text", text: "" }] }],
        tools,
        params: {},
        signal: new AbortController().signal,
      });
}

/** Does a forced round with these tools go out forced on this connection? `false` where the tools planner sends
 *  `required` as `auto` (the model may then answer without a call), or the route or the structured plan refuses the
 *  tools outright. It judges the route the selector sends the round on, which an `auto` row may move off the first
 *  route, so a caller's fallback and the wire agree. */
export function forcesToolRound(connection: Resolved<"chat">, tools: readonly ChatTool[]): boolean {
  const probe = probeForcedRound(connection, tools);
  if (probe === null) {
    return false;
  }
  const selected = selectChatRequest(probe);
  if (!selected.ok) {
    return false;
  }
  const route = selected.request.connection;
  const proposal = planTools(route, { tools, toolChoice: FORCED_TOOL_CHOICE });
  if (!proposal.ok) {
    return false;
  }
  const [demanded] = proposal.candidates;
  return (
    structuredTargetOf(route).toolsSupported &&
    demanded.trait === "forced" &&
    planStructuredFor(route, { tools: demanded.option.tools, toolChoice: demanded.option.choice }).ok
  );
}

/** Does this connection carry any structured payload at all (a native format, or one tool), once the caller withholds
 *  the vehicles it will not send? A caller asks before offering a structured-only feature, passes the same `withheld`
 *  to {@link runStructuredChat}, and degrades visibly when the answer is no. */
export function carriesStructured(connection: Resolved, { withheld = [] }: { readonly withheld?: readonly StructuredVehicle[] } = {}): boolean {
  return structuredTargetOf(connection).vehicles.some((vehicle) => !withheld.includes(vehicle));
}

/** The arm of `api` that carries a forced round: the tools under the forced choice, with the caller's params. */
function forcedRoundRequest(api: HistoryApi, input: Omit<ForcedToolRoundInput, "chatId"> & { readonly chatId?: ChatId | undefined }): ChatRequest {
  return {
    api,
    onObservedResult: input.onObservedResult,
    chatId: input.chatId,
    connection: input.connection,
    // A value no offered route's model takes never reaches the round (D68).
    params: statedOnConnection(input.params, input.connection),
    systemPrompt: { static: input.systemPrompt, dynamic: "" },
    history: input.history,
    tools: input.tools,
    toolChoice: FORCED_TOOL_CHOICE,
    signal: input.signal,
  };
}

/** Project a forced tool round onto its connection's request arm. A connection that cannot carry one is refused:
 *  `carriesForcedToolRound` is the caller's gate, so here it is an invariant, never a branch a caller handles. */
export function toForcedToolRoundRequest(input: ForcedToolRoundInput): ChatRequest {
  const api = forcedRoundApi(input.connection);
  if (api === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `connection ${input.connection.connectionId} cannot carry a forced tool round` });
  }
  return forcedRoundRequest(api, input);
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
