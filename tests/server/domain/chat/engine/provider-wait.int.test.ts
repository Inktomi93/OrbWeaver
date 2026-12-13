// @subject packages/server/src/domain/chat/engine/provider-wait.ts
// A turn whose provider answers nothing past the notice delay tells the room it is waiting, once, and is never ended
// for it: a large local model's cold start keeps its turn inside the idle window, then streams as usual.
import type { ChatBusEvent, ProviderWaitPhase } from "@orb/contracts/chat";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { finiteReplies, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { PROVIDER_WAIT_NOTICE_MS } from "#server/domain/chat/engine/provider-wait.ts";

const REPLY = "The engine hums awake.";
// A large local model loading from disk: minutes, not seconds, and still inside the idle window.
const COLD_START_MS = 120_000;
// Under the case budget, so a turn that never settles fails here with its own message.
const POLL = { timeout: 3000, interval: 10 } as const;
// One step of the root's scheduler while the released turn settles.
const TICK_MS = 1000;
const STATUS_RATE_LIMITED = HTTP_STATUS.tooManyRequests;

type Observed = Extract<ChatBusEvent, { type: "providerWait" | "delta" | "turnAborted" }>;

test("a slow first token is named once and waited out, never ended early", async () => {
  using plan = finiteReplies("cold start", [REPLY]);
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused finite reply fallback",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: plan.take(), toolCalls: [], usage: { promptTokens: 4, completionTokens: 2 } }),
  });
  const dispatched = Promise.withResolvers<void>();
  const loaded = Promise.withResolvers<void>();
  let dispatches = 0;
  await using h = await createChatRoot({
    memoryEnabled: false,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
        dispatches += 1;
        dispatched.resolve();
        await loaded.promise;
      }
      return await corpus.execute(request);
    },
  });
  // Disposed before the root, so a failed assertion lets the held request finish and the root's disposal does not
  // turn that failure into a case timeout.
  using release = new DisposableStack();
  release.defer(() => loaded.resolve());
  const seen: Observed[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.chatId === h.chatId && (event.type === "providerWait" || event.type === "delta" || event.type === "turnAborted")) {
        seen.push(event);
      }
    }),
  );

  let outcome: Awaited<ReturnType<typeof h.root.services.chat.send>> | undefined;
  const turn = h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Wake up." }).then((settled) => {
    outcome = settled;
  });
  await dispatched.promise;
  h.root.timers.advance(PROVIDER_WAIT_NOTICE_MS - 1);
  expect(seen).toEqual([]);
  h.root.timers.advance(1);
  await expect.poll(() => seen.map((event) => event.type), POLL).toEqual(["providerWait"]);
  const [waiting] = seen;
  expect(waiting).toMatchObject({ type: "providerWait", phase: "waiting" });

  h.root.timers.advance(COLD_START_MS);
  expect(seen).toEqual([waiting]);

  loaded.resolve();
  // Tick the root's scheduler while the turn finishes, so a retry or backoff a stall bound armed would run rather than hang.
  await expect
    .poll(() => {
      h.root.timers.advance(TICK_MS);
      return outcome;
    }, POLL)
    .toMatchObject({ aborted: false });
  await turn;
  // The one request the model was loading for is the one that answered: nothing ended it and sent another.
  expect(dispatches).toBe(1);
  // `started` lands once, ahead of the first token, and nothing ended the turn.
  const [first, second, third] = seen;
  expect([first, second]).toEqual([waiting, { type: "providerWait", chatId: h.chatId, turnId: waiting?.turnId, phase: "started" }]);
  expect(third).toMatchObject({ type: "delta", turnId: waiting?.turnId });
  expect(seen.filter((event) => event.type === "providerWait")).toHaveLength(2);
  expect(nonEmpty(seen).filter((event) => event.type === "turnAborted")).toEqual([]);
  await h.root.settleBackground();
});

test("a provider that answers before the notice delay names no wait", async () => {
  using plan = finiteReplies("warm provider", [REPLY]);
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused finite reply fallback",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: plan.take(), toolCalls: [], usage: { promptTokens: 4, completionTokens: 2 } }),
  });
  await using h = await createChatRoot({ memoryEnabled: false, providerFetch: corpus.execute });
  const waits: ChatBusEvent[] = [];
  const deltas: ChatBusEvent[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.chatId === h.chatId && event.type === "providerWait") {
        waits.push(event);
      }
      if (event.chatId === h.chatId && event.type === "delta") {
        deltas.push(event);
      }
    }),
  );
  expect(await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Wake up." })).toMatchObject({ aborted: false });
  h.root.timers.advance(PROVIDER_WAIT_NOTICE_MS);
  // The positive control: the turn streamed through the same subscription that saw no wait.
  expect(deltas.length).toBeGreaterThan(0);
  expect(waits).toEqual([]);
  await h.root.settleBackground();
});

interface RetriedTurn {
  /** The statuses the room had been told when the request sat in its retry wait. */
  readonly whileWaiting: readonly ProviderWaitPhase[];
  /** The statuses once the retried request had answered its headers but not yet sent a byte of its reply. */
  readonly whileAnswered: readonly ProviderWaitPhase[];
  readonly settled: readonly Observed[];
}

/** One turn over an OpenAI-compatible endpoint that refuses its first request with `status`, then answers the second:
 *  the headers at once, the body only when the case lets it through. */
async function retriedTurn(status: number, counts: { readonly waiting: number; readonly answered: number }): Promise<RetriedTurn> {
  using plan = finiteReplies("retried", [REPLY]);
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused finite reply fallback",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: plan.take(), toolCalls: [], usage: { promptTokens: 4, completionTokens: 2 } }),
  });
  const bodyReleased = Promise.withResolvers<void>();
  let dispatches = 0;
  await using h = await createChatRoot({
    memoryEnabled: false,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
        return await corpus.execute(request);
      }
      dispatches += 1;
      if (dispatches === 1) {
        return Response.json({ error: { message: "upstream refused the request", type: "server_error" } }, { status });
      }
      const answered = await corpus.execute(request);
      const held = answered.body?.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          async transform(chunk, controller) {
            await bodyReleased.promise;
            controller.enqueue(chunk);
          },
        }),
      );
      return new Response(held, answered);
    },
  });
  using release = new DisposableStack();
  release.defer(() => bodyReleased.resolve());
  const seen: Observed[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.chatId === h.chatId && (event.type === "providerWait" || event.type === "delta" || event.type === "turnAborted")) {
        seen.push(event);
      }
    }),
  );
  const phases = (): ProviderWaitPhase[] => seen.flatMap((event) => (event.type === "providerWait" ? [event.phase] : []));

  let outcome: Awaited<ReturnType<typeof h.root.services.chat.send>> | undefined;
  const turn = h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Wake up." }).then((settled) => {
    outcome = settled;
  });
  await expect.poll(() => phases().length, POLL).toBe(counts.waiting);
  const whileWaiting = phases();
  expect(outcome).toBeUndefined();
  // The retry's backoff runs on the root's scheduler: step it until the second request is out.
  await expect
    .poll(() => {
      h.root.timers.advance(TICK_MS);
      return dispatches;
    }, POLL)
    .toBe(2);
  // Let the second request's headers reach the runner. Its body is held, so nothing has streamed.
  await new Promise<void>((resolve) => setImmediate(resolve));
  await expect.poll(() => phases().length, POLL).toBe(counts.answered);
  const whileAnswered = phases();
  expect(nonEmpty(seen).filter((event) => event.type === "delta")).toEqual([]);
  bodyReleased.resolve();
  await expect
    .poll(() => {
      h.root.timers.advance(TICK_MS);
      return outcome;
    }, POLL)
    .toMatchObject({ aborted: false });
  await turn;
  await h.root.settleBackground();
  return { whileWaiting, whileAnswered, settled: seen };
}

test("a rate-limited request says so while it waits to retry, and stops saying so once the provider answers", async () => {
  const { whileWaiting, whileAnswered, settled } = await retriedTurn(STATUS_RATE_LIMITED, { waiting: 2, answered: 3 });
  expect(whileWaiting).toEqual(["retrying", "rateLimited"]);
  // The limit lifted with the retried request's headers, before a byte of its reply.
  expect(whileAnswered).toEqual(["retrying", "rateLimited", "started"]);
  expect(settled.filter((event) => event.type === "delta").length).toBeGreaterThan(0);
  expect(settled.findIndex((event) => event.type === "delta")).toBeGreaterThan(
    settled.findIndex((event) => event.type === "providerWait" && event.phase === "started"),
  );
});

test("a retried request keeps saying so until the retry's first chunk arrives", async () => {
  const { whileWaiting, whileAnswered, settled } = await retriedTurn(HTTP_STATUS.serviceUnavailable, { waiting: 1, answered: 1 });
  expect(whileWaiting).toEqual(["retrying"]);
  // Headers alone do not end a retry note: only the reply's first chunk does.
  expect(whileAnswered).toEqual(["retrying"]);
  const kinds = settled.map((event) => (event.type === "providerWait" ? event.phase : event.type));
  expect(kinds.slice(0, 3)).toEqual(["retrying", "started", "delta"]);
});
