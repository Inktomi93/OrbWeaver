// A corpus room whose turns run on the composed root while the page watches: the room's frames reach the page as socket
// bodies, each body the frames the viewer's own stream socket delivered since the last one, so a turn the case drives
// through the root's services lands in the room as the server sends it to that viewer, a member's frames through the
// member projection included. The reply comes from a scripted own server; every other provider request, such as
// recall's embeddings, goes to the corpus endpoint.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { StreamFrame, StreamFrameFor } from "@orb/contracts/stream";
import { streamConnectInputSchema } from "@orb/contracts/stream";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId, UserId } from "@orb/kit/ids";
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

function isRoomFrame(frame: unknown, chatId: ChatId): frame is StreamFrameFor<"chat"> {
  return isPlainObject(frame) && frame["channel"] === "chat" && frame["chatId"] === chatId;
}

/** Serve the room to the page as `viewer` reads it: the viewer's own stream socket attaches the room, and each socket body
 *  the page asks for waits for frames the last body did not carry. */
export async function relayLiveRoom(page: Page, root: Harness, chatId: ChatId, viewer: UserId = root.ownerId): Promise<AsyncDisposable> {
  const raised: StreamFrame[] = [];
  let served = 0;
  let arrived = Promise.withResolvers<void>();
  const stop = new AbortController();
  const { socketId } = streamConnectInputSchema.parse({ socketId: root.ids.uuid() });
  const socket = (await (await root.internalCallerFor(viewer, stop.signal)).stream.connect({ socketId }))[Symbol.asyncIterator]();
  // The socket's first frame is its ready frame; a room attaches only to a socket that is open.
  await socket.next();
  await (await root.internalCallerFor(viewer)).stream.attach({ socketId, ref: { channel: "chat", chatId } });
  const pump = async (): Promise<void> => {
    for (let next = await socket.next(); !next.done; next = await socket.next()) {
      // The in-process caller yields tRPC's tracked envelope (`[id, frame, marker]`) where its types promise the bare
      // frame; only the room's own frames reach the page.
      const value: unknown = next.value;
      const frame: unknown = Array.isArray(value) ? value[1] : value;
      if (isRoomFrame(frame, chatId)) {
        raised.push(frame);
        arrived.resolve();
      }
    }
  };
  // The socket ends when `stop` aborts; any other end is a fault the case must see at disposal.
  const pumped = pump();
  // Disposal awaits it again and sees the fault; this only keeps an early one from reading as unhandled meanwhile.
  pumped.catch(() => undefined);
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
      // A connection that ended while it waited serves nothing, so the frames stay for the connection that is live.
      if (signal.aborted) {
        return [];
      }
      const fresh = raised.slice(served);
      served = raised.length;
      return fresh;
    },
  });
  return {
    [Symbol.asyncDispose]: async (): Promise<void> => {
      stop.abort();
      await pumped;
    },
  };
}
