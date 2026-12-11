// A corpus room whose turns run on the composed root while the page watches: the root's chat bus reaches the page as
// socket bodies, each body the events raised since the last one, so a turn the case drives through the root's services
// lands in the room as the server raised it. The reply comes from a scripted own server; every other provider request,
// such as recall's embeddings, goes to the corpus endpoint.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { StreamFrame } from "@orb/contracts/stream";
import type { ChatId } from "@orb/kit/ids";
import { routeOrbSocket } from "@orb/testkit/ct";
import type { createCorpusHarness } from "@orb/testkit/node/composed";
import { CORPUS_EMBED_MODEL, CORPUS_EMBEDDING_VECTOR, CORPUS_PROVIDER_ENDPOINT, createCorpusProviderExecution } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { z } from "zod";

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type ConnectionCreate = Parameters<Harness["services"]["connection"]["create"]>[0];

/** The model id the scripted own server answers for; a chat request for any other model is the corpus's. */
export const OWN_SERVER_MODEL = "own-room-model";

// More reconnects than any case drives; each body ends without a close, so the page asks for the next.
const RECONNECTS = 1000;

const corpusProvider = createCorpusProviderExecution({
  modelIds: [CORPUS_EMBED_MODEL],
  embedding: CORPUS_EMBEDDING_VECTOR,
  chatText: "",
  structuredReplies: new Map(),
  images: [],
});

/** The root's provider edge: a chat request for {@link OWN_SERVER_MODEL} goes to `own`, anything else to the corpus. */
export function ownServerEdge(own: (request: Request) => Promise<Response>): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      const { model } = z.object({ model: z.string() }).parse(await request.clone().json());
      if (model === OWN_SERVER_MODEL) {
        return await own(request);
      }
    }
    return await corpusProvider.execute(request);
  };
}

/** Bind the host's chat task to a custom own-server row for {@link OWN_SERVER_MODEL} with the stated `declared` block. */
export async function bindOwnServer(root: Harness, declared: ConnectionCreate["declared"]): Promise<void> {
  const principal = await root.principalFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: OWN_SERVER_MODEL,
    declared,
  });
  await root.services.connection.setBinding({ principal, task: "chat", connectionId: connection.id });
}

/** Serve the room's live bus to the page: each socket body waits for events the last body did not carry. */
export async function relayLiveRoom(page: Page, root: Harness, chatId: ChatId): Promise<Disposable> {
  const raised: StreamFrame[] = [];
  let served = 0;
  let arrived = Promise.withResolvers<void>();
  const unsubscribe = root.app.liveBuses.chat.subscribeAllChatEvents(({ event, seq }) => {
    if (event.chatId === chatId) {
      raised.push({ channel: "chat", chatId, seq, event });
      arrived.resolve();
    }
  });
  await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }],
    dropConnectionCount: RECONNECTS,
    frames: async (signal): Promise<readonly StreamFrame[]> => {
      const aborted = new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      while (raised.length === served && !signal.aborted) {
        await Promise.race([arrived.promise, aborted]);
        arrived = Promise.withResolvers<void>();
      }
      const fresh = raised.slice(served);
      served = raised.length;
      return fresh;
    },
  });
  return { [Symbol.dispose]: unsubscribe };
}
