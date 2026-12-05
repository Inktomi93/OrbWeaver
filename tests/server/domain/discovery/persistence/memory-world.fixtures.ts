// A recall corpus whose memory is built and whose themes are computed once, over embeddings that differ per text.

import { UTC_TIME_ZONE } from "@orb/kit/time";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
  seedRecallCorpus,
} from "@orb/testkit/node/composed";
import { executeAdmitted } from "../../workloads/funding.fixtures.ts";

const HASH_MODULUS = 1_000_003;

/** A distinct, positive vector per input text, so hub scores differ between rows instead of all being 1. */
function embeddingOf(input: string): readonly number[] {
  let hash = 7;
  for (const char of input) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % HASH_MODULUS;
  }
  return CORPUS_EMBEDDING_VECTOR.map((_, index) => Math.abs(Math.sin(hash * (index + 1))) + 0.25);
}

export async function memoryWorld(): Promise<{
  readonly root: Awaited<ReturnType<typeof createServerHarness>>;
  readonly chatId: Awaited<ReturnType<typeof seedRecallCorpus>>["chatId"];
}> {
  const wire = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: embeddingOf,
    chatText: "The traveller repairs the loom.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness({ providerFetch: wire.execute }));
  const owner = await root.principalFor(root.ownerId);
  const connections = await seedCorpusConnections(root, owner);
  const recall = await seedRecallCorpus(root, {
    chatConnectionId: connections.text.id,
    embedConnectionId: connections.embed.id,
    summarizeConnectionId: connections.text.id,
  });
  const caller = await root.internalCallerFor(owner.userId);
  for (let index = 0; index < 16; index += 1) {
    await caller.chat.commitMessage({
      chatId: recall.chatId,
      timeZone: UTC_TIME_ZONE,
      content: `Another authored scene ${index}: the loom keeps witness ${index * 7}.`,
    });
  }
  const memory = await root.services.workloads.start({
    caller: owner,
    mode: "singular",
    ownerId: owner.userId,
    input: { kind: "memory-backfill", params: {} },
  });
  await executeAdmitted(root, memory.id);
  const themes = await root.services.workloads.start({
    caller: owner,
    mode: "singular",
    ownerId: owner.userId,
    input: { kind: "compute-themes", params: { k: 1 } },
  });
  await executeAdmitted(root, themes.id);
  construction.move();
  return { root, chatId: recall.chatId };
}
