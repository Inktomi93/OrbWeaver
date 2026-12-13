// A mixed-owner batch consults the production consenting-host read for every row before admitting any vector write,
// so a host who left the room or was disabled since the sweep planned stops the write before it spends.

import type { StoreSegmentParams } from "@orb/contracts/chat";
import { ownFunderOf } from "@orb/contracts/identity";
import { createMemoryEmbeddingOps } from "@orb/server/domain/embeddings";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  consentingHostOf,
  createCorpusProviderExecution,
  createServerHarness,
  seedChat,
  seedCorpusActors,
} from "@orb/testkit/node/composed";
import { vi } from "vitest";

test("an own segment stores; a later foreign row refuses the flood by name; a departed or disabled host refuses before the store", async (): Promise<void> => {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({ startJobs: false, providerFetch: provider.execute });
  const { owner: ownHost, secondUserId } = await seedCorpusActors(root);
  const neighborHost = await root.principalFor(secondUserId);
  const {
    view: { chat: own },
  } = await seedChat(root, { principal: ownHost, characterIds: [] });
  const {
    view: { chat: neighbor },
  } = await seedChat(root, { principal: neighborHost, characterIds: [] });
  const consentingHost = consentingHostOf(root);
  const ownConsent = await consentingHost(own.id);
  const neighborConsent = await consentingHost(neighbor.id);
  if (ownConsent === null || neighborConsent === null) {
    throw new Error("both seeded rooms seat a present, enabled host");
  }
  const generation = await root.app.embeddings.resolveGeneration(ownFunderOf(ownHost), "embed");
  const neighborGeneration = await root.app.embeddings.resolveGeneration(ownFunderOf(neighborHost), "embed");
  const storeSegments = vi.fn(root.app.embeddings.storeSegments);
  const ops = createMemoryEmbeddingOps({ resolveConsentingHostUserId: consentingHost, embeddings: { ...root.app.embeddings, storeSegments } });
  const base: StoreSegmentParams = {
    ownerId: ownConsent,
    model: generation.space,
    generationId: generation.id,
    generationEpoch: generation.epoch,
    chatId: own.id,
    blockIdx: 0,
    chunkIdx: 0,
    seqStart: 1,
    seqEnd: 2,
    text: "Own segment",
    contentHash: "own-hash",
  };
  const neighborRow: StoreSegmentParams = {
    ...base,
    ownerId: neighborConsent,
    model: neighborGeneration.space,
    generationId: neighborGeneration.id,
    generationEpoch: neighborGeneration.epoch,
    chatId: neighbor.id,
    text: "Neighbor segment",
    contentHash: "neighbor-hash",
  };
  await expect(ops.embeddingsStoreSegments([base], new AbortController().signal)).resolves.toEqual([
    { ownerId: ownHost.userId, model: generation.space, generationId: generation.id, generationEpoch: generation.epoch },
  ]);
  expect(storeSegments).toHaveBeenCalledTimes(1);

  await expect(ops.embeddingsStoreSegments([base, { ...base, chatId: neighbor.id, text: "Foreign room" }], new AbortController().signal)).rejects.toThrow(
    `memory segment owner changed during sweep for chat ${neighbor.id}`,
  );
  expect(storeSegments).toHaveBeenCalledTimes(1);

  // The neighbor's own room stores while its host is enabled, and stops once an admin disables that host.
  await expect(ops.embeddingsStoreSegments([neighborRow], new AbortController().signal)).resolves.toHaveLength(1);
  expect(storeSegments).toHaveBeenCalledTimes(2);
  await root.services.admin.setEnabled({ principal: ownHost, userId: secondUserId, enabled: false });
  await expect(ops.embeddingsStoreSegments([neighborRow], new AbortController().signal)).rejects.toThrow(
    `memory segment owner changed during sweep for chat ${neighbor.id}`,
  );
  expect(storeSegments).toHaveBeenCalledTimes(2);

  await root.services.chat.selfLeave({ principal: ownHost, chatId: own.id });
  await expect(ops.embeddingsStoreSegments([base], new AbortController().signal)).rejects.toThrow(
    `memory segment owner changed during sweep for chat ${own.id}`,
  );
  expect(storeSegments).toHaveBeenCalledTimes(2);
});
