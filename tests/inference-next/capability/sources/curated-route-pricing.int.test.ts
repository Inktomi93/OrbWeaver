// @subject packages/inference-next/src/capability/sources/curated/loader.ts
// A direct route that charges more once a prompt passes a threshold states that price in its curated row, and a resolve
// folds it into the route's price. A prompt at the threshold pays the short rates and one token over pays the long ones,
// for the whole request. The rates are the vendors' own pages read 2026-12-04: developers.openai.com/api/docs/pricing
// (above 272K), ai.google.dev/gemini-api/docs/pricing (Gemini 3.1 Pro above 200k) and
// platform.claude.com/docs/en/about-claude/pricing (Claude Haiku 5.5 above 100,000).
import { ratesFor } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

interface Rates {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok?: number;
  readonly cacheWritePerMTok?: number;
}

interface PricedRoute {
  readonly name: string;
  readonly providerId: "openai" | "google" | "anthropic";
  readonly model: string;
  readonly threshold: number;
  readonly short: Rates;
  readonly long: Rates;
}

const ROUTES: readonly PricedRoute[] = [
  {
    name: "OpenAI gpt-5.5",
    providerId: "openai",
    model: "gpt-5.5",
    threshold: 272_000,
    short: { inputPerMTok: 5, outputPerMTok: 30, cacheReadPerMTok: 0.5 },
    long: { inputPerMTok: 10, outputPerMTok: 45, cacheReadPerMTok: 1 },
  },
  {
    name: "OpenAI gpt-6-sol, with the 30m cache write",
    providerId: "openai",
    model: "gpt-6-sol",
    threshold: 272_000,
    short: { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, cacheWritePerMTok: 2.5 },
    long: { inputPerMTok: 4, outputPerMTok: 15, cacheReadPerMTok: 0.4, cacheWritePerMTok: 5 },
  },
  {
    name: "Gemini 3.1 Pro",
    providerId: "google",
    model: "gemini-3.1-pro-preview",
    threshold: 200_000,
    short: { inputPerMTok: 2, outputPerMTok: 12, cacheReadPerMTok: 0.2 },
    long: { inputPerMTok: 4, outputPerMTok: 18, cacheReadPerMTok: 0.4 },
  },
  {
    name: "Claude Haiku 5.5",
    providerId: "anthropic",
    model: "claude-haiku-5-5",
    threshold: 100_000,
    short: { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 },
    long: { inputPerMTok: 0.5, outputPerMTok: 2.5, cacheReadPerMTok: 0.05, cacheWritePerMTok: 0.625 },
  },
];

test.for(ROUTES)("$name: a resolve carries the curated price, and the threshold splits the rates", async ({ providerId, model, threshold, short, long }) => {
  await using root = await createRuntimeRoot();
  const resolved = await wireConnection(root, { task: "chat", providerId, model });
  const pricing = present(resolved.features.pricing);

  expect(pricing.tiers).toHaveLength(1);
  expect(ratesFor(pricing, threshold)).toEqual(short);
  expect(ratesFor(pricing, threshold + 1)).toEqual(long);
});

test("a price the user declares outranks the curated one, and a model the vendor prices flat carries none", async () => {
  await using root = await createRuntimeRoot();
  const declared = { inputPerMTok: 1, outputPerMTok: 2 };
  const own = await wireConnection(root, { task: "chat", providerId: "openai", model: "gpt-5.5", declaredFeatures: { pricing: declared } });
  expect(own.features.pricing).toEqual(declared);

  const flat = await wireConnection(root, { task: "chat", providerId: "openai", model: "gpt-5.4-mini" });
  expect(flat.features.pricing).toBeUndefined();
});

test("the OpenAI price is the direct route's: the same model through OpenRouter takes none from the curated row", async () => {
  await using root = await createRuntimeRoot();
  const routed = await wireConnection(root, { task: "chat", providerId: "openrouter", model: "openai/gpt-5.5" });
  expect(routed.features.pricing).toBeUndefined();
});
