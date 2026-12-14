// The READ-side delivery verdicts (the readonly-trackers pill, the fold guard) and the state-round fit check, both
// over the room funder's chat connection. A member's read only resolves that connection's capability and sends no
// request on it, so it spends nothing of a host's account, a disabled host's included.

import { createRpgRoundsContext } from "#src/domain/rpg/context.ts";
import type { PromptInputs, RpgRoundsAssemblyDeps } from "#src/domain/rpg/contract/rounds.ts";
import type { RpgContext } from "#src/domain/rpg/contract/service.ts";
import { findGameByChat } from "#src/domain/rpg/persistence/games.ts";
import {
  deriveTrackersReadOnly,
  hasStructuredWriter,
  silencesProseOnFold,
  structuredVehicleUnavailable,
  withholdsFold,
} from "#src/domain/rpg/substrate/readonly-axis.ts";
import { NEXT_TURN_PREVIEW } from "#src/domain/rpg/substrate/rpg-ops.ts";
import { stateRoundNeededTokens } from "#src/domain/rpg/substrate/state-round-fit.ts";
import { foldTerminalTools } from "./folded.ts";
import { buildExtractionUserPrompt, resolveExtractionRefs } from "./prompts.ts";
import { resolveFunderChat, roomWindowed, stateParamsOf, stateRoundIntent } from "./round-connection.ts";
import { stateRoundRequest, stateRoundRequestText, stateRoundWindowOf } from "./state-round-request.ts";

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
  return async (chatId, funderUserId, voice, signal) => {
    const game = await findGameByChat(deps.db, chatId);
    if (game === undefined || funderUserId === null) {
      return closed; // no game, or no host to fund a turn — a defensive readonly is harmless
    }
    // A `no-connection` / requirement refusal is READONLY BY CONSTRUCTION — the same contract as the
    // missing-game/missing-host arm above.
    const conn = await resolveFunderChat(deps, funderUserId, signal);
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

/** Build the `resolveFoldWithheld` op: does the route a folded turn is sent on refuse the fold's state tools as written,
 *  asked with the list the gather mounts over `baseState`, under the next turn's own ask? A read has no turn to
 *  capture prose from, so the list carries the preset's prose, which changes descriptions and never the tools' count
 *  or schemas. `false` when the connection does not resolve, where the delivery verdicts are already closed. */
export function buildResolveFoldWithheld(input: RpgRoundsAssemblyDeps): RpgContext["resolveFoldWithheld"] {
  const deps = createRpgRoundsContext(input);
  return async (chatId, funderUserId, baseState, signal) => {
    const conn = await resolveFunderChat(deps, funderUserId, signal);
    if (conn === null) {
      return false;
    }
    const prose = await deps.rpgChatOps.resolveChatPresetProse(chatId);
    const terminal = await foldTerminalTools(deps, { chatId, baseState, reconcile: false, prose });
    const { turn } = await stateParamsOf(deps, chatId, conn, NEXT_TURN_PREVIEW);
    return withholdsFold(turn, terminal);
  };
}

/** Build the `resolveStateRoundFit` op: price the round a turn would run on the funder's connection over `baseState`
 *  and the room's own prompt, against that connection's window. The story slice and the latest beat vary per turn and
 *  are left out, so an overflow here is one every turn pays. The window is never raised behind the host's back
 *  (owner ruling); the verdict names the connection whose setting fixes it. */
export function buildResolveStateRoundFit(input: RpgRoundsAssemblyDeps): RpgContext["resolveStateRoundFit"] {
  const deps = createRpgRoundsContext(input);
  return async (chatId, funderUserId, baseState, signal) => {
    const conn = await resolveFunderChat(deps, funderUserId, signal);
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
    const request = stateRoundRequest(sent, inputs, userPrompt, { caller: "turn", params });
    const windowTokens = stateRoundWindowOf(request);
    return stateRoundNeededTokens(stateRoundRequestText(request)) > windowTokens ? { connectionId: conn.connectionId, windowTokens } : null;
  };
}
