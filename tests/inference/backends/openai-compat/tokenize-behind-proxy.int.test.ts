// @subject packages/inference/src/backends/openai-compat/tokens.ts
// A vLLM model behind llama-swap tokenizes at its own server through the proxy's pass-through, since llama-swap serves
// no tokenize route. Each tokenize consumer is here: a turn's word bias, phrase ban and passage counter tokenize there
// with no check, because the turn is about to start the model anyway; the logit-bias editor and a preview's passage
// counter have no turn behind them, so they ask the proxy before each request and never start a stopped model. The
// editor names what the proxy answered for each word it kept back.

import type { ProviderId, TokenizeResult } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, CUSTOM_OPENAI_PROVIDER_ID, primaryRoute, providerIdSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { Resolved } from "@orb/inference";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { plantForeignCatalogSnapshot } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, recordRequest, resolvedFor, toyIds, toyPieces, transcriptConnection, vllmTokenizeResponse } from "@orb/testkit/node/helpers";
import { z } from "zod";
import type { ProxyReadiness } from "#inference/backends/openai-compat/tokenize-copy.ts";
import { PROXY_READINESS, proxySilentLine, TOKENIZER_GATE_REASONS } from "#inference/backends/openai-compat/tokenize-copy.ts";
import { endpointTokensKey } from "#inference/contract/catalog-keys.ts";
import { planTokenCount } from "#inference/plan/tokens.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const BASE_URL = "http://box.local:8703/v1";
const MODEL = "org/qwen3.8-27b:int8";
const UPSTREAM = "/upstream/org/qwen3.8-27b%3Aint8";
const TOKENIZE_PATH = "/tokenize";
const WORD = "hello";
const PHRASE = "her spine";
const MEASURED = "endpoint" satisfies TokenCountMechanism;

const LLAMA_SWAP_MODELS = { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "llama-swap" }] };
const VLLM_MODELS = {
  object: "list",
  data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: "/models/qwen", parent: null, ["max_model_len"]: 262_144, permission: [] }],
};

interface Proxied {
  readonly root: ServerTestHarness;
  readonly connection: Resolved<"chat">;
  /** Every path the edge was asked, in order. */
  readonly asked: string[];
  readonly chats: RecordedRequest[];
  /** The proxy stops the model: `/running` says `stopped` from here on. */
  readonly stop: () => void;
  /** The proxy stops answering `/running` at all. */
  readonly silence: () => void;
  /** The model's server is reloaded with a tokenizer that adds `shift` to every id. */
  readonly reload: (shift: number) => void;
}

/** llama-swap with one loaded vLLM model, and `turns` scripted chat replies. The connection is resolved once with every
 *  fact, as the chat pane's first read is, so it has named the model's server. */
async function proxied(stack: AsyncDisposableStack, turns: number): Promise<Proxied> {
  const asked: string[] = [];
  const chats: RecordedRequest[] = [];
  // biome-ignore lint/nursery/useDisposables: stack.use registers disposal on the caller's `await using` stack.
  const chat = stack.use(openAiServer(chats, () => ({}), turns));
  let running: ProxyReadiness = "ready";
  let shift = 0;
  const root = stack.use(
    await createRuntimeRoot({
      logLevel: "warn",
      providerFetch: async (input, init): Promise<Response> => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        asked.push(path);
        switch (path) {
          case "/v1/models":
            return Response.json(LLAMA_SWAP_MODELS);
          case "/running":
            if (running === "silent") {
              throw new TypeError("fetch failed");
            }
            return Response.json({
              running: [{ model: MODEL, state: running, cmd: "docker start -a llm", proxy: "http://llm:8901", ttl: 10_800 }],
            });
          case `${UPSTREAM}/v1/models`:
            return Response.json(VLLM_MODELS);
          case `${UPSTREAM}${TOKENIZE_PATH}`: {
            const prompt = z.string().parse((await recordRequest(request)).body["prompt"]);
            // A reloaded model tokenizes the same word to the toy ids moved by `shift`.
            return vllmTokenizeResponse(
              prompt,
              toyIds(prompt).map((id) => id + shift),
            );
          }
          case "/v1/chat/completions":
            return chat.execute(request);
          default:
            // Go's `http.NotFound`, as llama-swap answers a route it does not register (its root has no `/tokenize`).
            return new Response("404 page not found\n", { status: 404 });
        }
      },
    }),
  );
  const wired = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: MODEL,
    baseUrl: BASE_URL,
    declared: { kind: "generation" },
  });
  const principal = await root.principalFor(root.ownerId);
  const { resolved } = await root.app.runtime.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: wired.connectionId,
  });
  return {
    root,
    connection: resolvedFor(resolved, "chat"),
    asked,
    chats,
    stop: (): void => {
      running = "stopped";
    },
    silence: (): void => {
      running = "silent";
    },
    reload: (next): void => {
      shift = next;
    },
  };
}

/** One turn on a model the proxy has stopped since the connection named its server; the body it sent. */
async function turnOnStoppedModel(params: UserIntent): Promise<{ readonly body: RecordedRequest["body"] | undefined; readonly asked: readonly string[] }> {
  await using stack = new AsyncDisposableStack();
  const subject = await proxied(stack, 1);
  subject.stop();
  await subject.root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(subject.connection),
    params,
    systemPrompt: { static: "system", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  });
  return { body: subject.chats[0]?.body, asked: [...subject.asked] };
}

async function editorLookup(
  subject: Proxied,
  words: readonly string[] = [WORD],
): Promise<{ readonly result: TokenizeResult; readonly asked: readonly string[] }> {
  const before = subject.asked.length;
  const result = await subject.root.services.connection.tokenizeWords({
    principal: await subject.root.principalFor(subject.root.ownerId),
    target: { kind: "connection", connectionId: subject.connection.connectionId },
    words: [...words],
    signal: new AbortController().signal,
  });
  return { result, asked: subject.asked.slice(before) };
}

test("a turn's word bias tokenizes at the model's own server, even after the proxy stopped it", async () => {
  const { body, asked } = await turnOnStoppedModel({ logitBias: { [WORD]: 5 } });

  expect(body?.["logit_bias"]).toStrictEqual(Object.fromEntries(toyIds(WORD).map((id) => [String(id), 5])));
  expect(asked).toContain(`${UPSTREAM}${TOKENIZE_PATH}`);
  expect(asked).not.toContain(TOKENIZE_PATH);
});

test("a turn's banned phrase is checked at the model's own server and rides as the server's phrase ban", async () => {
  const vllm = BUILTIN_PROVIDERS.find((row) => row.id === VLLM_PROVIDER_ID);
  const banKey = vllm === undefined ? undefined : primaryRoute(vllm).features?.samplerKeys?.bannedStrings;
  const { body, asked } = await turnOnStoppedModel({ bannedStrings: [PHRASE] });

  expect(banKey).toBeDefined();
  expect(body?.[banKey ?? ""]).toStrictEqual([PHRASE]);
  expect(asked).toContain(`${UPSTREAM}${TOKENIZE_PATH}`);
  expect(asked).not.toContain(TOKENIZE_PATH);
});

test("a turn's passage counter counts at the model's own server, even after the proxy stopped it", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await proxied(stack, 0);
  subject.stop();
  const counter = subject.root.app.runtime.catalogs.passageCounter(subject.connection, "turn");

  expect(await counter.count(PHRASE, new AbortController().signal)).toStrictEqual({ tokens: toyIds(PHRASE).length });
  expect(subject.asked).toContain(`${UPSTREAM}${TOKENIZE_PATH}`);
  expect(subject.asked).not.toContain(TOKENIZE_PATH);
});

test("a preview's passage counter counts at a loaded model's own server, and for a stopped model fails with no dial", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await proxied(stack, 0);
  const counter = subject.root.app.runtime.catalogs.passageCounter(subject.connection, "preview");

  // Positive control: while the proxy reports the model loaded, the preview counts at its server.
  expect(await counter.count(PHRASE, new AbortController().signal)).toStrictEqual({ tokens: toyIds(PHRASE).length });
  subject.stop();
  const before = subject.asked.length;
  // The refusal carries the proxy's answer: this model is not one it has loaded.
  await expect(counter.count(PHRASE, new AbortController().signal)).rejects.toMatchObject({ cause: { message: expect.stringContaining(MODEL) } });
  const asked = subject.asked.slice(before);
  expect(asked).toContain("/running");
  expect(asked.filter((path) => path.startsWith("/upstream/") || path === TOKENIZE_PATH)).toStrictEqual([]);
});

test("the logit-bias editor behind llama-swap tokenizes a loaded model's words at its own server", async () => {
  await using stack = new AsyncDisposableStack();
  const { result, asked } = await editorLookup(await proxied(stack, 0));

  expect(result).toStrictEqual({ available: true, words: [{ ok: true, word: WORD, ids: toyIds(WORD), pieces: toyPieces(WORD) }] });
  expect(asked).toContain("/running");
  expect(asked).toContain(`${UPSTREAM}${TOKENIZE_PATH}`);
});

test("the logit-bias editor behind llama-swap dials nothing for a stopped model and says its words are not tokenized", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await proxied(stack, 0);
  subject.stop();
  const { result, asked } = await editorLookup(subject);

  expect(result).toMatchObject({ available: true, words: [{ ok: false, word: WORD }] });
  // Positive control beside the absence: the editor asked the proxy whether the model is loaded.
  expect(asked).toContain("/running");
  expect(asked.filter((path) => path.startsWith("/upstream/") || path === TOKENIZE_PATH)).toStrictEqual([]);
});

test("the logit-bias editor asks the proxy before each word it tokenizes at the model's own server", async () => {
  await using stack = new AsyncDisposableStack();
  const words = [WORD, "world"];
  const { result, asked } = await editorLookup(await proxied(stack, 0), words);

  expect(result).toMatchObject({ available: true, words: words.map((word) => ({ ok: true, word })) });
  const count = (path: string): number => asked.filter((seen) => seen === path).length;
  expect(count(`${UPSTREAM}${TOKENIZE_PATH}`)).toBe(words.length);
  expect(count("/running")).toBe(words.length);
});

type UnreadyAnswer = Exclude<ProxyReadiness, "ready">;

/** How the proxy is made to give each answer that keeps a word from its model's server. */
const GIVE_ANSWER: Readonly<Record<UnreadyAnswer, (subject: Proxied) => void>> = {
  stopped: (subject) => subject.stop(),
  silent: (subject) => subject.silence(),
};
const UNREADY_ANSWERS = PROXY_READINESS.filter((answer): answer is UnreadyAnswer => answer !== "ready");

forEachNonEmpty(UNREADY_ANSWERS, "unready proxy answers", (answer) => {
  test(`the logit-bias editor says why a word is not tokenized when the proxy answers ${answer}`, async () => {
    await using stack = new AsyncDisposableStack();
    const subject = await proxied(stack, 0);
    GIVE_ANSWER[answer](subject);
    const [word] = (await editorLookup(subject)).result.words;

    expect(word).toMatchObject({ ok: false, word: WORD, reason: TOKENIZER_GATE_REASONS[answer] });
  });
});

const LOG_SCAN_LIMIT = 200;
const logEntrySchema = z.object({ providerId: providerIdSchema.optional(), msg: z.string() });

/** The warn entries that say the proxy did not answer about the model, by the provider each names. */
function silentProxyLines(subject: Proxied): (ProviderId | undefined)[] {
  return subject.root.observability.logLines(LOG_SCAN_LIMIT).flatMap((line) => {
    const entry = logEntrySchema.safeParse(JSON.parse(line));
    return entry.success && entry.data.msg.startsWith(proxySilentLine(MODEL)) ? [entry.data.providerId] : [];
  });
}

test("the logit-bias editor logs a proxy that did not answer under the row's provider, and a stopped model is no such line", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await proxied(stack, 0);
  // The control: a proxy that answered that the model is stopped is not a silent proxy.
  subject.stop();
  await editorLookup(subject);
  expect(silentProxyLines(subject)).toEqual([]);

  subject.silence();
  await editorLookup(subject);
  expect(silentProxyLines(subject)).toEqual([subject.connection.providerId]);
});

test("Inspect drops the words the model's own server tokenized, so the editor asks the reloaded server again", async () => {
  await using stack = new AsyncDisposableStack();
  // Inspect asks the model one chat probe.
  const subject = await proxied(stack, 1);
  const shift = 1000;
  // The control: the first lookup holds the loaded server's ids.
  expect((await editorLookup(subject)).result.words).toMatchObject([{ ok: true, ids: toyIds(WORD) }]);
  subject.reload(shift);
  await subject.root.services.connection.inspectEndpoint({
    principal: await subject.root.principalFor(subject.root.ownerId),
    connectionId: subject.connection.connectionId,
    signal: new AbortController().signal,
  });

  expect((await editorLookup(subject)).result.words).toMatchObject([{ ok: true, ids: toyIds(WORD).map((id) => id + shift) }]);
});

const STORED_AT = 1;
const UPSTREAM_TOKENIZE = `${UPSTREAM}${TOKENIZE_PATH}`;

/** The store key of the model's lookups on the server its connection tokenizes at. */
function lexiconKeyOf(subject: Proxied): string {
  const plan = planTokenCount(subject.connection);
  if (plan.mechanism !== MEASURED) {
    throw new Error("the connection counts by estimate, so it keeps no lexicon");
  }
  return endpointTokensKey(plan.endpoint.serverUrl, plan.endpoint.model);
}

test("a lexicon the store holds is read back without a second dial, and a word it lacks is asked once and stored beside it", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await proxied(stack, 0);
  const stored = { ids: [901, 902], pieces: ["he", "llo"] };
  await plantForeignCatalogSnapshot(subject.root, lexiconKeyOf(subject), JSON.stringify([[WORD, stored]]), STORED_AT);

  const { result, asked } = await editorLookup(subject, [WORD, "world"]);
  expect(result).toStrictEqual({
    available: true,
    words: [
      { ok: true, word: WORD, ...stored },
      { ok: true, word: "world", ids: toyIds("world"), pieces: toyPieces("world") },
    ],
  });
  // The persisted word is served as stored; only the word it lacked dials the model's server.
  expect(asked.filter((path) => path === UPSTREAM_TOKENIZE)).toHaveLength(1);
});

test("a lexicon the store holds as cut-off text is no lexicon: the word is tokenized again and the store is rewritten whole", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await proxied(stack, 0);
  const key = lexiconKeyOf(subject);
  await plantForeignCatalogSnapshot(subject.root, key, '[["hello",{"ids":[901,9', STORED_AT);

  const { result, asked } = await editorLookup(subject);
  expect(result).toStrictEqual({ available: true, words: [{ ok: true, word: WORD, ids: toyIds(WORD), pieces: toyPieces(WORD) }] });
  expect(asked.filter((path) => path === UPSTREAM_TOKENIZE)).toHaveLength(1);
  const rewritten = (await subject.root.services.settings.getGlobalSetting(key))?.value;
  expect(JSON.parse(z.string().parse(rewritten))).toStrictEqual([[WORD, { ids: toyIds(WORD), pieces: toyPieces(WORD) }]]);
});
