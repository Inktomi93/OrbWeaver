// @subject packages/server/src/domain/stats/persistence/embedding-calls.ts
// @subject packages/server/src/domain/stats/verbs/embedding-calls.ts
// @subject packages/server/src/domain/embeddings/persistence/usage-write.ts
// The owner reads the embedding_calls history the real executor writes: each paid call with its task, wire, inputs, tokens,
// cost provenance, outcome and the connection it ran under, newest first, and nobody else's.

import { OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { embeddingCalls } from "@orb/db";
import { ID_PREFIX } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect } from "@orb/testkit/node";
import { makeAssetBytes } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { FUNDING_KEY, FUNDING_MODEL, FUNDING_RERANK_SEARCH_UNITS, fundingConnection, test } from "../../embeddings/verbs/runtime-funding.fixtures.ts";

test("the owner's embedding history lists each real call newest first with its task, inputs, tokens, outcome and connection, and no other owner's", async ({
  app,
  harness,
  ownerCaller,
}) => {
  const embedding = await fundingConnection({ reach: "full", ownerCaller, harness, task: "embed" });
  await app.runtime.executor.embed({ signal: new AbortController().signal, connection: embedding, input: "banana" });
  const reranker = await fundingConnection({ reach: "full", ownerCaller, harness, task: "rerank" });
  await app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection: reranker,
    query: "control",
    documents: [
      { id: "first", text: "control" },
      { id: "second", text: "another" },
    ],
  });

  const calls = await harness.services.stats.embeddingCalls(harness.ownerId);
  expect(calls.map((call) => call.task)).toEqual(["rerank", "embed"]);
  const [rerank, embed] = calls;
  expect(embed).toMatchObject({
    model: FUNDING_MODEL,
    provider: embedding.providerId,
    wire: "openai-compat",
    inputCount: 1,
    inputModalities: ["text"],
    totalTokens: 1,
    // The embedding backends report no per-modality split, so the ledger holds none to show.
    tokenDetails: null,
    outcome: "completed",
  });
  expect(rerank).toMatchObject({ wire: "openai-compat", inputCount: 2, outcome: "completed" });
  // The connection reads by the label its owner gave it, not by id.
  const labels = new Map((await ownerCaller.connection.list()).map((row) => [row.id, row.label]));
  expect(embed?.connectionLabel).toBe(labels.get(embedding.connectionId));
  expect(rerank?.connectionLabel).toBe(labels.get(reranker.connectionId));

  // Control: the limit narrows to the newest, and another owner reads none of it.
  expect((await harness.services.stats.embeddingCalls(harness.ownerId, { limit: 1 })).map((call) => call.task)).toEqual(["rerank"]);
  expect(await harness.services.stats.embeddingCalls(harness.idSource.userId())).toEqual([]);
});

test("an embedding call priced from the connection's declared rate reads as estimated spend, live and after Recompute", async ({
  app,
  harness,
  ownerCaller,
}) => {
  // One input is one prompt token on the scripted provider, so the estimate is the input rate over a million tokens.
  const pricing = { inputPerMTok: 2, outputPerMTok: 0 };
  const estimatedUsd = pricing.inputPerMTok / 1_000_000;
  const embedding = await fundingConnection({ reach: "full", ownerCaller, harness, task: "embed", pricing });
  await app.runtime.executor.embed({ signal: new AbortController().signal, connection: embedding, input: "banana" });

  const [call] = await harness.services.stats.embeddingCalls(harness.ownerId);
  expect(call).toMatchObject({ costUsd: estimatedUsd, costProvenance: "estimated" });
  const shown = async (): Promise<unknown> => {
    const overview = await harness.services.stats.overview(harness.ownerId);
    return { costUsd: overview?.costUsd, estimatedCostUsd: overview?.estimatedCostUsd };
  };
  expect(await shown()).toEqual({ costUsd: estimatedUsd, estimatedCostUsd: estimatedUsd });
  await harness.services.stats.reconcile(harness.ownerId);
  expect(await shown()).toEqual({ costUsd: estimatedUsd, estimatedCostUsd: estimatedUsd });
});

test("a rerank on a connection priced per search unit reads as the fee times the units it reported, live and after Recompute", async ({
  app,
  harness,
  ownerCaller,
}) => {
  const pricing = { inputPerMTok: 2, outputPerMTok: 0, perRequestUsd: 0.002 };
  // The one reported token at the input rate, and the fee on each search unit the scripted reranker reports.
  const estimatedUsd = pricing.inputPerMTok / 1_000_000 + pricing.perRequestUsd * FUNDING_RERANK_SEARCH_UNITS;
  const reranker = await fundingConnection({ reach: "full", ownerCaller, harness, task: "rerank", pricing });
  await app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection: reranker,
    query: "control",
    documents: [{ id: "first", text: "control" }],
  });

  const [call] = await harness.services.stats.embeddingCalls(harness.ownerId);
  expect(call).toMatchObject({ costUsd: expect.closeTo(estimatedUsd, 12), costProvenance: "estimated" });
  const shown = async (): Promise<unknown> => {
    const overview = await harness.services.stats.overview(harness.ownerId);
    return { costUsd: overview?.costUsd, estimatedCostUsd: overview?.estimatedCostUsd };
  };
  expect(await shown()).toEqual({ costUsd: expect.closeTo(estimatedUsd, 12), estimatedCostUsd: expect.closeTo(estimatedUsd, 12) });
  await harness.services.stats.reconcile(harness.ownerId);
  expect(await shown()).toEqual({ costUsd: expect.closeTo(estimatedUsd, 12), estimatedCostUsd: expect.closeTo(estimatedUsd, 12) });
});

test("a rerank on a connection priced per search unit whose server states no units records no cost", async ({ app, fundingProvider, harness, ownerCaller }) => {
  fundingProvider.omitSearchUnits();
  const reranker = await fundingConnection({
    reach: "full",
    ownerCaller,
    harness,
    task: "rerank",
    pricing: { inputPerMTok: 2, outputPerMTok: 0, perRequestUsd: 0.002 },
  });
  await app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection: reranker,
    query: "control",
    documents: [{ id: "first", text: "control" }],
  });

  // The fee applies per search unit, so a call that states none cannot be priced from its tokens alone; the case above,
  // with units stated, is the priced control.
  const [call] = await harness.services.stats.embeddingCalls(harness.ownerId);
  expect(call).toMatchObject({ totalTokens: 1, costUsd: null, costProvenance: "unrecorded" });
});

// OpenRouter is the route whose embedding response carries a charge, and its endpoint is fixed, so its host resolves
// to a public address and the funding provider answers whatever the route asks.
const openRouterTest = test.extend({
  networkExecution: async ({}, use): Promise<void> => {
    await use({ resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) });
  },
});

openRouterTest(
  "an embedding call whose provider states its cost reads as measured spend, live and after Recompute, though the connection also declares a price",
  async ({ app, fundingProvider, harness, ownerCaller }) => {
    const statedUsd = 0.0005;
    fundingProvider.embeddingCost(statedUsd);
    const provider = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
    const credential = await ownerCaller.credentials.add({ provider, key: FUNDING_KEY });
    // The declared price would estimate 0.000002 for the one-token input, so the stated charge is what shows.
    const embedding = await fundingConnection({
      reach: "full",
      ownerCaller,
      harness,
      task: "embed",
      providerId: provider,
      baseUrl: null,
      credentialId: credential.id,
      pricing: { inputPerMTok: 2, outputPerMTok: 0 },
    });
    await app.runtime.executor.embed({ signal: new AbortController().signal, connection: embedding, input: "banana" });

    const [call] = await harness.services.stats.embeddingCalls(harness.ownerId);
    expect(call).toMatchObject({ costUsd: statedUsd, costProvenance: "measured" });
    const shown = async (): Promise<unknown> => {
      const overview = await harness.services.stats.overview(harness.ownerId);
      return { costUsd: overview?.costUsd, estimatedCostUsd: overview?.estimatedCostUsd };
    };
    expect(await shown()).toEqual({ costUsd: statedUsd, estimatedCostUsd: 0 });
    await harness.services.stats.reconcile(harness.ownerId);
    expect(await shown()).toEqual({ costUsd: statedUsd, estimatedCostUsd: 0 });
  },
);

openRouterTest(
  "a rerank whose router states its cost reads as measured spend, live and after Recompute, though the connection also declares a price",
  async ({ app, fundingProvider, harness, ownerCaller }) => {
    const statedUsd = 0.0004;
    fundingProvider.embeddingCost(statedUsd);
    const provider = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
    const credential = await ownerCaller.credentials.add({ provider, key: FUNDING_KEY });
    // The declared price would estimate 0.004002 from its fee on the two search units the router reports, so the stated charge is what shows.
    const reranker = await fundingConnection({
      reach: "full",
      ownerCaller,
      harness,
      task: "rerank",
      providerId: provider,
      baseUrl: null,
      credentialId: credential.id,
      pricing: { inputPerMTok: 2, outputPerMTok: 0, perRequestUsd: 0.002 },
    });
    await app.runtime.executor.rerank({
      signal: new AbortController().signal,
      connection: reranker,
      query: "control",
      documents: [{ id: "first", text: "control" }],
    });

    const [call] = await harness.services.stats.embeddingCalls(harness.ownerId);
    expect(call).toMatchObject({ task: "rerank", costUsd: statedUsd, costProvenance: "measured" });
    const shown = async (): Promise<unknown> => {
      const overview = await harness.services.stats.overview(harness.ownerId);
      return { costUsd: overview?.costUsd, estimatedCostUsd: overview?.estimatedCostUsd };
    };
    expect(await shown()).toEqual({ costUsd: statedUsd, estimatedCostUsd: 0 });
    await harness.services.stats.reconcile(harness.ownerId);
    expect(await shown()).toEqual({ costUsd: statedUsd, estimatedCostUsd: 0 });
  },
);

test("a rerank that carries an image records no cost on a priced connection, because its price is for text", async ({ app, db, harness, ownerCaller }) => {
  const reranker = await fundingConnection({ reach: "full", ownerCaller, harness, task: "rerank", pricing: { inputPerMTok: 2, outputPerMTok: 0 } });
  const rerank = (image: Uint8Array | undefined): Promise<unknown> =>
    app.runtime.executor.rerank({
      signal: new AbortController().signal,
      connection: reranker,
      query: "control",
      documents: [{ id: "first", text: "control", ...(image === undefined ? {} : { image }) }],
    });
  await rerank(makeAssetBytes(harness.idSource.typeId(ID_PREFIX.asset)));
  // The control: the same rerank over text alone is estimated from the price.
  await rerank(undefined);
  const rows = await db
    .select({ inputModalities: embeddingCalls.inputModalities, costProvenance: embeddingCalls.costProvenance, costDetails: embeddingCalls.costDetails })
    .from(embeddingCalls)
    .where(eq(embeddingCalls.ownerId, harness.ownerId))
    .orderBy(embeddingCalls.createdAt, embeddingCalls.id);
  expect(rows).toMatchObject([
    { inputModalities: ["image", "text"], costProvenance: "unrecorded", costDetails: { unpricedReason: "media-unpriced" } },
    { inputModalities: ["text"], costProvenance: "estimated" },
  ]);
});
