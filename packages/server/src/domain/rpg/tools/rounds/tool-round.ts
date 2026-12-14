// The cheap state round (`runToolRound`): one forced tool round, or the structured round a game prefers, on the
// character turn's already-resolved connection.

import type { RpgToolCall } from "@orb/contracts/rpg";
import type { ForcedToolRoundInput, Resolved } from "@orb/inference";
import { GenerationObservationPersistenceError, toForcedToolRoundRequest } from "@orb/inference";
import type { ChatId } from "@orb/kit/ids";
import type { Logger } from "#foundation/observability";
import { createRpgRoundsContext } from "#src/domain/rpg/context.ts";
import type { PromptInputs, RpgRoundsAssemblyDeps } from "#src/domain/rpg/contract/rounds.ts";
import type { RpgRunToolRound, RpgStateDelta } from "#src/domain/rpg/contract/service.ts";
import { recordToolCalls } from "#src/domain/rpg/substrate/extraction.ts";
import { EXTRACTION_VEHICLE, runExtractionRequest } from "./extraction.ts";
import { buildExtractionUserPrompt, resolveExtractionRefs } from "./prompts.ts";
import { stateRoundIntent, withGenerationObservation } from "./round-connection.ts";
import {
  auditFailure,
  isCancelled,
  logCancelled,
  logStructuredFallback,
  logToolRoundUsage,
  roundFailure,
  truncatedRoundFailure,
  warnIfStructuredUnavailable,
} from "./round-log.ts";
import type { StateRoundRequest } from "./state-round-request.ts";
import { stateRoundRequest } from "./state-round-request.ts";
import { foldRoundCalls, runStructuredStateRound, STRUCTURED_ROUND_VEHICLE, withInventoryAudit } from "./structured.ts";

const TOOL_ROUND_VEHICLE = "cheap tool round";

// The name each vehicle's log lines carry.
const ROUND_VEHICLE = {
  extraction: EXTRACTION_VEHICLE,
  structured: STRUCTURED_ROUND_VEHICLE,
  tools: TOOL_ROUND_VEHICLE,
} as const satisfies Record<StateRoundRequest["vehicle"], string>;

function failedToolRoundDelta(
  err: unknown,
  round: { readonly chatId: ChatId; readonly conn: Resolved<"chat">; readonly signal: AbortSignal; readonly logger: Logger },
): RpgStateDelta {
  if (err instanceof GenerationObservationPersistenceError) {
    throw err;
  }
  const { chatId, conn, signal, logger } = round;
  if (isCancelled(signal)) {
    logCancelled({ logger, chatId, model: conn.model, api: conn.api, vehicle: TOOL_ROUND_VEHICLE, preflight: false });
    return { statePatch: {}, journal: [] };
  }
  logger.warn({ event: "rpg.toolround.failed", chatId, model: conn.model, api: conn.api, err }, "rpg cheap tool round failed");
  return { statePatch: {}, journal: [], failure: roundFailure(err) };
}

/** The dedicated round shares its resolved route and one observation session across primary, fallback and audit calls.
 * Provider failures are state errors-as-data; durable observation failures cannot degrade or purchase another call. */
export function buildRunToolRound(inputDeps: RpgRoundsAssemblyDeps): RpgRunToolRound {
  const baseDeps = createRpgRoundsContext(inputDeps);
  return async (input) => {
    const deps = withGenerationObservation(baseDeps, {
      chatId: input.chatId,
      turnId: input.turnId,
      sourceMessageId: input.messageId,
      sourceVariantId: input.variantId,
    });
    const { chatId, turnId, baseState, turnConnection, reconcile, signal } = input;
    const empty = { statePatch: {}, journal: [] };
    const params = await stateRoundIntent(deps, chatId);
    const { connection } = turnConnection;
    const resolved = await resolveExtractionRefs(deps, chatId, baseState, reconcile);
    const { refs, playerDisplayName, config } = resolved;
    // The turn's CAPTURED prose view — see `buildRunExtraction`'s note (no live re-resolve post-commit).
    const prose = turnConnection.prose;
    const inputs: PromptInputs = { config, refs, playerDisplayName, reconcile, prose };
    const userPrompt = buildExtractionUserPrompt(turnConnection.transcript, baseState, config, prose);
    const request = stateRoundRequest(connection, inputs, userPrompt, { caller: "turn", params });
    // CANCELLED BEFORE THE CALL — no model call, no spend. The check follows the vehicle choice, so its log names the
    // vehicle the round would have run.
    if (isCancelled(signal)) {
      logCancelled({ logger: deps.logger, chatId, model: connection.model, api: connection.api, vehicle: ROUND_VEHICLE[request.vehicle], preflight: true });
      return empty;
    }
    // No forced round on the round's route: the shared-plane proof lets it ride the SAME structured extraction, sent
    // as the request and refs built above.
    if (request.vehicle === "extraction") {
      return await runExtractionRequest(deps, input, resolved, request);
    }
    if (request.vehicle === "structured") {
      return await runStructuredStateRound(deps, { input, refs, round: request.round, userPrompt, priorCalls: [] });
    }
    // The round is built on the route it is sent on, which its params and its tools can move off the turn connection's
    // first route; every read below is that route's.
    const { route } = request;
    const conn = route.connection;
    warnIfStructuredUnavailable({ logger: deps.logger, chatId, model: conn.model, api: conn.api, vehicle: config.stateCaptureVehicle });
    const round: ForcedToolRoundInput = {
      route,
      // The wire-capture correlation key (see `ExtractCtx.chatId`): without it the one round that writes the state
      // records anonymously in `/api/_debug/wire/captures?chatId=`.
      chatId,
      systemPrompt: request.systemPrompt,
      history: [{ role: "user", content: [{ type: "text", text: request.userPrompt }] }],
      signal,
    };
    let calls: readonly RpgToolCall[];
    // failedToolRoundDelta in tool-round.ts logs every non-cancel failure with
    // `logger.warn` at failedToolRoundDelta in tool-round.ts, rethrows a generation-observation failure, and returns the user-visible
    // `failure` text at failedToolRoundDelta in tool-round.ts. Ends if that warn or the `failure` field is removed.
    try {
      const result = await deps.executor.runChatTurn(toForcedToolRoundRequest(round));
      // The round's economics record — §10.1a's claim, made true on the vehicle that had no emitter.
      logToolRoundUsage({ logger: deps.logger, chatId, api: conn.api, pass: "primary", result });
      calls = result.toolCalls ?? [];
      const truncated = truncatedRoundFailure({ logger: deps.logger, chatId, model: conn.model, api: conn.api, pass: "primary", result });
      if (truncated !== null) {
        return { ...empty, failure: roundFailure(truncated) };
      }
    } catch (err) {
      return failedToolRoundDelta(err, { chatId, conn, signal, logger: deps.logger });
    }
    deps.trace?.({ phase: "tool", chatId, turnId, vehicle: TOOL_ROUND_VEHICLE, calls: recordToolCalls(calls) });
    const fallback = request.retry(calls);
    if (fallback !== null) {
      logStructuredFallback({
        logger: deps.logger,
        chatId,
        model: conn.model,
        api: conn.api,
        shape: fallback.shape,
        calls: calls.length,
        event: "rpg.toolround.structured_fallback",
      });
      return await runStructuredStateRound(deps, { input, refs, round: fallback.round, userPrompt, priorCalls: calls });
    }
    const audited = await withInventoryAudit({
      deps,
      round,
      asked: { conn: connection, params },
      prose,
      turnId,
      baseState,
      transcript: turnConnection.transcript,
      calls,
    });
    const delta = await foldRoundCalls(deps, {
      chatId,
      conn,
      baseState,
      refs,
      calls: audited.calls,
      trackerDefs: input.trackerDefs,
      vehicle: TOOL_ROUND_VEHICLE,
    });
    return audited.failure === null ? delta : { ...delta, failure: auditFailure(audited.failure) };
  };
}
