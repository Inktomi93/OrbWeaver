// The READ-side delivery verdicts (the readonly-trackers pill, the fold guard) and the state-round fit check, both
// over the room funder's chat connection. A member's read only resolves that connection's capability and sends no
// request on it, so it spends nothing of a host's account, a disabled host's included.

import { rpgExtractionSchema } from "@orb/contracts/rpg";
import type { Resolved, WordFreeIntent } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { createRpgRoundsContext } from "#src/domain/rpg/context.ts";
import type { PromptInputs, RpgRoundsAssemblyDeps } from "#src/domain/rpg/contract/rounds.ts";
import type { RpgContext } from "#src/domain/rpg/contract/service.ts";
import { findGameByChat } from "#src/domain/rpg/persistence/games.ts";
import { constrainExtractionSchema } from "#src/domain/rpg/substrate/extraction.ts";
import { buildStructuredRoundTools } from "#src/domain/rpg/substrate/extraction-prompt.ts";
import {
  deriveTrackersReadOnly,
  hasStructuredWriter,
  primaryStateRound,
  silencesProseOnFold,
  structuredVehicleUnavailable,
  toolRoundRoute,
} from "#src/domain/rpg/substrate/readonly-axis.ts";
import { stateRoundNeededTokens } from "#src/domain/rpg/substrate/state-round-fit.ts";
import { buildExtractionUserPrompt, cheapRoundTools, extractionSystem, resolveExtractionRefs, toolRoundSystem, toolRoundUserPrompt } from "./prompts.ts";
import { resolveFunderChat, roomWindowed, stateParamsOf, stateRoundIntent, stateRoundWindowOf } from "./round-connection.ts";
import { structuredRound, structuredShapes } from "./structured.ts";

/** Build the honest-arms `resolveStateDelivery` op (§4.6 — the READ-side CP pill + the D112 fold guard): resolve
 *  the ROOM's chat connection capability ONCE (via `resolveChat` — the SAME per-chat-routing verb a turn resolves
 *  through, NOT the host's global `resolveRole` default) and read BOTH delivery verdicts off it:
 *  `trackersReadOnly` (the rpg-owned `deriveTrackersReadOnly` mode→writer mapping) and `foldGuarded`
 *  (`silencesProseOnFold`, asked of the route a folded turn is sent on — a wire that goes mute under tool attachment
 *  must not be handed the fold's terminal tools). rpg gets CAPABILITY FACTS, never the credential/source they were derived from.
 *  A game with no host, or an unresolvable connection (a `resolveChat` that THROWS a connection-resolution
 *  error — incoherent (api,source) or the agent-sdk model-heal fail-loud), is readonly AND fold-guarded by
 *  construction (never assume a write path; a READ degrades to read-only trackers, never a 500).
 *  This mirrors the flush's F2 gate so the pill and the actual round-eligibility agree. */
export function buildResolveStateDelivery(input: RpgRoundsAssemblyDeps): RpgContext["resolveStateDelivery"] {
  const deps = createRpgRoundsContext(input);
  // Nothing resolved ⇒ no model write path AND no fold — the fail-closed verdict every degraded arm returns.
  const closed = { trackersReadOnly: true, foldGuarded: true, canPopulate: false, structuredUnavailable: false };
  return async (chatId, funderUserId, voice) => {
    const game = await findGameByChat(deps.db, chatId);
    if (game === undefined || funderUserId === null) {
      return closed; // no game, or no host to fund a turn — a defensive readonly is harmless
    }
    // A `no-connection` / requirement refusal is READONLY BY CONSTRUCTION — the same contract as the
    // missing-game/missing-host arm above.
    const conn = await resolveFunderChat(deps, funderUserId);
    if (conn === null) {
      return closed;
    }
    const params = await stateParamsOf(deps, chatId, conn, voice);
    return {
      trackersReadOnly: deriveTrackersReadOnly(game.config.extractionMode, conn, params),
      foldGuarded: silencesProseOnFold(params.turn),
      canPopulate: hasStructuredWriter(conn, params.round),
      structuredUnavailable: structuredVehicleUnavailable(game.config.stateCaptureVehicle, conn, params.round),
    };
  };
}

/** Build the `resolveStateParams` op: the params the flush asks a state write's route with. */
export function buildResolveStateParams(input: RpgRoundsAssemblyDeps): RpgContext["resolveStateParams"] {
  const deps = createRpgRoundsContext(input);
  return async (chatId, turn) => ({ round: await stateRoundIntent(deps, chatId), turn });
}

/** Which request a state round prices: the structured extraction, the in-turn cheap tool round, or the host resync's tool round. */
const STATE_ROUND_VEHICLES = ["extraction", "cheap-tools", "resync-tools"] as const;
type StateRoundVehicle = (typeof STATE_ROUND_VEHICLES)[number];

/**
 * The text the state round's first request carries on `conn`: its system prompt, its user prompt, and its tool or
 * schema payload. The caller supplies its dispatcher's choice: API support alone does not select the resync
 * vehicle. Only the dedicated in-turn round (`cheap-tools`) sends the tool cue and the tool examples; the host
 * resync (`resync-tools`) sends neither. The same builders produce the priced and sent payloads.
 */
export function stateRoundRequestText(
  conn: Resolved<"chat">,
  inputs: PromptInputs,
  userPrompt: string,
  { vehicle, params }: { readonly vehicle: StateRoundVehicle; readonly params: WordFreeIntent },
): readonly string[] {
  const { refs, config, prose } = inputs;
  if (vehicle === "extraction") {
    return [extractionSystem(inputs), userPrompt, JSON.stringify(constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), refs))];
  }
  const roundTools = buildStructuredRoundTools(refs, config, prose);
  const wireTools = roundTools.union;
  const shapes = structuredShapes(conn, refs, roundTools, params);
  const primary = primaryStateRound(config.stateCaptureVehicle, shapes.plans);
  if (primary !== null) {
    const round = structuredRound(primary, shapes.sends(primary), roundTools[primary], { lead: toolRoundSystem(inputs), prose });
    return [round.systemPrompt, userPrompt, JSON.stringify(round.send.format.schema)];
  }
  return vehicle === "cheap-tools"
    ? [toolRoundSystem(inputs), toolRoundUserPrompt(userPrompt, prose), JSON.stringify(cheapRoundTools(toolRoundRoute(conn, params), wireTools))]
    : [toolRoundSystem(inputs), userPrompt, JSON.stringify(wireTools)];
}

/** Build the `resolveStateRoundFit` op: price the round a turn would run on the funder's connection over `baseState`
 *  and the room's own prompt, against that connection's window. The story slice and the latest beat vary per turn and
 *  are left out, so an overflow here is one every turn pays. The window is never raised behind the host's back
 *  (owner ruling); the verdict names the connection whose setting fixes it. */
export function buildResolveStateRoundFit(input: RpgRoundsAssemblyDeps): RpgContext["resolveStateRoundFit"] {
  const deps = createRpgRoundsContext(input);
  return async (chatId, funderUserId, baseState) => {
    const conn = await resolveFunderChat(deps, funderUserId);
    if (conn === null) {
      return null;
    }
    const { refs, playerDisplayName, config } = await resolveExtractionRefs(deps, chatId, baseState, false);
    // A read has no turn to capture prose from, so this walks the ladder the next turn will (GM redirect, then the
    // preset). It differs from the turn's captured bag only in user-homed slots, and every slot the round reads is
    // preset-homed (`RPG_PROSE_SLOTS`), so the bytes priced are the bytes the round sends.
    const prose = await deps.rpgChatOps.resolveChatPresetProse(chatId);
    const inputs: PromptInputs = { config, refs, playerDisplayName, reconcile: false, prose };
    const userPrompt = buildExtractionUserPrompt([], baseState, config, prose);
    const sent = await roomWindowed(deps, chatId, conn);
    const params = await stateRoundIntent(deps, chatId);
    const toolRound = toolRoundRoute(sent, params).forcedRound;
    const windowTokens = stateRoundWindowOf(sent, {
      toolRound,
      params,
      extractionSchema: constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), refs),
    });
    return stateRoundNeededTokens(stateRoundRequestText(sent, inputs, userPrompt, { vehicle: toolRound ? "cheap-tools" : "extraction", params })) > windowTokens
      ? { connectionId: conn.connectionId, windowTokens }
      : null;
  };
}
