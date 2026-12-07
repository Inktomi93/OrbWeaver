// @subject packages/inference/src/plan/cache.ts
// The cache planner reads the route's own replay fact, never its api: two servers on the chat-completions api that state
// different replay support each get their own plan from one ask, on connections production resolved from stored rows.

import { OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import { RESPONSE_CACHE_TTL_BOUNDS } from "@orb/contracts/preset";
import { cachePolicyContextOf, generationReadOf, resolveCachePolicy, responseReplaySupportedFor } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { REPLAY_UNSUPPORTED_WARNING } from "#inference/plan/cache.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { planRoute } from "./plan.fixtures.ts";

// The longest lifetime a replay control takes, so the plan shows the router carrying it to the bound.
const REPLAY_ASK = { enabled: true, ttlSeconds: RESPONSE_CACHE_TTL_BOUNDS.max } as const;

function replayPlan({ connection }: PlanRoute): ReturnType<typeof resolveCachePolicy> {
  return resolveCachePolicy({
    context: cachePolicyContextOf(connection, responseReplaySupportedFor(connection)),
    generation: generationReadOf(connection),
    request: REPLAY_ASK,
  });
}

test("two servers on the chat-completions api plan one replay ask on the replay support each route states", async () => {
  await using root = await createRuntimeRoot();
  const router = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, capability: {} });
  const own = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {} });
  expect([router.connection.api, own.connection.api]).toEqual(["chat-completions", "chat-completions"]);
  const routed = replayPlan(router);
  expect(routed.plan.replay).toEqual({ supported: true, enabled: true, ttlSeconds: RESPONSE_CACHE_TTL_BOUNDS.max, refresh: false, provenance: "request" });
  expect(routed.warnings).not.toContainEqual({ code: WARNING_CODE.cacheControlAdjusted, message: REPLAY_UNSUPPORTED_WARNING });
  const served = replayPlan(own);
  expect(served.plan.replay).toMatchObject({ supported: false, enabled: false });
  expect(served.warnings).toContainEqual({ code: WARNING_CODE.cacheControlAdjusted, message: REPLAY_UNSUPPORTED_WARNING });
});
