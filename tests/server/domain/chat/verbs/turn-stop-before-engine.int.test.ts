// @subject packages/server/src/domain/chat/verbs/turn.ts
// A turn registers its Stop handle before it resolves its connection and gathers its context, so a Stop that lands
// while either one waits on a provider ends that call at once, and the turn ends aborted with nothing written and no
// generation sent. The resolve is held on a detecting row's first server probe, the gather on its recall query embed.
import { createCharacterSchema } from "@orb/contracts/character";
import type { TurnOutcome } from "@orb/contracts/chat";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { makePromptConfig, nonEmpty } from "@orb/testkit/iso";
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
  SUMMARIZE_TRANSCRIPT_MARKER,
  summaryReply,
} from "@orb/testkit/node/composed";

const GENERATION_PATH = "/chat/completions";
const DETECT_PATH = "/v1/models";
const EMBED_PATH = "/embeddings";
// A context small enough that the earlier scenes fall out of the live window, so recall has digests to rank.
const RECALL_INTENT = { maxContextTokens: 4096, maxOutputTokens: 64 } as const;
// Under the case budget, so a Stop that never reaches the held call fails here with its own message.
const POLL = { timeout: 3000, interval: 10 } as const;

/** A room whose provider holds the first request matching `held` once the case arms it, until that request is aborted. */
interface HeldRoom extends ChatRoot {
  /** Arm the hold for the next request on `path` whose body carries `carrying`; resolves with it once it arrives. */
  readonly holdNext: (method: string, path: string, carrying?: string) => Promise<Request>;
  /** The generation requests the provider received. */
  readonly generations: () => number;
}

/** With `recall`, memory is on and the room holds earlier scenes whose digests are indexed, so a turn's gather embeds a
 *  recall query. */
async function heldRoom(options: { readonly recall: boolean } = { recall: false }): Promise<HeldRoom> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: (body): string =>
      body.includes(SUMMARIZE_TRANSCRIPT_MARKER)
        ? summaryReply({ anchor: "An earlier ledger scene", facts: "The keeper remembers the earlier orbital ledger scene.", keywords: ["ledger"] })
        : "The keeper answers.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  let armed: { readonly method: string; readonly path: string; readonly carrying: string; readonly arrived: PromiseWithResolvers<Request> } | null = null;
  let generations = 0;
  // A held request the turn never aborts is let go at disposal, so a failed case does not hang the root's teardown.
  const released = Promise.withResolvers<void>();
  await using construction = new AsyncDisposableStack();
  construction.defer(() => released.resolve());
  const h = construction.use(
    await createChatRoot({
      ...(options.recall
        ? {
            memoryEnabled: true,
            promptConfig: makePromptConfig({ params: RECALL_INTENT }),
            memoryDefaults: { mode: "mixC", blockSize: 2, verbatimWindow: 0, maxTier: 0 },
            transcript: Array.from({ length: 12 }, (_, index) => ({
              role: "assistant" as const,
              content: `Earlier ledger scene ${index + 1}: ${"orbital ledger ballast ".repeat(160)}`,
            })),
          }
        : { memoryEnabled: false }),
      server: { startJobs: false },
      characters: [createCharacterSchema.parse({ handle: "keeper", name: "Keeper", description: "Keeper tends the ledger room." })],
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const { pathname } = new URL(request.url);
        if (pathname.endsWith(GENERATION_PATH)) {
          generations += 1;
        }
        const hold = armed;
        if (hold !== null && request.method === hold.method && pathname.endsWith(hold.path) && (await request.clone().text()).includes(hold.carrying)) {
          armed = null;
          hold.arrived.resolve(request);
          await Promise.race([new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve(), { once: true })), released.promise]);
          request.signal.throwIfAborted();
        }
        return await corpus.execute(request);
      },
    }),
  );
  if (options.recall) {
    await indexRecall(h, construction);
  }
  const lifetime = construction.move();
  return {
    ...h,
    holdNext: (method, path, carrying = ""): Promise<Request> => {
      const arrived = Promise.withResolvers<Request>();
      armed = { method, path, carrying, arrived };
      return arrived.promise;
    },
    generations: () => generations,
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

/** Digest the room's earlier scenes and index them on the owner's encoder, then prove a scoped query reaches them. */
async function indexRecall(h: ChatRoot, construction: AsyncDisposableStack): Promise<void> {
  await h.caller.connection.setBinding({ task: "rerank", connectionId: null });
  const first = nonEmpty(h.characters)[0];
  const built = await h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: first.id });
  expect(built.aborted).toBe(false);
  await h.root.settleBackground();
  const runAdmittedWorkload = h.root.runAdmittedWorkload;
  if (runAdmittedWorkload === undefined) {
    throw new Error("the room has no admitted-workload driver");
  }
  const workloads = new AbortController();
  construction.defer(() => workloads.abort());
  for (const input of [
    { kind: "index", params: { source: "text" } },
    { kind: "memory-backfill", params: {} },
    { kind: "databank-reindex", params: { scope: { kind: "owner" }, mode: "chunk-embed" } },
  ] as const) {
    const job = await h.caller.workloads.start({ input, mode: "singular" });
    await runAdmittedWorkload(job.id, workloads.signal);
    expect(await h.caller.workloads.get({ id: job.id })).toMatchObject({ status: "succeeded" });
  }
  const queryable = await h.caller.search.search({
    query: "orbital ledger",
    over: "digests",
    scope: { kind: "chat", chatId: h.chatId },
    topN: 1,
    rerank: false,
  });
  expect(queryable).toMatchObject({ over: "digests", hits: [expect.anything()] });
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

// Red under a gather that ignores the turn's Stop: the recall embed runs to its answer, so the poll above times out.
test("Stop during a send's context gather aborts the held recall query embed and writes nothing", async () => {
  await using h = await heldRoom({ recall: true });
  const before = { generations: h.generations(), canon: await readRoomCanon(h.root, h.owner, h.chatId) };
  const query = "What does the orbital ledger say?";
  const held = h.holdNext("POST", EMBED_PATH, query);
  const turn = h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: query });
  // The control: the held embed is the gather's, sent before any generation of this turn.
  await held;
  expect(h.generations()).toBe(before.generations);
  const outcome = await stopWhileHeld(h, held, turn);
  expect(outcome).toMatchObject({ messages: [], aborted: true, abortReason: "user" });
  expect(h.generations()).toBe(before.generations);
  expect(await readRoomCanon(h.root, h.owner, h.chatId)).toEqual(before.canon);
});
