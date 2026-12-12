// @subject packages/server/src/domain/connection/verbs/connections.ts
// @subject packages/server/src/domain/connection/substrate/embed-space.ts
// Background work switched back on for the owner's bound encoder makes that encoder resolve again. When its model
// changed while background work was off, switching it back on moves the owner's embedding space, so it queues the
// same forced rebuild a model edit made with background work on queues.

import type { Principal } from "@orb/contracts/identity";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";

const REBUILD_KINDS = ["index", "databank-reindex", "memory-backfill"] as const;

interface Box {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly encoder: UserConnectionId;
}

/** A root whose owner has one embedding connection bound, with the stored target naming it. */
async function boundEncoder(stack: AsyncDisposableStack): Promise<Box> {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
    completion: () => {
      throw new Error("an embedding move must not request a model reply");
    },
  });
  const root = stack.use(await createServerHarness({ providerFetch: physical.execute, startJobs: false, logLevel: "error" }));
  const principal = await root.principalFor(root.ownerId);
  const seeded = await seedCorpusConnections(root, principal);
  await root.app.embeddings.resolveGeneration(root.ownerId, "embed");
  await root.settleBackground();
  return { root, principal, encoder: seeded.embed.id };
}

async function queuedRebuilds(box: Box): Promise<readonly string[]> {
  const rows = await box.root.services.workloads.list({ caller: box.principal });
  return rows.flatMap((row) => (REBUILD_KINDS.some((kind) => kind === row.kind) ? [row.kind] : [])).toSorted();
}

async function edit(box: Box, patch: { readonly model?: string; readonly allowBackground?: boolean }): Promise<void> {
  await box.root.services.connection.update({ principal: box.principal, connectionId: box.encoder, patch });
  await box.root.settleBackground();
}

test("a model edit made with background work on queues the forced rebuild", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await boundEncoder(stack);
  expect(await queuedRebuilds(box)).toEqual([]);

  await edit(box, { model: CORPUS_ALTERNATE_EMBED_MODEL });

  expect(await queuedRebuilds(box)).toEqual(["databank-reindex", "index"]);
});

test("background work switched back on after a model edit made while it was off queues the forced rebuild", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await boundEncoder(stack);

  await edit(box, { allowBackground: false });
  await edit(box, { model: CORPUS_ALTERNATE_EMBED_MODEL });
  // Paused, the encoder resolves to no space, so nothing can be rebuilt yet.
  expect(await queuedRebuilds(box)).toEqual([]);

  await edit(box, { allowBackground: true });

  expect(await queuedRebuilds(box)).toEqual(["databank-reindex", "index"]);
});
