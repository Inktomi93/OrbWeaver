// @subject packages/inference-next/src/capability/sources/measured/loader.ts
// A measurement is evidence about the route it was taken on. The OpenRouter rows were probed on its chat-completions
// route, so a route that is the same provider on another wire or api reads none of them, and the chat route still
// reads each row through a real resolve.
import { modelIdSchema } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { measuredRows } from "#inference-next/capability/sources/measured/loader.ts";
import type { RouteKey } from "#inference-next/contract/identity.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OPENROUTER = "openrouter";
// One model per measured row family: opus-5 (sampler row), opus-4.8 (sampler row), sonnet-5.5 (mandatory reasoning).
const MEASURED_MODELS = ["anthropic/claude-opus-5", "anthropic/claude-opus-4.8", "anthropic/claude-sonnet-5.5"] as const;

async function chatRoute(): Promise<RouteKey> {
  await using root = await createRuntimeRoot();
  const resolved = await wireConnection(root, { task: "chat", providerId: OPENROUTER, model: "anthropic/claude-sonnet-5.5" });
  // The chat route's own fold stays: a dialect the row declares reads no extra route member.
  expect(resolved.capability.kind).toBe("generation");
  return { provider: resolved.providerId, wire: resolved.wire, api: resolved.api, nativeChat: null, samplerEnvelope: null };
}

test.for(MEASURED_MODELS)("%s: its measurements read on OpenRouter's chat route and on no other route of the provider", async (model) => {
  const chat = await chatRoute();
  const query = { model: modelIdSchema.parse(model) };

  // The control: the chat route reads at least one measured row for the model.
  expect(measuredRows({ ...query, route: chat }).length).toBeGreaterThan(0);

  expect(measuredRows({ ...query, route: { ...chat, wire: "anthropic-messages", api: "anthropic-messages" } })).toEqual([]);
  expect(measuredRows({ ...query, route: { ...chat, api: "responses" } })).toEqual([]);
});

test("Sonnet 5.5 resolved on OpenRouter reads the chat route's mandatory-reasoning measurement", async () => {
  await using root = await createRuntimeRoot();
  const resolved = await wireConnection(root, { task: "chat", providerId: OPENROUTER, model: "anthropic/claude-sonnet-5.5" });
  expect(resolved.capability.kind === "generation" ? present(resolved.capability.generation.reasoning).mandatory : undefined).toBe(true);
});
