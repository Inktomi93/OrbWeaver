// @subject packages/server/src/domain/chat/verbs/turn.ts
// A turn registers its Stop handle before it resolves its connection and gathers its context, so a Stop that lands
// while either one waits on a provider ends that call at once, and the turn ends aborted with nothing written and no
// generation sent. The resolve is held on a detecting row's first server probe.
import { createCharacterSchema } from "@orb/contracts/character";
import type { TurnOutcome } from "@orb/contracts/chat";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { nonEmpty } from "@orb/testkit/iso";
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
  readRoomCanon,
} from "@orb/testkit/node/composed";

const GENERATION_PATH = "/chat/completions";
const DETECT_PATH = "/v1/models";
// Under the case budget, so a Stop that never reaches the held call fails here with its own message.
const POLL = { timeout: 3000, interval: 10 } as const;

/** A room whose provider holds the first request matching `held` once the case arms it, until that request is aborted. */
interface HeldRoom extends ChatRoot {
  /** Arm the hold for the next request on `path`; resolves with that request once it arrives. */
  readonly holdNext: (method: string, path: string) => Promise<Request>;
  /** The generation requests the provider received. */
  readonly generations: () => number;
}

async function heldRoom(): Promise<HeldRoom> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The keeper answers.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  let armed: { readonly method: string; readonly path: string; readonly arrived: PromiseWithResolvers<Request> } | null = null;
  let generations = 0;
  // A held request the turn never aborts is let go at disposal, so a failed case does not hang the root's teardown.
  const released = Promise.withResolvers<void>();
  await using construction = new AsyncDisposableStack();
  construction.defer(() => released.resolve());
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      characters: [createCharacterSchema.parse({ handle: "keeper", name: "Keeper", description: "Keeper tends the ledger room." })],
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const { pathname } = new URL(request.url);
        if (pathname.endsWith(GENERATION_PATH)) {
          generations += 1;
        }
        const hold = armed;
        if (hold !== null && request.method === hold.method && pathname.endsWith(hold.path)) {
          armed = null;
          hold.arrived.resolve(request);
          await Promise.race([new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve(), { once: true })), released.promise]);
          request.signal.throwIfAborted();
        }
        return await corpus.execute(request);
      },
    }),
  );
  const lifetime = construction.move();
  return {
    ...h,
    holdNext: (method, path): Promise<Request> => {
      const arrived = Promise.withResolvers<Request>();
      armed = { method, path, arrived };
      return arrived.promise;
    },
    generations: () => generations,
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

/** Bind the room to a fresh detecting row: its first resolve probes the server before any fact is read. */
async function bindDetectingRow(h: ChatRoot): Promise<void> {
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", server: { detectServer: true } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

/** Press Stop once `held` arrives, then read what the turn did: the held call ends aborted, and so does the turn. */
async function stopWhileHeld(h: HeldRoom, held: Promise<Request>, turn: Promise<TurnOutcome>): Promise<TurnOutcome> {
  const request = await held;
  await h.root.services.chat.abort({ principal: h.owner, chatId: h.chatId });
  await expect.poll(() => request.signal.aborted, POLL).toBe(true);
  return await turn;
}

// Red on the resolve under the background signal: the probe is never aborted, so the poll above times out.
test("Stop during a send's connection resolve aborts the held server probe and writes nothing", async () => {
  await using h = await heldRoom();
  await bindDetectingRow(h);
  const held = h.holdNext("GET", DETECT_PATH);
  const outcome = await stopWhileHeld(h, held, h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Read the ledger." }));
  expect(outcome).toMatchObject({ messages: [], aborted: true, abortReason: "user" });
  expect(h.generations()).toBe(0);
  expect(await readRoomCanon(h.root, h.owner, h.chatId)).toEqual([]);
});

// A swipe resolves through the shared turn base, after its slot opened: the Stop closes that slot as the user's.
test("Stop during a swipe's connection resolve aborts the held server probe and closes the slot as stopped", async () => {
  await using h = await heldRoom();
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Read the ledger." });
  const reply = nonEmpty(sent.messages.filter((message) => message.role === "assistant"))[0];
  const before = h.generations();
  await bindDetectingRow(h);
  const held = h.holdNext("GET", DETECT_PATH);
  const events = await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId });
  const outcome = await stopWhileHeld(h, held, h.root.services.chat.swipe({ principal: h.owner, chatId: h.chatId, messageId: reply.id }));
  expect(outcome).toMatchObject({ messages: [], aborted: true, abortReason: "user" });
  expect(h.generations()).toBe(before);
  const later = (await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId })).slice(events.length).map(({ event }) => event);
  expect(later).toContainEqual(expect.objectContaining({ type: "turnAborted", reason: "user" }));
});
