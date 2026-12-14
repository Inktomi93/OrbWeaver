// `presetCarriageOf` — what a preset's controls can do on a connection, for the preset screen. Each offered route runs
// `presetAxesOf`, the same planners and conflict rows a sent turn runs, and each control is carried on a route when the
// route's folded capability states it, the axis that carries it is not refused there, and, for a sampler, the route's
// sampling plan spells it. Each route composes the params a turn on the connection carries (`statedOnConnection`). A
// control is carried on the connection when any offered route carries it, because the selector sends a turn to the
// first route in row order that carries all it states (`carriesWhole`); its offer is that route's. A control no route carries
// is refused with the addressed route's cause, and the screen omits it (D68).

import type { AxesCarriage, AxisCarriage, CachePolicyContext, ComposeAxis, GenerationCapability, SamplerKnob } from "@orb/contracts/inference";
import { COMPOSE_AXES, SAMPLER_MEANINGS } from "@orb/contracts/inference";
import type { CapabilityKnob, ControlCarriage, ControlOffer, PresetCarriage, SamplerServerOffer, UserIntent } from "@orb/contracts/preset";
import { byCapabilityKnob, controlOfferOf, isSamplerControl, statesKnob } from "@orb/contracts/preset";
import type { AxisRefusalNote, AxisReport, PresetAxesReport } from "../contract/compose.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationOf, routesOf, statedOnConnection } from "../contract/resolved.ts";
import { presetAxesOf } from "./compose.ts";
import { carrierOf } from "./controls.ts";
import { knobRides, samplerKeysOf } from "./sampling.ts";
import { slopWithoutNames, wordRowOf } from "./words.ts";

// One route and the axes a preset composes to on it.
interface RouteAxes {
  readonly route: Resolved;
  readonly generation: GenerationCapability;
  readonly report: PresetAxesReport;
}

// How the route's server takes a range sampler: the key it rides under first, where its slider's useful span sits, and
// whether it spells "the whole context" where the knob means one.
function samplerServerOf(knob: SamplerKnob, { route, generation }: Pick<RouteAxes, "route" | "generation">): SamplerServerOffer {
  const [sentAs] = samplerKeysOf(route.features, knob);
  const spelling = generation.samplerSpellings?.[knob];
  const wholeContext = SAMPLER_MEANINGS[knob].special?.wholeContext !== undefined && spelling?.special?.wholeContext !== undefined;
  return {
    sentAs,
    route: { wire: route.route.wire, api: route.route.api, path: route.route.path },
    ...(spelling?.suggested === undefined ? {} : { suggested: spelling.suggested }),
    ...(wholeContext ? { wholeContext: true } : {}),
  };
}

// A range sampler's offer on the user's own server names that server's spelling, which the user may restate; a hosted
// vendor's spelling is its row's, so its offer is as the capability states it.
function withServer(knob: CapabilityKnob, offer: ControlOffer, axes: RouteAxes): ControlOffer {
  const ownServer = axes.route.provider.auth === "endpoint";
  return ownServer && offer.kind === "range" && isSamplerControl(knob) ? { ...offer, server: samplerServerOf(knob, axes) } : offer;
}

// The wire's answer for one axis: the planner's own reasons stay on the server.
function axisCarriageOf<A extends ComposeAxis>(report: AxisReport<A>): AxisCarriage<A> {
  return report.status === "refused" ? { status: "refused", codes: report.codes } : report;
}

function axesCarriageOf(report: PresetAxesReport): AxesCarriage {
  return {
    turns: axisCarriageOf(report.turns),
    reasoning: axisCarriageOf(report.reasoning),
    structured: axisCarriageOf(report.structured),
    tools: axisCarriageOf(report.tools),
    sampling: axisCarriageOf(report.sampling),
    cache: axisCarriageOf(report.cache),
  };
}

// Each refused axis with its planner's reasons, for the operator's log.
function refusalNotesOf(report: PresetAxesReport): readonly AxisRefusalNote[] {
  return COMPOSE_AXES.flatMap((axis) => {
    const answer = report[axis];
    return answer.status === "refused" ? [{ axis, codes: answer.codes, reasons: answer.reasons }] : [];
  });
}

// Does the route's composed sampling plan spell this sampler? A turn that did not compose has no plan to spell it.
function samplerRides({ samplingPlan }: PresetAxesReport, knob: SamplerKnob): boolean {
  return samplingPlan !== null && knobRides(samplingPlan, knob);
}

// One control on one route.
function controlOnRoute(knob: CapabilityKnob, axes: RouteAxes): ControlCarriage {
  const { generation, report } = axes;
  const offer = statesKnob(generation, knob) ? controlOfferOf(generation, knob) : undefined;
  if (offer === undefined) {
    return { status: "refused", code: "model-unstated" };
  }
  const carrier = carrierOf(knob);
  if (carrier !== "capability") {
    const { status } = report[carrier];
    switch (status) {
      case "refused":
        return { status: "refused", code: "axis-refused" };
      case "blocked":
        return { status: "refused", code: "axis-blocked" };
      case "carried":
        break;
      default:
        return status satisfies never;
    }
  }
  if (isSamplerControl(knob) && !samplerRides(report, knob)) {
    return { status: "refused", code: "route-drops" };
  }
  return { status: "carried", offer: withServer(knob, offer, axes) };
}

// One control on the connection: the first route in row order that carries it, else the addressed route's refusal.
function controlOnConnection(knob: CapabilityKnob, routes: readonly [RouteAxes, ...RouteAxes[]]): ControlCarriage {
  const [addressed, ...rest] = routes;
  const first = controlOnRoute(knob, addressed);
  return [first, ...rest.map((route) => controlOnRoute(knob, route))].find((verdict) => verdict.status === "carried") ?? first;
}

// The axes a preset composes to on one route, from the params a turn on the connection carries there. A preset states no
// names, so the slop list a turn would push down itself is named as needing them rather than as a knob the route drops.
function axesOn(route: Resolved, intent: UserIntent, cacheContext: CachePolicyContext, heldLists: ReadonlySet<string>): RouteAxes {
  const slop = slopWithoutNames(intent, wordRowOf(route, undefined), heldLists);
  const report = presetAxesOf(route, slop.knobs, cacheContext);
  // `statedOnConnection` read every route's generation capability already, so this read never refuses.
  return { route, generation: generationOf(route), report: { ...report, warnings: [...slop.warnings, ...report.warnings] } };
}

/** The preset screen's read of a connection: each axis on the addressed route, every model control carried or refused
 *  across the offered routes, and the warnings the addressed route's turn names. `refused` holds the planner's reasons
 *  for each refused axis there; they never cross the wire, so the caller logs them. `heldLists` is which of the preset's
 *  list names the owner's library holds, so a missing slop list is named as a turn names it. */
export function presetCarriageOf(
  connection: Resolved,
  params: UserIntent,
  cacheContext: CachePolicyContext,
  heldLists: ReadonlySet<string>,
): { readonly carriage: PresetCarriage; readonly refused: readonly AxisRefusalNote[] } {
  const intent = statedOnConnection(params, connection);
  const [first, ...rest] = routesOf(connection);
  const addressed = axesOn(first, intent, cacheContext, heldLists);
  const routes: readonly [RouteAxes, ...RouteAxes[]] = [addressed, ...rest.map((route) => axesOn(route, intent, cacheContext, heldLists))];
  return {
    carriage: {
      axes: axesCarriageOf(addressed.report),
      controls: byCapabilityKnob((knob) => controlOnConnection(knob, routes)),
      warnings: addressed.report.warnings,
      ...(connection.serverParams === undefined ? {} : { serverParams: connection.serverParams }),
    },
    refused: refusalNotesOf(addressed.report),
  };
}
