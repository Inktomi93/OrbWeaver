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
import { buildStructuredRoundTools } from "#src/domain/rpg/substrate/extraction-prompt.ts";
import { fallbackStateRound, primaryStateRound, toolRoundRoute } from "#src/domain/rpg/substrate/readonly-axis.ts";
import { buildRunExtraction } from "./extraction.ts";
import { buildExtractionUserPrompt, cheapRoundTools, resolveExtractionRefs, toolRoundSystem, toolRoundUserPrompt } from "./prompts.ts";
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
import { foldRoundCalls, runStructuredStateRound, structuredRound, structuredShapes, withInventoryAudit } from "./structured.ts";

function failedToolRoundDelta(
  err: unknown,
  round: { readonly chatId: ChatId; readonly conn: Resolved<"chat">; readonly signal: AbortSignal; readonly logger: Logger },
): RpgStateDelta {
  if (err instanceof GenerationObservationPersistenceError) {
    throw err;
  }
  const { chatId, conn, signal, logger } = round;
  if (isCancelled(signal)) {
    logCancelled({ logger, chatId, model: conn.model, api: conn.api, vehicle: "cheap tool round", preflight: false });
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
    // The round is built on the route it is sent on, which its params and forced tools can move off the turn
    // connection's first route; every read below is that route's.
    const route = toolRoundRoute(turnConnection.connection, params);
    const conn = route.connection;
    // No forced round on that route: the shared-plane proof lets it ride the SAME structured extraction (which
    // runs its own pre-flight cancel check, so the degrade inherits cancellation identically).
    if (!route.forcedRound) {
      return buildRunExtraction(deps)(input);
    }
    // CANCELLED BEFORE THE CALL — no ref resolve, no model call, no spend (the structured arm's posture).
    if (isCancelled(signal)) {
      logCancelled({ logger: deps.logger, chatId, model: conn.model, api: conn.api, vehicle: "cheap tool round", preflight: true });
      return empty;
    }
    const { refs, playerDisplayName, config } = await resolveExtractionRefs(deps, chatId, baseState, reconcile);
    // The turn's CAPTURED prose view — see `buildRunExtraction`'s note (no live re-resolve post-commit).
    const prose = turnConnection.prose;
    const inputs: PromptInputs = { config, refs, playerDisplayName, reconcile, prose };
    const userPrompt = buildExtractionUserPrompt(turnConnection.transcript, baseState, config, prose);
    const history = [{ role: "user" as const, content: [{ type: "text" as const, text: toolRoundUserPrompt(userPrompt, prose) }] }];
    const roundTools = buildStructuredRoundTools(refs, config, prose);
    const wireTools = roundTools.union;
    const shapes = structuredShapes(conn, refs, roundTools, params);
    const primary = primaryStateRound(config.stateCaptureVehicle, shapes.plans);
    if (primary !== null) {
      const structured = structuredRound(primary, shapes.sends(primary), roundTools[primary], { lead: toolRoundSystem(inputs), prose });
      return await runStructuredStateRound(deps, { input, refs, round: structured, userPrompt, priorCalls: [] });
    }
    warnIfStructuredUnavailable({ logger: deps.logger, chatId, model: conn.model, api: conn.api, vehicle: config.stateCaptureVehicle });
    const round: ForcedToolRoundInput = {
      route,
      // The wire-capture correlation key (see `ExtractCtx.chatId`): without it the one round that writes the state
      // records anonymously in `/api/_debug/wire/captures?chatId=`.
      chatId,
      systemPrompt: toolRoundSystem(inputs),
      history,
      tools: cheapRoundTools(route, wireTools),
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
    deps.trace?.({ phase: "tool", chatId, turnId, vehicle: "cheap tool round", calls: recordToolCalls(calls) });
    const fallback = fallbackStateRound(calls, shapes.plans);
    if (fallback !== null) {
      logStructuredFallback({
        logger: deps.logger,
        chatId,
        model: conn.model,
        api: conn.api,
        shape: fallback,
        calls: calls.length,
        event: "rpg.toolround.structured_fallback",
      });
      const structured = structuredRound(fallback, shapes.sends(fallback), roundTools[fallback], { lead: toolRoundSystem(inputs), prose });
      return await runStructuredStateRound(deps, { input, refs, round: structured, userPrompt, priorCalls: calls });
    }
    const audited = await withInventoryAudit({ deps, round, prose, wireTools, turnId, baseState, transcript: turnConnection.transcript, calls });
    const delta = await foldRoundCalls(deps, {
      chatId,
      conn,
      baseState,
      refs,
      calls: audited.calls,
      trackerDefs: input.trackerDefs,
      vehicle: "cheap tool round",
    });
    return audited.failure === null ? delta : { ...delta, failure: auditFailure(audited.failure) };
  };
}
