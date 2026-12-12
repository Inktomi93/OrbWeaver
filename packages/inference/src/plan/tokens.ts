// `planTokenCount` — the token-count planner. A route measures at its tokenize endpoint when it states one and has a
// server to ask; every other route takes the labelled estimate, with each cause it cannot measure. This is the one
// derivation of the mechanism: the explain view, the tokenize target and the passage counter all read it.

import type { UnmeasuredCause } from "@orb/contracts/inference";
import { UNMEASURED_CAUSES } from "@orb/contracts/inference";
import { estimateTokens } from "@orb/kit/tokens";
import type { Resolved } from "#contract";
import { ownText } from "#contract";
import { assertNever } from "#src/contract/errors.ts";
import type { MeasureTokens, PlannedPassageCounter, TokenCountPlan } from "#src/contract/token-count.ts";

type CountedRoute = Pick<Resolved, "baseUrl" | "modelServerUrl" | "model"> & { readonly features: Pick<Resolved["features"], "tokenizeApi"> };

const CAUSE_HOLDS: Readonly<Record<UnmeasuredCause, (route: CountedRoute) => boolean>> = {
  "no-tokenize-endpoint": (route) => route.features.tokenizeApi === undefined,
  // An in-process wire has no server, so a tokenize api its row states has nowhere to be asked.
  "no-server-url": (route) => route.baseUrl === null,
};

export function planTokenCount(route: CountedRoute): TokenCountPlan {
  const api = route.features.tokenizeApi;
  if (api !== undefined && route.baseUrl !== null) {
    // Behind a model proxy the tokenize route is the model's own server's; the proxy serves none.
    return { mechanism: "endpoint", endpoint: { api, serverUrl: route.modelServerUrl ?? route.baseUrl, model: route.model } };
  }
  return { mechanism: "quad-chars", unmeasured: UNMEASURED_CAUSES.filter((cause) => CAUSE_HOLDS[cause](route)) };
}

/** The counter for a plan: the endpoint arm asks `measure`, the estimate arm counts locally. Every count carries the
 *  plan's mechanism. */
export function passageCounterOf(plan: TokenCountPlan, measure: MeasureTokens): PlannedPassageCounter {
  switch (plan.mechanism) {
    case "endpoint":
      return { ...plan, count: async (text, signal) => ({ tokens: await measure(plan.endpoint, text, signal) }) };
    case "quad-chars":
      return { ...plan, count: (text) => Promise.resolve({ tokens: estimateTokens(text) }) };
    default:
      return assertNever(plan, ownText`passageCounterOf`);
  }
}
