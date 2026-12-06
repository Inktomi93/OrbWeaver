// `presetCarriageOf` — what a preset's controls can do on a connection, for the preset screen. Each offered route runs
// `presetAxesOf`, the same planners and conflict rows a sent turn runs, and each control is carried on a route when the
// route's folded capability states it, the axis that carries it is not refused there, and, for a sampler, the route's
// sampling plan spells it. A control is carried on the connection when any offered route carries it, because the selector
// sends a turn to the first route in row order that composes it; its offer is that route's. A control no route carries
// is refused with the addressed route's cause, and the screen omits it (D68).

import type { AxesCarriage, AxisCarriage, CachePolicyContext, ComposeAxis, SamplerKnob } from "@orb/contracts/inference";
import type { CapabilityKnob, ControlCarriage, PresetCarriage, UserIntent } from "@orb/contracts/preset";
import { byCapabilityKnob, carrierOf, controlOfferOf, isSamplerControl, statedIntent, statesKnob } from "@orb/contracts/preset";
import type { AxisReport, PresetAxesReport } from "../contract/compose.ts";
import type { Resolved } from "../contract/resolved.ts";
import { onRoute } from "../contract/resolved.ts";
import { presetAxesOf } from "./compose.ts";
import { knobCarriageOf } from "./sampling.ts";

/** One route and the axes a preset composes to on it. */
interface RouteAxes {
  readonly route: Resolved;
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
function controlOnRoute(knob: CapabilityKnob, { route, report }: RouteAxes): ControlCarriage {
  if (route.capability.kind !== "generation") {
    return { status: "refused", code: "model-unstated" };
  }
  const generation = route.capability.generation;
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
  if (first.status === "carried") {
    return first;
  }
  for (const route of rest) {
    const verdict = controlOnRoute(knob, route);
    if (verdict.status === "carried") {
      return verdict;
    }
  }
  return first;
}

/** The connection's routes, the addressed one first: every offered route in row order, or the one route it has. */
function routesOf(connection: Resolved): readonly [Resolved, ...Resolved[]] {
  const { routes } = connection;
  if (routes === undefined) {
    return [connection];
  }
  const [first, ...rest] = routes;
  return [onRoute(connection, first), ...rest.map((route) => onRoute(connection, route))];
}

/** The axes a preset composes to on one route, from the params as that route's model states them, as a turn sent there
 *  would read them. */
function axesOn(route: Resolved, params: UserIntent, cacheContext: CachePolicyContext): RouteAxes {
  const intent = route.capability.kind === "generation" ? statedIntent(params, route.capability.generation) : params;
  return { route, report: presetAxesOf(route, intent, cacheContext) };
}

/** The preset screen's read of a connection: each axis on the addressed route, and every model control carried or
 *  refused across the offered routes. */
export function presetCarriageOf(connection: Resolved, params: UserIntent, cacheContext: CachePolicyContext): PresetCarriage {
  const [first, ...rest] = routesOf(connection);
  const addressed = axesOn(first, params, cacheContext);
  const routes: readonly [RouteAxes, ...RouteAxes[]] = [addressed, ...rest.map((route) => axesOn(route, params, cacheContext))];
  return { axes: axesCarriageOf(addressed.report), controls: byCapabilityKnob((knob) => controlOnConnection(knob, routes)) };
}
