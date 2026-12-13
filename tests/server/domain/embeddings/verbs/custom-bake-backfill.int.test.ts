// A Custom connection saved before the `custom-openai` row stopped baking vLLM's values relied on them: its image embeds went
// out on vLLM's chat-shaped body. The backfill states those values on the connection, so such a connection embeds images as
// before and its stored library is still the one it stored (no re-index); a Custom connection made without them states no
// image route and is refused before any dial.
// Production entry: the resolved embedding snapshot a generation pins (`createResolveEmbeddingConnection`) and its image embed.
// Layer: server integration, scripting only the provider edge. Red: without the backfill the saved connection is refused with
// the "no image embedding route" reason.
// @subject packages/server/src/domain/embeddings/verbs/runtime-connection.ts

import { ownFunderOf } from "@orb/contracts/identity";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { BUILT_IN_EMBED_DIMS, CUSTOM_OPENAI_PROVIDER_ID, EFFORT_SPELLING, modelIdSchema, THINKING_OFF_SPELLING, WIRE } from "@orb/contracts/inference";
import { createResolveEmbeddingConnection } from "@orb/server/domain/embeddings";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  backfillCustomBake,
  CORPUS_PROVIDER_ENDPOINT,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";

const MODEL = modelIdSchema.parse("joint-embedder");

/** The declaration a pre-backfill Custom connection holds: the model's facts and a probe-off server, no image route. */
const SAVED: DeclaredCapability = {
  kind: "embedding",
  embedding: { dims: BUILT_IN_EMBED_DIMS, maxInputTokens: 8192, input: ["text", "image"] },
  server: { detectServer: false },
};

async function imageEmbedOn(declared: DeclaredCapability): Promise<{ readonly error: unknown; readonly sends: number }> {
  const physical = createCorpusProviderExecution({
    modelIds: [MODEL],
    embedding: () => new Array<number>(BUILT_IN_EMBED_DIMS).fill(1),
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  });
  await using root = await createServerHarness({ providerFetch: physical.execute, secretBoxKey: SECRET_BOX_TEST_KEY });
  const owner = await root.requestPrincipalFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal: owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: MODEL,
    allowBackground: true,
    declared,
  });
  const snapshot = await createResolveEmbeddingConnection(root.app.runtime, async () => owner)(ownFunderOf(owner), "imageEmbed", {
    signal: new AbortController().signal,
    connectionId: connection.id,
  });
  if (snapshot === null) {
    throw new Error("the saved encoder did not resolve");
  }
  const before = physical.requests.length;
  const error = await snapshot.imageEmbed({ kind: "text", input: "a lake at dusk" }, { signal: new AbortController().signal }).then(
    () => null,
    (failure: unknown) => failure,
  );
  return { error, sends: physical.requests.length - before };
}

test("a saved Custom connection embeds images once the backfill states its route, and is refused before any dial without it", async () => {
  const refused = await imageEmbedOn(SAVED);
  expect(refused.error).toMatchObject({ message: expect.stringContaining("no image embedding route") });
  expect(refused.sends).toBe(0);

  const backfilled = await imageEmbedOn(backfillCustomBake(SAVED));
  expect(backfilled.error).toBeNull();
  expect(backfilled.sends).toBe(1);
});

test("the backfill states only what the connection leaves unsaid", () => {
  const own = backfillCustomBake({
    ...SAVED,
    server: { detectServer: false, imageEmbedApi: "embedding-items", errorSpellings: [] },
    routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { thinkingOff: EFFORT_SPELLING.none } }],
    generation: { sampling: { temperature: { min: 0, max: 1 } } },
  });
  expect(own.server).toMatchObject({ imageEmbedApi: "embedding-items", errorSpellings: [] });
  expect(own.routes?.find((entry) => entry.route.api === "chat-completions")?.features?.thinkingOff).toBe("none");
  expect(own.generation?.sampling).toEqual({ temperature: { min: 0, max: 1 } });

  const bare = backfillCustomBake(null);
  expect(bare.server).toMatchObject({ imageEmbedApi: "vllm-messages", errorSpellings: ["chat-template-roles"] });
  expect(nonEmpty(bare.routes ?? []).every((entry) => entry.features?.thinkingOff === THINKING_OFF_SPELLING.chatTemplateKwargs)).toBe(true);
  expect(bare.generation?.sampling).toMatchObject({ topK: { min: 0, max: 200 }, minP: { min: 0, max: 1 } });

  const ownRoutes = { ...SAVED, ownRoutes: [{ wire: WIRE.openaiCompat, apis: ["chat-completions"] }] } satisfies DeclaredCapability;
  expect(backfillCustomBake(ownRoutes)).toEqual(ownRoutes);
});
