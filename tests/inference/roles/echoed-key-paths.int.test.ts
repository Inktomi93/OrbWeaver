// @subject packages/inference/src/backends/dispatch.ts
// @subject packages/inference/src/contract/sanitize.ts
// @subject packages/inference/src/resolve/fact-warm.ts
// A server, or a proxy in front of it, can echo the request's key into its answer. On every path that turns an answer into
// a failure, a diagnostic or a log line, the service's words still arrive, and the key does not: not in the failure, not in
// what the log serializer writes for it, which reads every cause with a string `message`, and not in the root's log lines.
// Each path names the readers it reaches, and each reader must show the service's words, so a reader the path never
// writes to cannot pass as clean.

import { PDF_MIME } from "@orb/contracts/assets";
import type { Capability, ChatApi, Task } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  GENERATION_FLOOR,
  LITEROUTER_PROVIDER_ID,
  NANOGPT_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { mediaPart, ProviderError } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, RUNTIME_ENDPOINT, RUNTIME_KEY, wireConnection } from "./runtime.fixtures.ts";

const MODEL = "vendor/model";
// The LM Studio row's list and its native info read (`packages/inference/src/catalog/readers/lm-studio.ts`), under the
// fixture endpoint's `/v1` base.
const LIST_PATH = `${new URL(RUNTIME_ENDPOINT).pathname}/models`;
const LM_STUDIO_INFO_PATH = "/api/v0/models";
const ECHO_WORDS = "upstream rejected the key";
const ECHO_MESSAGE = `${ECHO_WORDS} ${RUNTIME_KEY}`;
// One body every route's error reader takes its words from: the OpenAI, Messages and Gemini error envelopes at once.
const ECHO_BODY = { type: "error", error: { type: "invalid_request_error", message: ECHO_MESSAGE, code: 400, status: "INVALID_ARGUMENT" } };
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
const PDF_BASE64 = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF").toString("base64");

/** Every read answers the one model; every other request answers `status` with the echoing body. */
function echoing(status: number): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    return Promise.resolve(
      request.method === "GET" ? Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }) : Response.json(ECHO_BODY, { status }),
    );
  };
}

/** Every request, a read too, answers `status` with the echoing body. */
function refusingAll(status: number): typeof fetch {
  return () => Promise.resolve(Response.json(ECHO_BODY, { status }));
}

/** An LM Studio server that lists the one model and refuses its native model info with the echoing body. */
function lmStudioRefusingInfo(): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    if (pathname === LM_STUDIO_INFO_PATH) {
      return Promise.resolve(Response.json(ECHO_BODY, { status: HTTP_STATUS.badRequest }));
    }
    return Promise.resolve(
      pathname === LIST_PATH
        ? Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] })
        : new Response("not found", { status: HTTP_STATUS.notFound }),
    );
  };
}

// The NanoGPT mid-stream failure: text, then a chunk whose `error` echoes the key, then `[DONE]`.
function echoingFrame(): typeof fetch {
  const text = {
    id: "c",
    object: "chat.completion.chunk",
    created: 1,
    model: MODEL,
    choices: [{ index: 0, delta: { role: "assistant", content: "Hel" }, ["finish_reason"]: null }],
  };
  const failed = {
    id: "c",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: {}, ["finish_reason"]: "error" }],
    error: { status: 503, message: ECHO_MESSAGE },
  };
  const tape = `${[text, failed].map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("")}data: [DONE]\n\n`;
  return () => Promise.resolve(new Response(tape, { headers: { "content-type": "text/event-stream" } }));
}

const EMBED: Capability = {
  kind: "embedding",
  embedding: { dims: 3, maxInputTokens: 2048, mrl: true, input: ["text"], output: ["vector"], instructionAware: false },
};
const RERANK: Capability = { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } };
const IMAGE: Capability = generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } });

const CHAT_ROUTES = [
  { api: "chat-completions", providerId: OPENROUTER_PROVIDER_ID },
  { api: "responses", providerId: OPENROUTER_PROVIDER_ID },
  { api: "anthropic-messages", providerId: OPENROUTER_PROVIDER_ID },
  { api: "google-generative-ai", providerId: LITEROUTER_PROVIDER_ID },
] as const satisfies readonly { readonly api: Exclude<ChatApi, "agent-sdk">; readonly providerId: string }[];

/** Where a path's words reach a reader: the failure or result the caller gets, with the log serializer's form of a
 *  failure, or the root's log lines. */
const READERS = ["answer", "log"] as const;
type Reader = (typeof READERS)[number];

/** One path: the fetch the server answers with, the production call, and the readers its words reach. */
interface EchoPath {
  readonly name: string;
  readonly fetch: typeof fetch;
  readonly run: (root: ServerTestHarness) => Promise<unknown>;
  readonly reaches: readonly [Reader, ...Reader[]];
}

function chatTurn(
  root: ServerTestHarness,
  input: Parameters<typeof wireConnection<"chat">>[1],
  history: readonly ChatHistoryMessage[] = [USER_LINE],
): Promise<unknown> {
  return wireConnection(root, input).then((connection) =>
    root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [...history],
    }),
  );
}

function served<T extends Task>(root: ServerTestHarness, task: T, providerId: string, capability: Capability): ReturnType<typeof wireConnection<T>> {
  return wireConnection(root, { task, providerId, model: MODEL, capability, key: RUNTIME_KEY });
}

const signal = (): AbortSignal => new AbortController().signal;

const PATHS: readonly EchoPath[] = [
  ...CHAT_ROUTES.map(
    ({ api, providerId }): EchoPath => ({
      name: `a ${api} chat turn answered 400`,
      fetch: echoing(HTTP_STATUS.badRequest),
      run: (root) => chatTurn(root, { task: "chat", providerId, model: MODEL, api, capability: generationCapability() }),
      reaches: ["answer"],
    }),
  ),
  {
    name: "a chat turn whose stream fails in an error frame",
    fetch: echoingFrame(),
    run: (root) => chatTurn(root, { task: "chat", providerId: NANOGPT_PROVIDER_ID, model: MODEL, capability: generationCapability() }),
    reaches: ["answer"],
  },
  {
    name: "a chat turn whose document upload is answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: (root) =>
      chatTurn(
        root,
        {
          task: "chat",
          providerId: VLLM_PROVIDER_ID,
          model: MODEL,
          api: "chat-completions",
          key: RUNTIME_KEY,
          capability: generationCapability({ input: ["text", "file"] }),
          declaredFeatures: { documentUpload: { path: "/files", purpose: "text_recognition", usdPerPage: 0 } },
        },
        [
          {
            role: "user",
            content: [{ type: "text", text: "Read it." }, mediaPart({ kind: "file", url: `data:${PDF_MIME};base64,${PDF_BASE64}`, mediaType: PDF_MIME })],
          },
        ],
      ),
    reaches: ["answer"],
  },
  {
    name: "an embed answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: async (root) =>
      root.app.runtime.executor.embed({ signal: signal(), connection: await served(root, "embed", NANOGPT_PROVIDER_ID, EMBED), input: "a memory" }),
    reaches: ["answer"],
  },
  {
    name: "a rerank answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: async (root) =>
      root.app.runtime.executor.rerank({
        signal: signal(),
        connection: await served(root, "rerank", NANOGPT_PROVIDER_ID, RERANK),
        query: "control",
        documents: [{ id: "document", text: "control" }],
      }),
    reaches: ["answer"],
  },
  {
    name: "an image generation answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: async (root) =>
      root.app.runtime.executor.generateImage({
        signal: signal(),
        connection: await served(root, "generateImage", OPENROUTER_PROVIDER_ID, IMAGE),
        prompt: "a lake at dusk",
        size: { width: 512, height: 512 },
      }),
    reaches: ["answer"],
  },
  {
    name: "a summarize batch answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: async (root) =>
      root.app.runtime.executor.summarize({
        signal: signal(),
        connection: await served(root, "summarize", OPENROUTER_PROVIDER_ID, generationCapability()),
        inputs: [{ systemPrompt: "Summarize.", userPrompt: "The first scene." }],
      }),
    reaches: ["answer"],
  },
  {
    name: "a model list answered 401",
    fetch: refusingAll(HTTP_STATUS.unauthorized),
    run: async (root) =>
      root.services.connection.draftCatalogModels({
        principal: await root.principalFor(root.ownerId),
        providerId: NANOGPT_PROVIDER_ID,
        key: RUNTIME_KEY,
        signal: signal(),
      }),
    reaches: ["answer"],
  },
  {
    name: "a credential probe answered 401",
    fetch: refusingAll(HTTP_STATUS.unauthorized),
    run: async (root) =>
      root.app.runtime.diagnostics.probe({ signal: signal(), connection: await served(root, "chat", NANOGPT_PROVIDER_ID, generationCapability()) }),
    reaches: ["answer"],
  },
  {
    name: "an endpoint inspection answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: async (root) =>
      root.app.runtime.diagnostics.inspect({ signal: signal(), connection: await served(root, "chat", CUSTOM_OPENAI_PROVIDER_ID, generationCapability()) }),
    reaches: ["answer"],
  },
  {
    // The read survives a refused warm and answers on the facts held; the refusal reaches the operator log alone.
    name: "a kind read whose facts warm is answered 401",
    fetch: refusingAll(HTTP_STATUS.unauthorized),
    run: async (root) => {
      const principal = await root.principalFor(root.ownerId);
      const credential = await root.services.credentials.add({ principal, provider: NANOGPT_PROVIDER_ID, key: RUNTIME_KEY });
      const created = await root.services.connection.create({
        principal,
        providerId: NANOGPT_PROVIDER_ID,
        credentialId: credential.id,
        baseUrl: null,
        model: MODEL,
      });
      return await root.app.runtime.modelTasks(created, { reach: "list" });
    },
    reaches: ["log"],
  },
  {
    // A local server's native info read is optional evidence beside its list: the refusal reaches the operator log alone.
    name: "a local server's native model info answered 400",
    fetch: lmStudioRefusingInfo(),
    run: async (root) => {
      const principal = await root.principalFor(root.ownerId);
      const credential = await root.services.credentials.add({ principal, provider: "lm-studio", key: RUNTIME_KEY });
      const created = await root.services.connection.create({
        principal,
        providerId: "lm-studio",
        credentialId: credential.id,
        baseUrl: RUNTIME_ENDPOINT,
        model: MODEL,
      });
      return await root.app.runtime.modelTasks(created, { reach: "list" });
    },
    reaches: ["log"],
  },
];

test.for(PATHS)("$name carries the service's words and never the key to each reader it reaches", async ({ fetch, run, reaches }) => {
  await using root = await createRuntimeRoot({ providerFetch: fetch, logLevel: "debug" });

  const settled = await run(root).then(
    (value) => ({ value, failure: null }),
    (failure: unknown) => ({ value: undefined, failure }),
  );

  // A failure is read as a caller and the log read it; a diagnostic that resolves is read as the pane shows it.
  const shown =
    settled.failure instanceof ProviderError
      ? JSON.stringify([settled.failure.message, settled.failure.toLog(), root.observability.serializeError(settled.failure)])
      : JSON.stringify(settled.value);
  if (settled.failure !== null && !(settled.failure instanceof ProviderError)) {
    throw new Error("the path failed with something other than a provider error", { cause: settled.failure });
  }
  const read = { answer: shown, log: nonEmpty(root.observability.logLines()).join("\n") } as const satisfies Record<Reader, string>;
  for (const reader of reaches) {
    expect(read[reader], reader).toContain(ECHO_WORDS);
    expect(read[reader], reader).not.toContain(RUNTIME_KEY);
  }
});
