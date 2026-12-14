// The one choice of a state round's vehicle and the request it sends: the in-turn round, the host's resync and the fit
// check that prices both read it, so the request priced is the request sent.
//
// Route first (owner ruling): the connection decides the route, so the round's route is asked before its tools exist,
// and its forced round gates the tool vehicle. The tool list derives from that route (`cheapRoundTools` reads its
// features), and the round then asks with exactly the list it sends, which the request reads back off the route: a
// list the route refuses as written (a strict-tool ceiling) sends the extraction instead.

import type { RpgStateRoundTool, RpgStructuredRoundShape, RpgToolCall } from "@orb/contracts/rpg";
import { rpgExtractionSchema } from "@orb/contracts/rpg";
import type { Resolved, StructuredRoundSend, ToolListing, TurnRoute, WordFreeIntent } from "@orb/inference";
import { generationOf, turnRouteOf } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import type { PromptInputs, StructuredRound } from "#src/domain/rpg/contract/rounds.ts";
import { constrainExtractionSchema } from "#src/domain/rpg/substrate/extraction.ts";
import { buildStructuredRoundTools } from "#src/domain/rpg/substrate/extraction-prompt.ts";
import { fallbackStateRound, primaryStateRound, toolRoundRoute } from "#src/domain/rpg/substrate/readonly-axis.ts";
import { cheapRoundTools, extractionSystem, toolRoundSystem, toolRoundUserPrompt } from "./prompts.ts";
import { extractionSend } from "./round-connection.ts";
import { structuredRound, structuredShapes } from "./structured.ts";

/** Who runs the round: the in-turn round sends the tool cue and the tool examples; the host's resync sends neither. */
export type StateRoundCaller = "turn" | "resync";

/** The round's request, by vehicle. */
export type StateRoundRequest =
  /** The route carries no forced tool round: the structured extraction under the projected schema. */
  | { readonly vehicle: "extraction"; readonly systemPrompt: string; readonly userPrompt: string; readonly send: StructuredRoundSend }
  /** The game's capture vehicle takes a structured round first. */
  | { readonly vehicle: "structured"; readonly round: StructuredRound; readonly userPrompt: string }
  | {
      readonly vehicle: "tools";
      /** The route the round is sent on, asked with the tools the round sends. */
      readonly route: TurnRoute<"chat", readonly RpgStateRoundTool[], readonly [], "forced-round">;
      readonly systemPrompt: string;
      readonly userPrompt: string;
      /** The structured retry after a round whose `required` went out as `auto` and came back with `calls` unusable,
       *  or `null` when none is owed. */
      readonly retry: (calls: readonly RpgToolCall[]) => StructuredRetry | null;
    };

export interface StructuredRetry {
  readonly shape: RpgStructuredRoundShape;
  readonly round: StructuredRound;
}

/** Choose the state round's vehicle on `conn` under the round's own `params` and build the request it sends. */
export function stateRoundRequest(
  conn: Resolved<"chat">,
  inputs: PromptInputs,
  userPrompt: string,
  { caller, params }: { readonly caller: StateRoundCaller; readonly params: WordFreeIntent },
): StateRoundRequest {
  const { refs, config, prose } = inputs;
  const extraction = (): StateRoundRequest => ({
    vehicle: "extraction",
    systemPrompt: extractionSystem(inputs),
    userPrompt,
    send: extractionSend(conn, params, constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), refs)),
  });
  const opened = toolRoundRoute(conn, params);
  if (!opened.forcedRound) {
    return extraction();
  }
  const roundTools = buildStructuredRoundTools(refs, config, prose);
  const tools = caller === "turn" ? cheapRoundTools(opened, roundTools.union) : roundTools.union;
  const route = toolRoundRoute(conn, params, tools);
  const shapes = structuredShapes(route, refs, roundTools, params);
  const lead = { lead: toolRoundSystem(inputs), prose };
  const build = (shape: RpgStructuredRoundShape): StructuredRound => structuredRound(shape, shapes.sends(shape), roundTools[shape], lead);
  const primary = primaryStateRound(config.stateCaptureVehicle, shapes.plans);
  if (primary !== null) {
    return { vehicle: "structured", round: build(primary), userPrompt };
  }
  if (!route.forcedRound) {
    return extraction();
  }
  return {
    vehicle: "tools",
    route,
    systemPrompt: toolRoundSystem(inputs),
    userPrompt: caller === "turn" ? toolRoundUserPrompt(userPrompt, prose) : userPrompt,
    retry: (calls): StructuredRetry | null => {
      const shape = fallbackStateRound(calls, shapes.plans);
      return shape === null ? null : { shape, round: build(shape) };
    },
  };
}

/** The text a request carries, its system prompt, user prompt and tool or schema payload, as the fit check prices it. */
export function stateRoundRequestText(request: StateRoundRequest): readonly string[] {
  switch (request.vehicle) {
    case "extraction":
      return [request.systemPrompt, request.userPrompt, JSON.stringify(request.send.format.schema)];
    case "structured":
      return [request.round.systemPrompt, request.userPrompt, JSON.stringify(request.round.send.format.schema)];
    case "tools":
      return [request.systemPrompt, request.userPrompt, JSON.stringify(request.route.tools)];
    default:
      return request satisfies never;
  }
}

/** The window of the route the request goes out on, which can differ from the connection's first offered route: the
 *  tool round's, asked with its own tools, or the structured send's under its schema. The round is priced against it. */
export function stateRoundWindowOf(request: StateRoundRequest): number {
  return generationOf(sentRouteOf(request).connection).context.window;
}

function sentRouteOf(request: StateRoundRequest): TurnRoute<"chat", ToolListing, ToolListing> {
  switch (request.vehicle) {
    case "extraction":
      return turnRouteOf(request.send.ask);
    case "structured":
      return turnRouteOf(request.round.send.ask);
    case "tools":
      return request.route;
    default:
      return request satisfies never;
  }
}
