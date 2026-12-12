// @subject packages/inference/src/backends/openai-compat/rerank.ts
// The task paths that post their own JSON (rerank, image embed, image generation, text embed) share one door's rules: a
// request deadline a stuck server trips as a retryable server failure, a clamp against the safe token window, the
// router's attribution headers, a reply that fails its schema leaving as a typed error, a reply body past the success
// bound refused on the SDK path as on the hand-built one, and a measured charge the image embed records as the text embed does. Entry: the executor's `rerank`, `imageEmbed`, `embed` and `generateImage`, the
// host scripted.
import type { Capability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR, OPENROUTER_PROVIDER_ID, RERANK_REQUEST } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { MS_PER_SECOND } from "@orb/kit/time";
import { estimateTokens, safeTokenWindow } from "@orb/kit/tokens";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { z } from "zod";
import { IMAGE_REPLY_BODY_LIMIT, SUCCESS_BODY_LIMIT } from "#inference/backends/http/wire-literals.ts";
import { EMBED_CLAMPED_EVENT } from "#inference/contract/provider-events.ts";
import { embedRequestTimeoutMs, imageRequestTimeoutMs } from "#inference/contract/roles.ts";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, observeRuntimeTimers, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const REQUEST_MS = 50;
// The image-generation default, read off its production home: a row that states no request timeout passes no value.
const IMAGE_DEFAULT_MS = imageRequestTimeoutMs({});
const BODY_CHUNK_CHARS = 1_048_576;
const WINDOW = 1000;
const LOG_SCAN_LIMIT = 500;
const REFERER_HEADER = "http-referer";
const SCORE_ANSWER = { results: [{ index: 0, ["relevance_score"]: 0.5 }] };
const RERANK: Capability = { kind: "rerank", rerank: { maxInputTokens: WINDOW, input: ["text"], instructionAware: false } };
const JOINT: Capability = {
  kind: "embedding",
  embedding: { dims: 2, maxInputTokens: WINDOW, mrl: false, input: ["text", "image"], output: ["vector"], instructionAware: false },
};
const bodySchema = z.looseObject({ query: z.string().optional(), documents: z.array(z.string()).optional(), messages: z.array(z.unknown()).optional() });

function isEmbeddingsPost(request: Request): boolean {
  return request.method === "POST" && new URL(request.url).pathname.endsWith("/embeddings");
}

/** A host that never answers a POST until its signal aborts; every other call answers the awake and empty-list reads. */
function hungHost(): typeof fetch {
  return (_input, init) => {
    if ((init?.method ?? "GET") !== "POST") {
      return Promise.resolve(Response.json({ ["is_sleeping"]: false, data: [] }));
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal?.reason instanceof Error ? init.signal.reason : new Error("aborted"));
      });
    });
  };
}

const hungCases = [
  {
    name: "rerank",
    run: async (root: ServerTestHarness, signal: AbortSignal): Promise<void> => {
      const connection = await wireConnection(root, {
        task: "rerank",
        providerId: CUSTOM_OPENAI_PROVIDER_ID,
        baseUrl: LOCAL_URL,
        model: "vendor/reranker",
        capability: RERANK,
        declaredFeatures: { rerankPath: "/rerank", rerankRequest: RERANK_REQUEST.scoreParams, requestTimeoutMs: REQUEST_MS },
      });
      await root.app.runtime.executor.rerank({ signal, connection, query: "lake", documents: [{ id: "a", text: "a lake" }] });
    },
  },
  {
    name: "image embed",
    run: async (root: ServerTestHarness, signal: AbortSignal): Promise<void> => {
      const connection = await wireConnection(root, {
        task: "imageEmbed",
        providerId: CUSTOM_OPENAI_PROVIDER_ID,
        baseUrl: LOCAL_URL,
        model: "joint-embedder",
        capability: JOINT,
        declaredFeatures: { imageEmbedApi: "vllm-messages", requestTimeoutMs: REQUEST_MS },
      });
      await root.app.runtime.executor.imageEmbed({ signal, connection, input: { kind: "text", input: "a lake" } });
    },
  },
  {
    name: "text embed",
    run: async (root: ServerTestHarness, signal: AbortSignal): Promise<void> => {
      const connection = await wireConnection(root, {
        task: "embed",
        providerId: CUSTOM_OPENAI_PROVIDER_ID,
        baseUrl: LOCAL_URL,
        model: "text-embedder",
        capability: { kind: "embedding", embedding: { ...JOINT.embedding, input: ["text"] } },
        declaredFeatures: { requestTimeoutMs: REQUEST_MS },
      });
      await root.app.runtime.executor.embed({ signal, connection, input: "a lake" });
    },
  },
  {
    name: "image generation",
    run: async (root: ServerTestHarness, signal: AbortSignal): Promise<void> => {
      const connection = await wireConnection(root, {
        task: "generateImage",
        providerId: CUSTOM_OPENAI_PROVIDER_ID,
        baseUrl: LOCAL_URL,
        model: "acme/picture-1",
        capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
        declaredFeatures: { images: "images-api", requestTimeoutMs: REQUEST_MS },
      });
      await root.app.runtime.executor.generateImage({ signal, connection, prompt: "a lake" });
    },
  },
] as const;

test.for(hungCases)("a $name to a server that never answers fails at the row's request timeout as a retryable server failure", async ({ run }) => {
  const timer = observeRuntimeTimers();
  await using root = await createRuntimeRoot({ providerFetch: hungHost(), timers: timer.timers });
  const cancel = new AbortController();
  const outcome = settledProviderError(() => run(root, cancel.signal));
  await using _cleanup = {
    async [Symbol.asyncDispose](): Promise<void> {
      cancel.abort();
      await outcome;
    },
  };
  const window = await timer.next((requested) => requested.ms === REQUEST_MS, cancel.signal);
  window.fire();
  const { error } = await outcome;
  expect(error).toMatchObject({ kind: "server", retryable: true });
});

test("a caller's cancel of a hung rerank stays an abort, not a server failure", async () => {
  const timer = observeRuntimeTimers();
  await using root = await createRuntimeRoot({ providerFetch: hungHost(), timers: timer.timers });
  const cancel = new AbortController();
  const outcome = settledProviderError(() => hungCases[0].run(root, cancel.signal));
  await timer.next((requested) => requested.ms === REQUEST_MS, cancel.signal);
  cancel.abort();
  const { error } = await outcome;
  expect(error).toMatchObject({ kind: "aborted", retryable: false });
});

test("a rerank clamps its text to the safe token window, not the raw one", async () => {
  const bodies: z.infer<typeof bodySchema>[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") {
      bodies.push(bodySchema.parse(await request.json()));
      return Response.json(SCORE_ANSWER);
    }
    return Response.json({ ["is_sleeping"]: false, data: [] });
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "vendor/reranker",
    capability: RERANK,
    declaredFeatures: { rerankPath: "/rerank", rerankRequest: RERANK_REQUEST.scoreParams },
  });
  const query = "lake";
  await root.app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection,
    query,
    documents: [{ id: "a", text: "word ".repeat(WINDOW * 4) }],
  });
  const sent = bodies[0]?.documents?.[0] ?? "";
  // The scaffold reserve is the rerank's own; what the window leaves the document is the safe window less the query's half.
  expect(estimateTokens(sent)).toBeLessThan(safeTokenWindow(WINDOW) - estimateTokens(query));
});

test("a rerank to the router carries its attribution headers, and one to a plain server does not", async () => {
  const referers: (string | null)[] = [];
  const providerFetch: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST") {
      return Promise.resolve(Response.json({ ["is_sleeping"]: false, data: [] }));
    }
    referers.push(request.headers.get(REFERER_HEADER));
    return Promise.resolve(Response.json(SCORE_ANSWER));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const signal = new AbortController().signal;
  const documents = [{ id: "a", text: "a lake" }];
  const routed = await wireConnection(root, {
    task: "rerank",
    providerId: OPENROUTER_PROVIDER_ID,
    key: "router-key",
    model: "vendor/reranker",
    capability: RERANK,
  });
  await root.app.runtime.executor.rerank({ signal, connection: routed, query: "lake", documents });
  const plain = await wireConnection(root, {
    task: "rerank",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "vendor/reranker",
    capability: RERANK,
    declaredFeatures: { rerankPath: "/rerank", rerankRequest: RERANK_REQUEST.scoreParams },
  });
  await root.app.runtime.executor.rerank({ signal, connection: plain, query: "lake", documents });
  expect(referers[0], "the router row is attributed").not.toBeNull();
  expect(referers[1], "a plain server is sent no attribution").toBeNull();
});

test("a rerank reply that fails its schema leaves as a typed provider error", async () => {
  const providerFetch: typeof fetch = (_input, init) =>
    Promise.resolve((init?.method ?? "GET") === "POST" ? Response.json({ results: "none" }) : Response.json({ ["is_sleeping"]: false, data: [] }));
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "vendor/reranker",
    capability: RERANK,
    declaredFeatures: { rerankPath: "/rerank", rerankRequest: RERANK_REQUEST.scoreParams },
  });
  const failure = await root.app.runtime.executor
    .rerank({ signal: new AbortController().signal, connection, query: "lake", documents: [{ id: "a", text: "a lake" }] })
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ProviderError);
});

test("an image embed cuts a long text to the window and logs the cut, and records the router's own charge", async () => {
  const sent: string[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!isEmbeddingsPost(request)) {
      return Response.json({ object: "list", data: [] });
    }
    sent.push(JSON.stringify(await request.json()));
    return Response.json({
      model: "joint-embedder",
      data: [{ index: 0, embedding: [0.6, 0.8] }],
      usage: { ["prompt_tokens"]: 7, ["total_tokens"]: 7, cost: 0.002 },
    });
  };
  await using root = await createRuntimeRoot({ providerFetch, logLevel: "warn" });
  const connection = await wireConnection(root, {
    task: "imageEmbed",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "joint-embedder",
    capability: JOINT,
    declaredFeatures: { imageEmbedApi: "vllm-messages" },
  });
  const long = "word ".repeat(WINDOW * 4);
  await root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "text", input: long } });
  expect(sent[0]?.length ?? 0, "the text left shorter than it was").toBeLessThan(long.length);
  expect(root.observability.logLines(LOG_SCAN_LIMIT).filter((line) => line.includes(EMBED_CLAMPED_EVENT))).toHaveLength(1);
  const [call] = await root.services.stats.embeddingCalls(root.ownerId);
  expect(call).toMatchObject({ costUsd: 0.002, costProvenance: "measured" });
});

test("a chat-modalities image reply the model's filter blocked is a refusal, not a retried server fault", async () => {
  const providerFetch: typeof fetch = (input, init) =>
    Promise.resolve(
      new Request(input, init).method === "POST"
        ? Response.json({
            id: "chatcmpl-1",
            object: "chat.completion",
            created: 1,
            model: "acme/picture-1",
            choices: [{ index: 0, message: { role: "assistant", content: "" }, ["finish_reason"]: "content_filter" }],
            usage: { ["prompt_tokens"]: 3, ["completion_tokens"]: 0, ["total_tokens"]: 3 },
          })
        : Response.json({ object: "list", data: [] }),
    );
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "acme/picture-1",
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "chat-modalities" },
  });
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake" }),
  );
  expect(error).toMatchObject({ kind: "refused", retryable: false });
});

const imageConnection = (
  root: ServerTestHarness,
  images: "images-api" | "chat-modalities",
  requestTimeoutMs?: number,
): ReturnType<typeof wireConnection<"generateImage">> =>
  wireConnection(root, {
    task: "generateImage",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "acme/picture-1",
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images, ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }) },
  });

test("an image generation whose row states no request timeout waits the image default, not the embed one", async () => {
  // One image can take minutes on a local server, so the image default is its own, not the embed default.
  expect(IMAGE_DEFAULT_MS).not.toBe(embedRequestTimeoutMs({}));
  const timer = observeRuntimeTimers();
  await using root = await createRuntimeRoot({ providerFetch: hungHost(), timers: timer.timers });
  const connection = await imageConnection(root, "images-api");
  const cancel = new AbortController();
  const outcome = settledProviderError(() => root.app.runtime.executor.generateImage({ signal: cancel.signal, connection, prompt: "a lake" }));
  const window = await timer.next((requested) => requested.ms === IMAGE_DEFAULT_MS, cancel.signal);
  window.fire();
  const { error } = await outcome;
  expect(error).toMatchObject({ kind: "server", retryable: true });
});

const noImageReplies = [
  { name: "the images API", images: "images-api", reply: { created: 1, data: [] } },
  {
    name: "chat modalities",
    images: "chat-modalities",
    reply: {
      id: "chatcmpl-1",
      object: "chat.completion",
      created: 1,
      model: "acme/picture-1",
      choices: [{ index: 0, message: { role: "assistant", content: "no" }, ["finish_reason"]: "stop" }],
      usage: { ["prompt_tokens"]: 3, ["completion_tokens"]: 1, ["total_tokens"]: 4 },
    },
  },
] as const;

test("an images-API reply of several large pictures past the chat success bound reaches the caller with every picture", async () => {
  const picture = "A".repeat(24 * BODY_CHUNK_CHARS);
  const body = JSON.stringify({ created: 1, data: Array.from({ length: 4 }, () => ({ ["b64_json"]: picture })) });
  expect(body.length, "the reply outgrows the chat success bound").toBeGreaterThan(SUCCESS_BODY_LIMIT);
  const providerFetch: typeof fetch = (input, init) =>
    Promise.resolve(
      new Request(input, init).method === "POST"
        ? new Response(body, { headers: { "content-type": "application/json" } })
        : Response.json({ object: "list", data: [] }),
    );
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, "images-api");
  const result = await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "four lakes", n: 4 });
  expect(result.images.map((image) => image.base64?.length)).toStrictEqual([picture.length, picture.length, picture.length, picture.length]);
});

test("an images-API reply body past the image reply bound is refused as a final server error, and its stream is cancelled, not drained", async () => {
  const chunk = new TextEncoder().encode(" ".repeat(BODY_CHUNK_CHARS));
  // Twice the bound: a reader that drains the body pulls every chunk.
  const chunks = 2 * Math.ceil(IMAGE_REPLY_BODY_LIMIT / BODY_CHUNK_CHARS);
  const state = { pulled: 0 };
  const providerFetch: typeof fetch = (input, init) => {
    if (new Request(input, init).method !== "POST") {
      return Promise.resolve(Response.json({ object: "list", data: [] }));
    }
    const body = new ReadableStream<Uint8Array>({
      pull(controller): void {
        state.pulled += 1;
        controller.enqueue(chunk);
        if (state.pulled >= chunks) {
          controller.close();
        }
      },
    });
    return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, "images-api");
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake" }),
  );
  expect(error).toMatchObject({ kind: "server", retryable: false });
  expect(state.pulled, "the read reached the image reply bound").toBeGreaterThanOrEqual(Math.floor(IMAGE_REPLY_BODY_LIMIT / BODY_CHUNK_CHARS));
  expect(state.pulled).toBeLessThan(chunks);
});

test("a text embed reply body past the success bound is refused as a final server error, and its stream is cancelled, not drained", async () => {
  const chunk = new TextEncoder().encode(" ".repeat(BODY_CHUNK_CHARS));
  // Twice the bound: the SDK's own JSON handler, left alone, drains every chunk.
  const chunks = (2 * SUCCESS_BODY_LIMIT) / BODY_CHUNK_CHARS;
  const state = { pulled: 0 };
  const providerFetch: typeof fetch = (input, init) => {
    if (!isEmbeddingsPost(new Request(input, init))) {
      return Promise.resolve(Response.json({ ["is_sleeping"]: false, data: [] }));
    }
    const body = new ReadableStream<Uint8Array>({
      pull(controller): void {
        state.pulled += 1;
        controller.enqueue(chunk);
        if (state.pulled >= chunks) {
          controller.close();
        }
      },
    });
    return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "text-embedder",
    capability: { kind: "embedding", embedding: { ...JOINT.embedding, input: ["text"] } },
  });
  const { error } = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a lake" }));
  expect(error).toMatchObject({ kind: "server", retryable: false });
  expect(state.pulled).toBeLessThan(chunks);
});

test("a text embed reply the socket resets mid-body is a final failure that keeps the 200 it answered, never a retried connect failure", async () => {
  const reset = new TypeError("terminated", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
  const posts = { count: 0 };
  const providerFetch: typeof fetch = (input, init) => {
    if (!isEmbeddingsPost(new Request(input, init))) {
      return Promise.resolve(Response.json({ ["is_sleeping"]: false, data: [] }));
    }
    posts.count += 1;
    const parts = [new TextEncoder().encode('{"data":[{"embedding":[0.1,')];
    const body = new ReadableStream<Uint8Array>({
      pull(controller): void {
        const part = parts.shift();
        if (part === undefined) {
          controller.error(reset);
        } else {
          controller.enqueue(part);
        }
      },
    });
    return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "text-embedder",
    capability: { kind: "embedding", embedding: { ...JOINT.embedding, input: ["text"] } },
  });
  const { error } = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a lake" }));
  expect(error).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200, message: expect.stringContaining("cut off") });
  expect(posts.count, "the billed send is not re-sent").toBe(1);
});

test.for(noImageReplies)("$name answering with no image is a final server error, never retried", async ({ images, reply }) => {
  const providerFetch: typeof fetch = (input, init) =>
    Promise.resolve(new Request(input, init).method === "POST" ? Response.json(reply) : Response.json({ object: "list", data: [] }));
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await imageConnection(root, images);
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake" }),
  );
  expect(error).toMatchObject({ kind: "server", retryable: false });
});

const RETRY_AFTER_SECONDS = 30;

/** A 429 body that sends its opening, then breaks off as a dropped connection does. */
function cutRateLimitBody(): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream<Uint8Array>({
    pull: (controller): void => {
      if (sent) {
        controller.error(new TypeError("terminated"));
        return;
      }
      sent = true;
      controller.enqueue(new TextEncoder().encode('{"error":{"message":"slow'));
    },
  });
}

// A plain-fetch path reads a rate limit's reset on the clock the root was given, whether its body arrived whole or cut.
test.for([
  { answer: "whole", body: (): ConstructorParameters<typeof Response>[0] => JSON.stringify({ error: { message: "slow down" } }) },
  { answer: "cut off", body: (): ConstructorParameters<typeof Response>[0] => cutRateLimitBody() },
])("a rerank rate limit answered $answer resets when its retry-after says, on the root's clock", async ({ body }) => {
  const clock = createFrozenClock();
  const providerFetch: typeof fetch = (input, init) =>
    Promise.resolve(
      new Request(input, init).method === "POST"
        ? new Response(body(), { status: 429, headers: { "content-type": "application/json", "retry-after": String(RETRY_AFTER_SECONDS) } })
        : Response.json({ object: "list", data: [] }),
    );
  await using root = await createRuntimeRoot({ providerFetch, clock });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "vendor/reranker",
    capability: RERANK,
    declaredFeatures: { rerankPath: "/rerank", rerankRequest: RERANK_REQUEST.scoreParams },
  });
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.rerank({ signal: new AbortController().signal, connection, query: "lake", documents: [{ id: "a", text: "a lake" }] }),
  );
  expect(error).toMatchObject({ kind: "rate_limit", apiErrorStatus: 429, resetsAt: clock.now() + RETRY_AFTER_SECONDS * MS_PER_SECOND });
});
