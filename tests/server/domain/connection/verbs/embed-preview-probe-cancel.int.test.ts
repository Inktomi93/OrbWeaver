// @subject packages/server/src/domain/embeddings/generation/target.ts
// An embedder-change preview probes the new encoder's width under the request's cancel as well as its own deadline,
// so a preview the client drops ends that probe on the wire at once.

import { ownFunderOf } from "@orb/contracts/identity";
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

const EMBED_PATH = "/embeddings";
// Under the case budget, so a cancel that never reaches the held probe fails here with its own message.
const POLL = { timeout: 3000, interval: 10 } as const;

test("cancelling an embedder-change preview ends its held width probe", async () => {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  });
  let hold: PromiseWithResolvers<Request> | null = null;
  // A held probe the preview never aborts is let go at disposal, so a failed case does not hang the root's teardown.
  const released = Promise.withResolvers<void>();
  await using construction = new AsyncDisposableStack();
  construction.defer(() => released.resolve());
  const root = construction.use(
    await createServerHarness({
      startJobs: false,
      logLevel: "error",
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const armed = hold;
        if (armed !== null && new URL(request.url).pathname.endsWith(EMBED_PATH)) {
          hold = null;
          armed.resolve(request);
          await Promise.race([new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve(), { once: true })), released.promise]);
          request.signal.throwIfAborted();
        }
        return await physical.execute(request);
      },
    }),
  );
  const principal = await root.requestPrincipalFor(root.ownerId);
  const seeded = await seedCorpusConnections(root, principal);
  // The stored target names the bound encoder, so a model change is a move the preview probes.
  await root.app.embeddings.resolveGeneration(ownFunderOf(principal), "embed");
  await root.settleBackground();
  const held = Promise.withResolvers<Request>();
  hold = held;
  const cancel = new AbortController();
  const preview = root.services.connection.previewEmbedSpaceChange({
    principal,
    change: { kind: "update", connectionId: seeded.embed.id, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL } },
    signal: cancel.signal,
  });
  const probe = await held.promise;
  expect(await probe.clone().json()).toMatchObject({ model: CORPUS_ALTERNATE_EMBED_MODEL });
  expect(probe.signal.aborted).toBe(false);
  cancel.abort();
  await expect.poll(() => probe.signal.aborted, POLL).toBe(true);
  await preview.catch(() => undefined);
});
