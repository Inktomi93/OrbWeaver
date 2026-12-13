// @subject packages/server/src/domain/connection/verbs/preview-embed-space-change.ts
// The embedder-change confirm is driven by this preview: `reindex` says the change moves the owner's stored
// generation, `stored.cards` says the index holds something worth warning about, and the pane asks only when both hold
// (`reindexNeedsConfirm`, `packages/client/src/lib/embedder-rebuild.ts`). A real model change must still ask — the
// estimation-mark arm of the same invariant lives in the primitive's identity suite, which pins that a warm/cold
// catalogue read moves no generation.

import { createCharacterSchema } from "@orb/contracts/character";
import type { AdmittedFunder } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";

const WORKLOAD_DEADLINE_MS = 60_000;

test("a real embedder model change still asks before rebuilding an index that holds cards", async () => {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
    completion: () => {
      throw new Error("an embedder change preview must not request a model reply");
    },
  });
  await using root = await createServerHarness({ providerFetch: physical.execute, startJobs: false, logLevel: "error" });
  const principal = await root.principalFor(root.ownerId);
  await root.services.character.create({
    principal,
    input: createCharacterSchema.parse({ handle: "index-holder", name: "The indexed one", description: "A card the index holds." }),
  });
  const seeded = await seedCorpusConnections(root, principal);
  // The stored target names the bound encoder before the preview judges a move against it.
  await root.app.embeddings.resolveGeneration(castId<AdmittedFunder>(root.ownerId), "embed");
  await root.settleBackground();
  const caller = await root.internalCallerFor(root.ownerId);
  const admitted = await caller.workloads.start({ input: { kind: "index", params: { source: "text", force: true } }, mode: "singular" });
  const run = root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await run(admitted.id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  expect(await caller.workloads.get({ id: admitted.id })).toMatchObject({ status: "succeeded" });

  const preview = await root.services.connection.previewEmbedSpaceChange({
    principal,
    change: { kind: "update", connectionId: seeded.embed.id, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL } },
    signal: new AbortController().signal,
  });
  expect(preview.refusal).toBeNull();
  expect(preview.reindex).toBe(true);
  // The counts the confirm's words are built from, and the `embedCalls` its ask is gated on.
  expect(preview.stored.cards).toBeGreaterThan(0);
  expect(preview.embedCalls).toBeGreaterThan(0);
});
