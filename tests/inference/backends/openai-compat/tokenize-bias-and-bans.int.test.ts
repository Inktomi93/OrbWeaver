// @subject packages/inference/src/backends/openai-compat/tokens.ts
// A turn's word-keyed logit bias and banned phrases are made sendable at the model's own tokenizer: a server that takes
// ids only is sent each word's ids, one that takes word keys is sent the words as written, a word the tokenizer could
// not answer for is dropped with a warning that names it, and a phrase the server cannot ban as a sequence is dropped
// with a warning that says how many still rode. Id keys pass through without a tokenize call.
import { CUSTOM_OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, recordRequest, toyIds, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "org/model";
const VLLM_URL = "http://box.local:8000/v1";
const LLAMA_URL = "http://box.local:8080/v1";
const CUSTOM_URL = "http://box.local:9000/v1";

type Tokenize = (prompt: string) => Response;

interface Turn {
  readonly body: RecordedRequest["body"];
  readonly events: readonly ChatEvent[];
  readonly tokenized: readonly string[];
}

/** The ids vLLM's `/tokenize` states for each word: the toy ids of the word. */
const vllmIds: Tokenize = (prompt) => Response.json({ tokens: toyIds(prompt), ["token_strs"]: null });

/** One turn on `providerId` at `baseUrl`, with a server whose `/tokenize` answers per `tokenize`. */
async function turn(
  providerId: typeof VLLM_PROVIDER_ID | "llama-cpp" | typeof CUSTOM_OPENAI_PROVIDER_ID,
  baseUrl: string,
  params: Parameters<typeof runTurn>[1],
  tokenize: Tokenize = vllmIds,
): Promise<Turn> {
  return await runTurn({ providerId, baseUrl }, params, tokenize);
}

async function runTurn(
  target: { readonly providerId: typeof VLLM_PROVIDER_ID | "llama-cpp" | typeof CUSTOM_OPENAI_PROVIDER_ID; readonly baseUrl: string },
  params: { readonly logitBias?: Record<string, number>; readonly bannedStrings?: string[] },
  tokenize: Tokenize,
): Promise<Turn> {
  const chats: RecordedRequest[] = [];
  const tokenized: string[] = [];
  using chat = openAiServer(chats, () => ({}));
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (path === "/tokenize") {
        const sent = (await recordRequest(request)).body;
        // vLLM names the text `prompt`, llama.cpp `content`.
        const prompt = z.string().parse(sent["prompt"] ?? sent["content"]);
        tokenized.push(prompt);
        return tokenize(prompt);
      }
      return path === "/v1/chat/completions" ? chat.execute(request) : new Response("not found", { status: 404 });
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: target.providerId,
    model: MODEL,
    baseUrl: target.baseUrl,
    capability: generationCapability({ sampling: { logitBias: true, bannedStrings: true } }),
  });
  const result = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params,
    systemPrompt: { static: "system", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  });
  const [first] = chats;
  if (first === undefined) {
    throw new Error("the turn reached no chat endpoint");
  }
  return { body: first.body, events: result.events, tokenized };
}

const warnings = (events: readonly ChatEvent[], knob: string): ChatEvent[] =>
  events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped && event.knob === knob);

test("a server that takes ids only is sent each word's ids, an id key passes through untokenized, and the word is asked once", async () => {
  const { body, tokenized } = await turn(VLLM_PROVIDER_ID, VLLM_URL, { logitBias: { hello: 5, "42": -1 } });

  expect(body["logit_bias"]).toStrictEqual({ ...Object.fromEntries(toyIds("hello").map((id) => [String(id), 5])), "42": -1 });
  expect(tokenized).toStrictEqual(["hello"]);
});

test("a word the tokenizer could not answer for is dropped with a warning that names it, while the other words ride", async () => {
  const flaky: Tokenize = (prompt) => (prompt === "oops" ? new Response("boom", { status: 500 }) : vllmIds(prompt));
  const { body, events } = await turn(VLLM_PROVIDER_ID, VLLM_URL, { logitBias: { hello: 5, oops: 3 } }, flaky);

  expect(body["logit_bias"]).toStrictEqual(Object.fromEntries(toyIds("hello").map((id) => [String(id), 5])));
  const dropped = warnings(events, "logitBias");
  expect(dropped).toHaveLength(1);
  expect(dropped[0]).toMatchObject({
    code: WARNING_CODE.samplingKnobDropped,
    knob: "logitBias",
    message: expect.stringContaining('logitBias entry "oops" ignored:'),
  });
});

test("a server whose own bias takes word keys is sent the words as written with no tokenize call", async () => {
  const { body, tokenized } = await turn("llama-cpp", LLAMA_URL, { logitBias: { hello: 5 } });

  expect(body["logit_bias"]).toStrictEqual({ hello: 5 });
  expect(tokenized).toStrictEqual([]);
});

test("a row that names no tokenize endpoint drops every word with the reason, and an id key still rides", async () => {
  const { body, events, tokenized } = await turn(CUSTOM_OPENAI_PROVIDER_ID, CUSTOM_URL, { logitBias: { hello: 5, "7": 2 } });

  expect(body["logit_bias"]).toStrictEqual({ "7": 2 });
  expect(warnings(events, "logitBias")).toMatchObject([{ message: 'logitBias entry "hello" ignored: this endpoint\'s row names no tokenize endpoint' }]);
  expect(tokenized).toStrictEqual([]);
});

test("a vLLM phrase ban keeps the phrases whose space-led form is as long and starts elsewhere, and says how many were dropped", async () => {
  // "kept" tokenizes to [1, 2] bare and [3, 2] space-led; "fused" gains a token when space-led; "same" starts on the same
  // token either way.
  const ids = new Map<string, number[]>([
    ["kept", [1, 2]],
    [" kept", [3, 2]],
    ["fused", [4, 5]],
    [" fused", [6, 7, 8]],
    ["same", [1, 2]],
    [" same", [1, 5]],
  ]);
  const byText: Tokenize = (prompt) => Response.json({ tokens: ids.get(prompt) ?? [], ["token_strs"]: null });
  const { body, events } = await turn(VLLM_PROVIDER_ID, VLLM_URL, { bannedStrings: ["kept", "fused", "same"] }, byText);

  expect(Object.values(body)).toContainEqual(["kept"]);
  expect(warnings(events, "bannedStrings")).toMatchObject([{ cause: "sequence", partial: { dropped: 2, sent: 1 } }]);
});

test("a phrase whose tokenizer did not answer is dropped with the tokenizer named as the cause", async () => {
  const down: Tokenize = () => new Response("boom", { status: 500 });
  const { body, events } = await turn(VLLM_PROVIDER_ID, VLLM_URL, { bannedStrings: ["her spine"] }, down);

  expect(Object.values(body)).not.toContainEqual(["her spine"]);
  const [dropped] = warnings(events, "bannedStrings");
  expect(dropped).toMatchObject({ cause: "tokenizer" });
  expect(dropped).not.toHaveProperty("partial");
});

test("a llama.cpp phrase ban keeps a one-token phrase as a banned bias entry and drops a longer one as a sequence", async () => {
  const pieces: Tokenize = (prompt) =>
    Response.json({
      tokens: (prompt === "one"
        ? [{ id: 9, piece: "one" }]
        : [
            { id: 1, piece: "t" },
            { id: 2, piece: "wo" },
          ]
      ).map((token) => token),
    });
  const { body, events } = await turn("llama-cpp", LLAMA_URL, { bannedStrings: ["one", "two"] }, pieces);

  expect(body["logit_bias"]).toStrictEqual({ one: false });
  expect(warnings(events, "bannedStrings")).toMatchObject([{ cause: "sequence", partial: { dropped: 1, sent: 1 } }]);
});
