// @subject packages/server/src/domain/chat/verbs/read.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// Behind llama-swap, any request to a model's own server starts that model. Opening a chat counts the history for its
// context fit with no turn behind it, so that preview counts at the model's server only while the proxy reports the
// model loaded and otherwise fits on the estimate. A turn is about to start the model anyway, so it counts there
// whatever the proxy reports.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, recordRequest } from "@orb/testkit/node/helpers";
import { z } from "zod";

const PROXY_HOST = `${PUBLIC_PEER_ADDRESS}:8703`;
const MODEL = "org/qwen3.8-27b:int8";
const UPSTREAM = "/upstream/org/qwen3.8-27b%3Aint8";
const TOKENIZE_PATH = `${UPSTREAM}/tokenize`;

const LLAMA_SWAP_MODELS = { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "llama-swap" }] };
const VLLM_MODELS = {
  object: "list",
  data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: "/models/qwen", parent: null, ["max_model_len"]: 262_144, permission: [] }],
};

interface ProxiedRoom extends AsyncDisposable {
  readonly h: ChatRoot;
  /** Every path the proxy was asked, in order. */
  readonly asked: string[];
  /** The proxy stops the model: `/running` says `stopped` from here on. */
  readonly stop: () => void;
}

/** A room whose chat is bound to a Custom connection on llama-swap with one vLLM model loaded, and `turns` scripted
 *  replies. Every other address is the corpus provider the composed room seeds with. */
async function proxiedRoom(turns: number): Promise<ProxiedRoom> {
  const asked: string[] = [];
  const chats: RecordedRequest[] = [];
  let loaded = true;
  await using construction = new AsyncDisposableStack();
  // biome-ignore lint/nursery/useDisposables: construction.use registers disposal on the room's own stack.
  const chat = construction.use(openAiServer(chats, () => ({}), turns));
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "Noted.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const proxy = async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    asked.push(path);
    switch (path) {
      case "/v1/models":
        return Response.json(LLAMA_SWAP_MODELS);
      case "/running":
        return Response.json({
          running: [{ model: MODEL, state: loaded ? "ready" : "stopped", cmd: "docker start -a llm", proxy: "http://llm:8901", ttl: 10_800 }],
        });
      case `${UPSTREAM}/v1/models`:
        return Response.json(VLLM_MODELS);
      case TOKENIZE_PATH: {
        const prompt = z.string().parse((await recordRequest(request)).body["prompt"]);
        return Response.json({ tokens: Array.from(prompt.split(" "), (_, index) => index) });
      }
      case "/v1/chat/completions":
        return await chat.execute(request);
      default:
        // Go's `http.NotFound`, as llama-swap answers a route it does not register.
        return new Response("404 page not found\n", { status: 404 });
    }
  };
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      transcript: [
        { role: "user", content: "Where does the canal road lead?" },
        { role: "assistant", content: "North, past the lamplighters' row." },
      ],
      providerFetch: (input, init) => {
        const request = new Request(input, init);
        return new URL(request.url).host === PROXY_HOST ? proxy(request) : corpus.execute(request);
      },
    }),
  );
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: `http://${PROXY_HOST}/v1`,
    model: MODEL,
    declared: { kind: "generation" },
  });
  await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: row.id });
  const lifetime = construction.move();
  return {
    h,
    asked,
    stop: (): void => {
      loaded = false;
    },
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

test("opening a chat on a model the proxy has stopped fits its history on the estimate and asks nothing of the model's server", async () => {
  await using room = await proxiedRoom(0);
  const previewFit = (): ReturnType<ChatRoot["root"]["services"]["chat"]["previewContextFit"]> =>
    room.h.root.services.chat.previewContextFit({ signal: new AbortController().signal, principal: room.h.owner, chatId: room.h.chatId });

  // Positive control: while the proxy reports the model loaded, the preview counts at the model's own server.
  await previewFit();
  expect(room.asked).toContain(TOKENIZE_PATH);

  room.stop();
  const before = room.asked.length;
  const answer = await previewFit();
  const asked = room.asked.slice(before);

  expect(answer).toMatchObject({ usedTokens: expect.any(Number) });
  expect(asked).toContain("/running");
  expect(nonEmpty(asked).filter((path) => path.startsWith("/upstream/"))).toStrictEqual([]);
});

test("a turn on a model the proxy has stopped counts its history at the model's own server", async () => {
  await using room = await proxiedRoom(1);
  await room.h.root.services.chat.previewContextFit({ signal: new AbortController().signal, principal: room.h.owner, chatId: room.h.chatId });
  room.stop();
  const before = room.asked.length;
  await room.h.root.services.chat.send({ principal: room.h.owner, chatId: room.h.chatId, content: "Then take me there." });
  await room.h.root.settleBackground();
  const asked = room.asked.slice(before);

  expect(asked).toContain(TOKENIZE_PATH);
  expect(asked).toContain("/v1/chat/completions");
});
