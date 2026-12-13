// @subject packages/server/src/domain/connection/verbs/connections.ts
// @subject packages/server/src/domain/connection/substrate/embed-space.ts
// @subject packages/server/src/domain/connection/verbs/preview-embed-space-change.ts
// Background work switched back on for the owner's bound encoder makes that encoder resolve again. When its model
// changed while background work was off, switching it back on moves the owner's embedding space, so it queues the
// same forced rebuild a model edit made with background work on queues, and its preview says so first. A paused row
// cannot fund the width probe, so that preview answers the move unprobed; the switch's own write probes once it lands
// and undoes itself when the width is wrong.

import type { RequestPrincipal } from "@orb/contracts/identity";
import { ownFunderOf } from "@orb/contracts/identity";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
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
  readonly principal: RequestPrincipal;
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
  const principal = await root.requestPrincipalFor(root.ownerId);
  const seeded = await seedCorpusConnections(root, principal);
  await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  await root.settleBackground();
  return { root, principal, encoder: seeded.embed.id };
}

async function queuedRebuilds(box: Box): Promise<readonly string[]> {
  const rows = await box.root.services.workloads.list({ caller: box.principal });
  return rows.flatMap((row) => (REBUILD_KINDS.some((kind) => kind === row.kind) ? [row.kind] : [])).toSorted();
}

interface EncoderPatch {
  readonly model?: string;
  readonly allowBackground?: boolean;
  readonly declared?: DeclaredCapability;
}

async function edit(box: Box, patch: EncoderPatch): Promise<void> {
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

async function previewOf(box: Box, patch: EncoderPatch): ReturnType<ServerTestHarness["services"]["connection"]["previewEmbedSpaceChange"]> {
  return await box.root.services.connection.previewEmbedSpaceChange({
    principal: box.principal,
    change: { kind: "update", connectionId: box.encoder, patch },
    signal: new AbortController().signal,
  });
}

test("the preview of background work switched back on names the model that changed while it was off", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await boundEncoder(stack);
  await edit(box, { allowBackground: false });
  expect(await previewOf(box, { allowBackground: true })).toMatchObject({ refusal: null, reindex: false, spaceMove: { moved: [] } });

  await edit(box, { model: CORPUS_ALTERNATE_EMBED_MODEL });

  expect(await previewOf(box, { allowBackground: true })).toMatchObject({
    refusal: null,
    reindex: true,
    spaceMove: { moved: [{ name: "model", before: CORPUS_EMBED_MODEL, after: CORPUS_ALTERNATE_EMBED_MODEL }] },
  });
});

test("a width set while background work was off is refused by the write that switches it back on, which undoes itself", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await boundEncoder(stack);
  await edit(box, { allowBackground: false });
  const wrongWidth = CORPUS_EMBEDDING_VECTOR.length + 1;
  await edit(box, { declared: { kind: "embedding", embedding: { dims: wrongWidth, mrl: false }, server: { detectServer: false } } });
  // The paused row cannot fund the probe, so the preview answers the move without one.
  expect(await previewOf(box, { allowBackground: true })).toMatchObject({ refusal: null, reindex: true });

  await expect(
    box.root.services.connection.update({ principal: box.principal, connectionId: box.encoder, patch: { allowBackground: true } }),
  ).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.embedWidthUnmakeable,
  });
  await box.root.settleBackground();

  const row = await box.root.services.connection.get({ principal: box.principal, connectionId: box.encoder });
  expect(row.allowBackground).toBe(false);
  expect(await queuedRebuilds(box)).toEqual([]);
});
