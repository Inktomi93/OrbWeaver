// The state rounds' connection seam: the one structured-output call, the room preset window and reasoning, and the
// funder's chat connection resolved the way the turn resolves its own. A round runs on a turn's connection (the turn
// refuses a disabled host) or for a host who asked in person (populate, resync, promote), so none spends a disabled
// account.

import type { UserIntent } from "@orb/contracts/preset";
import type { Resolved } from "@orb/inference";
import { isResolveRefusal, runStructuredChat, withPresetWindow } from "@orb/inference";
import type { ChatId, ConsentingHostId } from "@orb/kit/ids";
import type { ExtractCtx, RpgRoundsDeps } from "#src/domain/rpg/contract/rounds.ts";

/** The structured-output schema NAME the structured extraction passes as `responseFormat.name` (OpenAI
 *  `json_schema.name`; Anthropic tool name). One home — no scattered magic string. */
const EXTRACTION_SCHEMA_NAME = "rpg_state_extraction";

/** The params every state round sends: the room preset's reasoning, and the output cap that thinking is paid from, so
 *  an admin turns a round's thinking down, or off, where every other turn of the room is dialed. The rest of the
 *  preset is the narrator's voice, which a tool round must not inherit. */
export async function stateRoundIntent(deps: RpgRoundsDeps, chatId: ChatId): Promise<UserIntent> {
  const { effort, thinkingBudgetTokens, maxOutputTokens } = await deps.rpgChatOps.resolveChatPresetParams(chatId);
  return {
    ...(effort === undefined ? {} : { effort }),
    ...(thinkingBudgetTokens === undefined ? {} : { thinkingBudgetTokens }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
  };
}

/** Emit the extraction JSON TEXT: a READ-ONLY structured emission (no tools mounted — extraction never mutates
 *  through a tool turn) on the CHARACTER turn's own row, never a re-resolve. How the request rides the connection's
 *  backend is `@orb/inference`'s choice; the format rides untouched, so no vehicle is asked for. */
export async function extractStructured(deps: RpgRoundsDeps, ctx: ExtractCtx): Promise<string> {
  return await runStructuredChat(deps.executor, {
    connection: ctx.conn,
    chatId: ctx.chatId,
    systemPrompt: ctx.systemPrompt,
    userPrompt: ctx.userPrompt,
    responseFormat: { name: EXTRACTION_SCHEMA_NAME, schema: ctx.schema },
    params: await stateRoundIntent(deps, ctx.chatId),
    signal: ctx.signal,
  });
}

export function withGenerationObservation(
  deps: RpgRoundsDeps,
  parent: Parameters<RpgRoundsDeps["rpgChatOps"]["beginGenerationObservation"]>[0],
): RpgRoundsDeps {
  const onObservedResult = deps.rpgChatOps.beginGenerationObservation(parent);
  return { ...deps, executor: { runChatTurn: (request) => deps.executor.runChatTurn({ ...request, onObservedResult }) } };
}

/** A send on the room's chat connection outside the turn carries the window the turn sends: on a route whose request
 *  sets it (Ollama's native `num_ctx`), the room preset's Max context, read through chat's one ladder. */
export async function roomWindowed(deps: RpgRoundsDeps, chatId: ChatId, conn: Resolved<"chat">): Promise<Resolved<"chat">> {
  return withPresetWindow(conn, (await deps.rpgChatOps.resolveChatPresetParams(chatId)).maxContextTokens);
}

/** The FUNDER's chat connection, resolved the way the turn resolves its own (chat's `resolveChatFor`: the same
 *  connection service, under the same real principal). A turn is funded by the room host whoever sends it
 *  (`resolveTurnIdentity`), and the state round rides that turn's connection, so this is the connection a
 *  delivery verdict describes. `null` on a `no-connection` / requirement refusal; anything else (a DB fault)
 *  RETHROWS. */
export async function resolveFunderChat(deps: RpgRoundsDeps, funderUserId: ConsentingHostId): Promise<Resolved<"chat"> | null> {
  const funder = await deps.resolveHostPrincipal(funderUserId);
  try {
    // The delivery and fit verdicts read under no request signal yet, so nothing above can cancel this resolve; it
    // keeps its own deadline.
    return (await deps.connection.resolve({ task: "chat", principal: funder, signal: new AbortController().signal, reach: "full" }))
      .resolved as Resolved<"chat">;
  } catch (err) {
    if (isResolveRefusal(err)) {
      return null;
    }
    throw err;
  }
}
