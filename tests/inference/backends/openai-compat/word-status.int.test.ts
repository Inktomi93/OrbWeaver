// @subject packages/inference/src/backends/openai-compat/phrase-ban.ts
// @subject packages/server/src/domain/connection/verbs/resolve.ts
// The Word lists status read through the composed root's router (D358): what a turn on the owner's Chat connection does
// with each entry, read before any turn. On a row that opts into the native ban a ban is cut and asked again and a
// push-down is cut once; on a row without it a phrase rides the server's own ban when the server can ban it, and says
// why not when it cannot; a word bias the server's tokenizer cannot answer is not used; a metered row uses none of it;
// and an owner with no Chat model reads no connection. Only the server's `/tokenize` is scripted.
import { OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { WordStatus, WordStatusReason, WordStatusResult } from "@orb/contracts/word-lists";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import { expect, test } from "@orb/testkit/node";
import { toyIds, toyPieces } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "org/model";
const SERVER_URL = "http://box.local:8080/v1";
const TOKENIZE_PATH = "/tokenize";
const ONE_TOKEN = "a";
const PHRASE = "a testament to";
const SOFT = "barely above a whisper";
const BOOST = "gently";
const UNREADABLE = "unreadable";

const ENTRIES = [
  { phrase: ONE_TOKEN, effect: WORD_EFFECT_BAN },
  { phrase: PHRASE, effect: WORD_EFFECT_BAN },
  { phrase: SOFT, effect: -30 },
  { phrase: BOOST, effect: 20 },
] as const;

const contentSchema = z.object({ content: z.string() }).strip();
const promptSchema = z.object({ prompt: z.string() }).strip();

interface StatusSpec {
  readonly providerId: "llama-cpp" | typeof VLLM_PROVIDER_ID | typeof OPENROUTER_PROVIDER_ID;
  readonly declaredFeatures: Parameters<typeof wireConnection>[1]["declaredFeatures"];
  readonly entries?: readonly { readonly phrase: string; readonly effect: number }[];
  /** The api the connection pins; absent takes the row's first chat route. */
  readonly api?: "responses";
}

// A tokenizer that answers every word but `UNREADABLE`, in llama.cpp's shape or vLLM's.
async function tokenize(request: Request): Promise<Response> {
  const body: unknown = await request.json();
  const llama = contentSchema.safeParse(body);
  const text = llama.success ? llama.data.content : promptSchema.parse(body).prompt;
  if (text.includes(UNREADABLE)) {
    return new Response("tokenizer down", { status: 500 });
  }
  const ids = toyIds(text);
  return llama.success
    ? Response.json({ tokens: toyPieces(text).map((piece, index) => ({ id: ids[index], piece })) })
    : Response.json({ tokens: ids, ["token_strs"]: toyPieces(text) });
}

async function statusOn(
  spec: StatusSpec,
): Promise<{ readonly connection: WordStatusResult["connection"]; readonly metered: boolean; readonly entries: readonly WordStatus[] }> {
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      return new URL(request.url).pathname.endsWith(TOKENIZE_PATH) ? await tokenize(request) : new Response("not found", { status: 404 });
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: spec.providerId,
    model: MODEL,
    ...(spec.providerId === "llama-cpp" || spec.providerId === VLLM_PROVIDER_ID ? { baseUrl: SERVER_URL } : {}),
    declaredFeatures: spec.declaredFeatures,
    ...(spec.api === undefined ? {} : { api: spec.api }),
    capability: generationCapability({
      reasoning: { mode: "none", enabled: false },
      sampling: { temperature: { min: 0, max: 2 }, logitBias: true, bannedStrings: true },
      turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
    }),
  });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.setBinding({ task: "chat", connectionId: connection.connectionId });
  const read = await caller.wordLists.status({ entries: [...(spec.entries ?? ENTRIES)] });
  return { connection: read.connection, metered: read.metered, entries: read.entries };
}

const routed = (phrase: string, route: Exclude<WordStatus["route"], "unused">): WordStatus => ({ phrase, route, reason: null });
const unused = (phrase: string, reason: WordStatusReason): WordStatus => ({ phrase, route: "unused", reason });

test("on a row that opts into the native ban, a ban is cut, a push-down is cut once, and a boost rides as bias", async () => {
  const read = await statusOn({
    providerId: "llama-cpp",
    declaredFeatures: { phraseBan: true, tokenizeApi: "llama-cpp", bannedStringsSpelling: "logit-bias-ban" },
  });
  expect(read.connection).toEqual({ label: expect.any(String), model: expect.any(String) });
  expect(read.metered).toBe(false);
  expect(read.entries).toEqual([routed(ONE_TOKEN, "native-ban"), routed(PHRASE, "native-ban"), routed(SOFT, "native-push"), routed(BOOST, "bias")]);
});

test("without the opt-in a ban rides the server's own ban only where the server can ban it, and a push-down is a bias", async () => {
  const read = await statusOn({ providerId: "llama-cpp", declaredFeatures: { tokenizeApi: "llama-cpp", bannedStringsSpelling: "logit-bias-ban" } });
  expect(read.entries).toEqual([routed(ONE_TOKEN, "server-ban"), unused(PHRASE, "one-token-only"), routed(SOFT, "bias"), routed(BOOST, "bias")]);
});

test("a word bias the server's tokenizer cannot answer is not used, and the words it answers ride", async () => {
  const read = await statusOn({
    providerId: VLLM_PROVIDER_ID,
    declaredFeatures: { tokenizeApi: "vllm", bannedStringsSpelling: "vllm-bad-words" },
    entries: [
      { phrase: UNREADABLE, effect: -30 },
      { phrase: BOOST, effect: 20 },
    ],
  });
  expect(read.entries).toEqual([unused(UNREADABLE, "not-tokenized"), routed(BOOST, "bias")]);
});

test("a route whose sampling plan sends neither word bias nor banned phrases uses none of the lists, though its model states both", async () => {
  // vLLM's Responses route carries only temperature and top_p; the same server's chat route is the control above.
  const read = await statusOn({
    providerId: VLLM_PROVIDER_ID,
    api: "responses",
    declaredFeatures: { tokenizeApi: "vllm", bannedStringsSpelling: "vllm-bad-words" },
  });
  expect(read.entries).toEqual(ENTRIES.map(({ phrase }) => unused(phrase, "not-taken")));
});

test("a metered row uses none of the lists, and an owner with no Chat model reads no connection", async () => {
  const metered = await statusOn({ providerId: OPENROUTER_PROVIDER_ID, declaredFeatures: { phraseBan: true } });
  expect(metered.metered).toBe(true);
  expect(metered.entries).toEqual(ENTRIES.map(({ phrase }) => unused(phrase, "metered")));

  await using root = await createRuntimeRoot({ providerFetch: async () => new Response("not found", { status: 404 }) });
  const caller = await root.internalCallerFor(root.ownerId);
  expect(await caller.wordLists.status({ entries: [...ENTRIES] })).toEqual({ connection: null, metered: false, antislop: false, entries: [] });
});
