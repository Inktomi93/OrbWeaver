// domain/rpg/substrate/readonly-axis — the honest-arms `trackersReadOnly` derivation (D58).
// PURE (zero I/O): given the resolved delivery MODE and the host connection's model
// capability, decide whether the model has a WRITE PATH for this game's state. The connection RESOLVE + the game
// config read are the composition root's (W1c wires them into the `RpgResolveTrackersReadOnly` injected op); THIS
// is the mode-keyed decision that op delegates to, homed in rpg because the mode→axis mapping is rpg's law.
//
// The axis differs by RESOLVED mode (NO silent mode-downgrade; the knob is the host's
// deliberate lever, never secretly re-routed):
//   • cheap    — needs a route that offers tools (a dedicated TOOL round: parallel state-tool calls, post-commit).
//   • folded   — needs the same (the R1 fold mounts the SAME tools on the character turn; a
//                connection that cannot carry wire `tools[]` on a chat turn falls back to cheap's post-commit
//                round, which needs the identical capability — so ONE verdict covers both delivery shapes).
// (The third mode, a dedicated structured-output round, was DELETED — owner ruling; the structured
// WRITE PATH itself survives as the agent-sdk degrade + the host resync, whose gate is `hasStructuredWriter`.)
// Whether a turn's tools ride, a forced round rides or a route carries a structured payload is inference's answer
// (`turnRouteOf`), asked for the route the selector sends that turn or round on, never the connection's first route;
// this module asks it with each write's own needs, maps the mode onto it and never reads a carrier list itself.
// ABSENT (or an unresolved connection) ⇒ readonly = manual-steering: the model gets NO write path, the host
// hand-edits every plane, and those hand values STILL steer via the gather injection (not inert). A caller warns
// on this verdict; the derivation itself is silent truth.

import type { StructuredVehicle } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type {
  RpgEffectiveDelivery,
  RpgExtractionMode,
  RpgStateCaptureVehicle,
  RpgStateRoundOverflow,
  RpgStructuredRoundShape,
  RpgToolCall,
} from "@orb/contracts/rpg";
import { malformedToolCalls, RPG_TOOL_ROUND_TOOL_NAMES } from "@orb/contracts/rpg";
import type { Resolved, TurnRoute } from "@orb/inference";
import { turnRouteOf } from "@orb/inference";
import type { RpgStateParams, StateRoundPlans } from "../contract/params.ts";

/** The per-mode WRITER-capability predicate. A mapped Record, not a switch — a new `RpgExtractionMode` member
 *  without a row is a tsc error (§5.5 string-union dispatch discipline), so the honest-arms verdict can never
 *  silently inherit another mode's answer. */
const HAS_WRITE_PATH: Readonly<Record<RpgExtractionMode, (conn: Resolved<"chat">, params: RpgStateParams) => boolean>> = {
  cheap: (conn, params) => hasToolWriter(conn, params.round),
  folded: (conn, params) => hasToolWriter(conn, params.round),
};

/** The vehicle a state round never rides: an offered tool the model may decline promises no patch list. The round's
 *  gate and its plan both withhold it, so a row the gate admits is a row the plan can serve. */
export const STATE_ROUND_WITHHELD: readonly StructuredVehicle[] = ["offered-tool"];

/** The route a forced state-tool round with the round's own params is sent on. Its `forcedRound` gates the round, and
 *  the round is built on it. */
export function toolRoundRoute(conn: Resolved<"chat">, roundParams: UserIntent): TurnRoute {
  return turnRouteOf(conn, { params: roundParams, tools: true, forced: true, terminal: false, continues: false });
}

/** The route a structured state write is sent on: a side generation with the round's own params, under
 *  {@link STATE_ROUND_WITHHELD}. `format` is the write's own; a gate asked before the schema exists omits it and learns
 *  whether the route carries a structured payload at all. */
export function structuredRoundRoute(conn: Resolved<"chat">, roundParams: UserIntent, format?: ResponseFormat): TurnRoute {
  return turnRouteOf(conn, {
    params: roundParams,
    posture: "side-gen",
    tools: false,
    terminal: false,
    continues: false,
    structured: { format, withheld: STATE_ROUND_WITHHELD },
  });
}

/** Does this connection have the TOOL-CALL write path: do a forced tool round's tools ride on the route the round is
 *  sent on? The vehicle both delivery modes ride (a fold that cannot ride falls back to the round), and the host
 *  `resyncFromStory` catch-up round's first choice as well: a multi-call tool round asks for one SMALL schema per
 *  plane instead of one 46-optional monolith, which is what the hosted grammar walls are made of. Same fail-closed
 *  contract as the rest of this module. */
export function hasToolWriter(conn: Resolved<"chat"> | null, roundParams: UserIntent): boolean {
  return conn !== null && toolRoundRoute(conn, roundParams).toolsRide;
}

/** Does the route a folded character turn is sent on silence the model's prose once tools ride (D112)? There the fold
 *  would trade the narrative for the state calls, so the fold stands down. */
export function silencesProseOnFold(conn: Resolved<"chat">, turnParams: UserIntent): boolean {
  return !turnRouteOf(conn, { params: turnParams, tools: false, terminal: true, continues: false }).coEmitsProse;
}

/** Derive `trackersReadOnly` (= manual-steering: no model write path) from the resolved mode + connection. A `null`
 *  connection (the host connection couldn't be resolved) is readonly by construction — never assume a write path
 *  exists. */
export function deriveTrackersReadOnly(mode: RpgExtractionMode, conn: Resolved<"chat"> | null, params: RpgStateParams): boolean {
  return conn === null || !HAS_WRITE_PATH[mode](conn, params);
}

/** EFF-3 — derive the room's EFFECTIVE state delivery from the knob + the SAME two verdicts the flush and the
 *  gather already gate on. This is the honest twin of the flush's `foldFallbackReason`: that one reads the
 *  COMPLETED turn's own wire, this one reads the room connection the next turn will resolve to — and for the
 *  `local-engine-fold-guard` arm they are the SAME fact by construction, because the gather's pre-commit mount
 *  decision gates on exactly this `foldGuarded` bit (D112 as amended). So the panel states what the room does,
 *  never a guess at what the model will do.
 *
 *  What it deliberately does NOT claim: `no-terminal-channel`. That arm is only knowable AFTER a turn hands back
 *  a `null` channel (an unbuildable mount / a hook miss) and nothing persists it, so it stays a log-only fact —
 *  a room in that state reads `folded` here and its WARN line is the trail. Surfacing a maybe here would trade
 *  one lie for another. */
export function deriveEffectiveDelivery(
  mode: RpgExtractionMode,
  verdicts: {
    readonly trackersReadOnly: boolean;
    readonly foldGuarded: boolean;
    readonly structuredUnavailable: boolean;
    readonly stateRoundOverflow: RpgStateRoundOverflow | null;
  },
): RpgEffectiveDelivery {
  if (verdicts.trackersReadOnly) {
    // No model write path at all — the flush returns before any vehicle runs (the F2 gate). Neither "Live" nor
    // "one beat behind" is true of a game nothing writes; the read-only pill is the honest label there.
    return { path: "none", fallbackReason: null, structuredUnavailable: false, stateRoundOverflow: null };
  }
  if (mode === "folded" && !verdicts.foldGuarded) {
    return { path: "folded", fallbackReason: null, structuredUnavailable: false, stateRoundOverflow: null };
  }
  // A post-commit round runs: the fold guard, an unhonoured `structured` knob and a window too small for the round
  // are independent facts, all shown.
  return {
    path: "tool-round",
    fallbackReason: mode === "folded" ? "local-engine-fold-guard" : null,
    structuredUnavailable: verdicts.structuredUnavailable,
    stateRoundOverflow: verdicts.stateRoundOverflow,
  };
}

/** Does the game's state-capture knob ask for a structured round this wire cannot give (no structured output)? The
 *  room-level twin of the round's own `rpg.toolround.vehicle_fallback` warn: both read the route a structured write is
 *  sent on, and the patch-list shape carries no optional or union-typed property, so structured output alone decides
 *  it. */
export function structuredVehicleUnavailable(vehicle: RpgStateCaptureVehicle, conn: Resolved<"chat"> | null, roundParams: UserIntent): boolean {
  return vehicle === "structured" && !hasStructuredWriter(conn, roundParams);
}

/** Does this connection have the STRUCTURED-OUTPUT write path: does the route a structured write is sent on carry one?
 *  The gate for the two vehicles that are NOT a per-turn delivery mode and therefore key on capability alone, not on
 *  the host's knob: the host `resyncFromStory` rebuild, and the agent-sdk degrade a tool-vehicle mode falls into when
 *  the wire carries no `tools[]`. Same fail-closed contract as `deriveTrackersReadOnly` — an unresolved connection has
 *  no write path. */
export function hasStructuredWriter(conn: Resolved<"chat"> | null, roundParams: UserIntent): boolean {
  return conn !== null && structuredRoundRoute(conn, roundParams).structured.length > 0;
}

/** The dedicated state round's PRIMARY vehicle: a structured shape, or `null` for the tool round. Per the game's
 *  knob ({@link RpgStateCaptureVehicle}): `tools` never leaves tools; `structured` takes whichever shape fits;
 *  `auto` takes the structured round only where the round's `required` would go out as `auto` AND the round's
 *  tools fit verbatim (the union shape). A row whose grammar needs the flattened patch list keeps its tool round
 *  under `auto`, and reaches the patch list only through {@link fallbackStateRound} or an explicit `structured`. */
export function primaryStateRound(vehicle: RpgStateCaptureVehicle, plans: StateRoundPlans): RpgStructuredRoundShape | null {
  if (vehicle === "tools") {
    return null;
  }
  if (vehicle === "structured") {
    return plans.structuredShape();
  }
  return !plans.toolRoundForced && plans.structuredShape() === "union" ? "union" : null;
}

/** A call the fold can use: a state tool (or `no_changes`) whose args parse. An invented tool name is not one. */
function isUsableCall(call: RpgToolCall): boolean {
  return (RPG_TOOL_ROUND_TOOL_NAMES as readonly string[]).includes(call.name) && malformedToolCalls([call]).length === 0;
}

/** The structured RETRY after a tool round, or `null`: only where the round's `required` went out as `auto` and it
 *  came back with no usable call — none, only malformed ones, or only names that are not state tools — so state
 *  capture would otherwise hang on a model that chose not to call. Never after a real `no_changes`: that is the
 *  model answering, not ignoring. */
export function fallbackStateRound(calls: readonly RpgToolCall[], plans: StateRoundPlans): RpgStructuredRoundShape | null {
  if (plans.toolRoundForced || calls.some(isUsableCall)) {
    return null;
  }
  return plans.structuredShape();
}
