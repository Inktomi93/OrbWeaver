// @subject packages/inference/src/catalog/openrouter.ts
// OpenRouter states `-1` where a row has no price (its auto-routing rows). That is no rate: the reader reads it as
// unpriced and names the row on the catalog warn line, the resolve folds no route price from it, and a turn on it
// records cost `unrecorded` and never a negative figure. A stored snapshot that still carries a negative price is
// refused, so the next warm fetches the list again.
import { modelCatalogEntrySchema } from "@orb/contracts/inference";
import { makeGenerationCapability, testModelId, testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeResolvedView } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { NO_PROVIDER_SECRETS } from "#inference/backends/http/sanitize.ts";
import { toChatResult } from "#inference/backends/v4/result.ts";
import { drainStream } from "#inference/backends/v4/stream.ts";
import { createMirror } from "#inference/catalog/mirror.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/openrouter.ts";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

type StreamPart = Parameters<typeof drainStream>[0] extends ReadableStream<infer T> ? T : never;
type ResultContext = Parameters<typeof toChatResult>[1];

const BASE_URL = "https://catalog.test/api/v1";
const AUTO = "openrouter/auto";
const PRICED = "vendor/priced";
const ARCHITECTURE = { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] };
const AUTO_ROW = { id: AUTO, architecture: ARCHITECTURE, pricing: { prompt: "-1", completion: "-1" } };
const PRICED_ROW = { id: PRICED, architecture: ARCHITECTURE, pricing: { prompt: "0.000001", completion: "0.000002" } };

function host(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input) => {
    const kindList = new URL(new Request(input).url).searchParams.has("output_modalities");
    return Promise.resolve(Response.json({ data: kindList ? [] : rows }));
  };
}

async function turnCost(pricing: ResultContext["pricing"]): Promise<{ readonly costUsd: number | null; readonly provenance: string }> {
  const parts: StreamPart[] = [
    { type: "text-start", id: "0" },
    { type: "text-delta", id: "0", delta: "ok" },
    { type: "text-end", id: "0" },
    {
      type: "finish",
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 1000, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 500, text: 500, reasoning: undefined },
      },
    },
  ];
  const drained = await drainStream(
    new ReadableStream<StreamPart>({
      start(controller) {
        for (const part of parts) {
          controller.enqueue(part);
        }
        controller.close();
      },
    }),
    { label: "fixture" },
  );
  const { usage } = toChatResult(drained, {
    model: testModelId(AUTO),
    providerId: testProviderId("openrouter"),
    providerMetadataKey: "openrouter",
    wire: "openai-compat",
    route: { provider: testProviderId("openrouter"), wire: "openai-compat", api: "chat-completions", path: null, nativeChat: null, samplerEnvelope: null },
    connectionId: makeResolvedView().connectionId,
    generation: makeGenerationCapability(),
    maxOutputTokens: 1024,
    startedAt: 0,
    firstDeltaAt: undefined,
    now: 1,
    measuredCost: null,
    pricing,
    cacheWriteTtl: null,
    generationId: null,
    appliedEffort: null,
    rateLimit: null,
    requestIds: null,
    warnings: [],
  });
  return { costUsd: usage.costUsd, provenance: usage.costProvenance };
}

test("a row stating -1 reads as unpriced and is named on the warn line, and a priced row beside it keeps its price", async () => {
  const warnings: string[] = [];
  const catalog = await fetchOpenRouterCatalog({
    fetch: host([AUTO_ROW, PRICED_ROW]),
    baseUrl: BASE_URL,
    signal: new AbortController().signal,
    warn: (message) => warnings.push(message),
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  expect(catalog.complete.find((entry) => entry.id === AUTO)).not.toHaveProperty("pricing");
  expect(catalog.complete.find((entry) => entry.id === PRICED)?.pricing).toEqual({ inputPerMTok: expect.closeTo(1, 9), outputPerMTok: expect.closeTo(2, 9) });
  expect(warnings).toEqual([
    expect.stringMatching(
      /^inference: OpenRouter models: 1 rows state a negative price, the router's no-price marker, so they read as unpriced — openrouter\/auto$/u,
    ),
  ]);
});

test("a turn on a -1 row records cost unrecorded, and a turn on a priced row records an estimate", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host([AUTO_ROW, PRICED_ROW]) });
  await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    providerId: "openrouter",
  });
  const auto = await wireConnection(root, { task: "chat", providerId: "openrouter", model: AUTO });
  const priced = await wireConnection(root, { task: "chat", providerId: "openrouter", model: PRICED });

  expect(auto.features.pricing).toBeUndefined();
  expect(await turnCost(auto.features.pricing)).toEqual({ costUsd: null, provenance: "unrecorded" });
  // The control: the priced row folds a price, and the same turn on it is an estimate.
  expect(await turnCost(priced.features.pricing)).toEqual({ costUsd: expect.closeTo(0.002, 9), provenance: "estimated" });
});

test("a stored snapshot carrying a negative price is refused and the list is fetched again", async () => {
  const entry = {
    ...AUTO_ROW,
    name: AUTO,
    contextLength: null,
    pricing: { inputPerMTok: -1, outputPerMTok: -1 },
    inputModalities: ["text"],
    supportedParameters: [],
  };
  const store = new Map<string, string>([["catalog:openrouter", JSON.stringify({ fetchedAt: 1000, value: [entry] })]]);
  let dials = 0;
  const mirror = createMirror({
    key: "catalog:openrouter",
    schema: z.array(modelCatalogEntrySchema),
    deps: {
      now: () => 1000,
      snapshotStore: {
        read: (key) => Promise.resolve(store.get(key) ?? null),
        write: (key, value) => {
          store.set(key, value);
          return Promise.resolve();
        },
        deletePrefix: () => Promise.resolve(),
      },
      warn: () => undefined,
      onRevised: () => Promise.resolve(),
    },
  });
  const warmed = await mirror.warm(() => {
    dials += 1;
    return fetchOpenRouterCatalog({ fetch: host([PRICED_ROW]), baseUrl: BASE_URL, signal: new AbortController().signal, warn: () => undefined });
  }, NO_PROVIDER_SECRETS);
  expect(dials).toBe(1);
  expect(warmed.ok ? warmed.value.map((row) => row.id) : []).toEqual([PRICED]);
});
