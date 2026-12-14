// A game read's delivery verdicts resolve the room funder's chat connection under the request's cancel, so a read the
// client drops ends that resolve's held server probe at once rather than when its deadline runs out.
// @subject packages/server/src/domain/rpg/tools/rounds/round-connection.ts
// @subject packages/server/src/domain/rpg/tools/rounds/delivery.ts

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";

const DETECT_PATH = "/v1/models";
// Under the case budget, so a cancel that never reaches the held probe fails here with its own message.
const POLL = { timeout: 3000, interval: 10 } as const;

interface Read {
  readonly name: string;
  readonly call: (h: ChatRoot, signal: AbortSignal) => Promise<unknown>;
}

const READS: readonly Read[] = [
  { name: "getGame", call: (h, signal) => h.root.services.rpg.getGame({ principal: h.owner, chatId: h.chatId, signal }) },
  { name: "getTrackerView", call: (h, signal) => h.root.services.rpg.getTrackerView({ principal: h.owner, chatId: h.chatId, signal }) },
];

test.for(READS)("cancelling $name ends its verdict's held connection probe", async ({ call }) => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No reply is asked for.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  let hold: PromiseWithResolvers<Request> | null = null;
  // A held probe the read never aborts is let go at disposal, so a failed case does not hang the root's teardown.
  const released = Promise.withResolvers<void>();
  await using construction = new AsyncDisposableStack();
  construction.defer(() => released.resolve());
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const armed = hold;
        if (armed !== null && request.method === "GET" && new URL(request.url).pathname.endsWith(DETECT_PATH)) {
          hold = null;
          armed.resolve(request);
          await Promise.race([new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve(), { once: true })), released.promise]);
          request.signal.throwIfAborted();
        }
        return await corpus.execute(request);
      },
    }),
  );
  await h.root.services.rpg.createGame({ principal: h.owner, chatId: h.chatId, mode: "lite" });
  // A fresh detecting row probes its server on its first resolve, before any fact is read.
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", server: { detectServer: true } },
  });
  await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: row.id });
  const held = Promise.withResolvers<Request>();
  hold = held;
  const cancel = new AbortController();
  const read = call(h, cancel.signal);
  const probe = await held.promise;
  expect(probe.signal.aborted).toBe(false);
  cancel.abort();
  await expect.poll(() => probe.signal.aborted, POLL).toBe(true);
  await read.catch(() => undefined);
});
