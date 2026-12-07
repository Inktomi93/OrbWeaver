// `presetCarriageOf` — what a preset's controls can do on a connection, for the preset screen. Each offered route runs
// `presetAxesOf`, the same planners and conflict rows a sent turn runs, and each control is carried on a route when the
// route's folded capability states it, the axis that carries it is not refused there, and, for a sampler, the route's
// sampling plan spells it. Each route composes the params a turn on the connection carries (`statedOnConnection`). A
// control is carried on the connection when any offered route carries it, because the selector sends a turn to the
// first route in row order that carries all it states (`carriesWhole`); its offer is that route's. A control no route carries
// is refused with the addressed route's cause, and the screen omits it (D68).

import type { AxesCarriage, AxisCarriage, CachePolicyContext, ComposeAxis, GenerationCapability, SamplerKnob } from "@orb/contracts/inference";
import type { CapabilityKnob, ControlCarriage, PresetCarriage, UserIntent } from "@orb/contracts/preset";
import { byCapabilityKnob, carrierOf, controlOfferOf, isSamplerControl, statesKnob } from "@orb/contracts/preset";
import type { AxisReport, PresetAxesReport } from "../contract/compose.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationOf, routesOf, statedOnConnection } from "../contract/resolved.ts";
import { presetAxesOf } from "./compose.ts";
import { knobCarriageOf } from "./sampling.ts";

/** One route and the axes a preset composes to on it. */
interface RouteAxes {
  readonly generation: GenerationCapability;
  readonly report: PresetAxesReport;
}

/** The wire's answer for one axis: the planner's own reasons stay on the server. */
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

/** Does the route's composed sampling plan spell this sampler? A turn that did not compose has no plan to spell it. */
function samplerRides({ samplingPlan }: PresetAxesReport, knob: SamplerKnob): boolean {
  return samplingPlan !== null && !("dropped" in knobCarriageOf(samplingPlan.plan, samplingPlan.values, knob));
}

/** One control on one route. */
function controlOnRoute(knob: CapabilityKnob, { generation, report }: RouteAxes): ControlCarriage {
  const offer = statesKnob(generation, knob) ? controlOfferOf(generation, knob) : undefined;
  if (offer === undefined) {
    return { status: "refused", code: "model-unstated" };
  }
  const carrier = carrierOf(knob);
  if (carrier !== "capability") {
    const { status } = report[carrier];
    if (status === "refused") {
      return { status: "refused", code: "axis-refused" };
    }
    if (status === "blocked") {
      return { status: "refused", code: "axis-blocked" };
    }
  }
  if (isSamplerControl(knob) && !samplerRides(report, knob)) {
    return { status: "refused", code: "route-drops" };
  }
  return { status: "carried", offer };
}

/** One control on the connection: the first route in row order that carries it, else the addressed route's refusal. */
function controlOnConnection(knob: CapabilityKnob, routes: readonly [RouteAxes, ...RouteAxes[]]): ControlCarriage {
  const [addressed, ...rest] = routes;
  const first = controlOnRoute(knob, addressed);
  return [first, ...rest.map((route) => controlOnRoute(knob, route))].find((verdict) => verdict.status === "carried") ?? first;
}

/** The axes a preset composes to on one route, from the params a turn on the connection carries there. */
function axesOn(route: Resolved, intent: UserIntent, cacheContext: CachePolicyContext): RouteAxes {
  // `statedOnConnection` read every route's generation capability already, so this read never refuses.
  return { generation: generationOf(route), report: presetAxesOf(route, intent, cacheContext) };
}

/** The preset screen's read of a connection: each axis on the addressed route, and every model control carried or
 *  refused across the offered routes. */
export function presetCarriageOf(connection: Resolved, params: UserIntent, cacheContext: CachePolicyContext): PresetCarriage {
  const intent = statedOnConnection(params, connection);
  const [first, ...rest] = routesOf(connection);
  const addressed = axesOn(first, intent, cacheContext);
  const routes: readonly [RouteAxes, ...RouteAxes[]] = [addressed, ...rest.map((route) => axesOn(route, intent, cacheContext))];
  return { axes: axesCarriageOf(addressed.report), controls: byCapabilityKnob((knob) => controlOnConnection(knob, routes)) };
}
