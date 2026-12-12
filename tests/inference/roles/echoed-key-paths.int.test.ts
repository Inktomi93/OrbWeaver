// @subject packages/inference/src/backends/dispatch.ts
// @subject packages/inference/src/contract/sanitize.ts
// A server, or a proxy in front of it, can echo the request's key into its answer. On every path that turns an answer into
// a failure or a diagnostic, the service's words still arrive, and the key does not: not in the failure, not in what the
// log serializer writes for it, which reads every cause with a string `message`, and not in the root's log lines.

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
import { createRuntimeRoot, generationCapability, RUNTIME_KEY, wireConnection } from "./runtime.fixtures.ts";

const MODEL = "vendor/model";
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

/** One path: the fetch the server answers with, and the production call whose failure or result carries its words. */
interface EchoPath {
  readonly name: string;
  readonly fetch: typeof fetch;
  readonly run: (root: ServerTestHarness) => Promise<unknown>;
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
    }),
  ),
  {
    name: "a chat turn whose stream fails in an error frame",
    fetch: echoingFrame(),
    run: (root) => chatTurn(root, { task: "chat", providerId: NANOGPT_PROVIDER_ID, model: MODEL, capability: generationCapability() }),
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
  },
  {
    name: "an embed answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: async (root) =>
      root.app.runtime.executor.embed({ signal: signal(), connection: await served(root, "embed", NANOGPT_PROVIDER_ID, EMBED), input: "a memory" }),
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
  },
  {
    name: "a credential probe answered 401",
    fetch: refusingAll(HTTP_STATUS.unauthorized),
    run: async (root) =>
      root.app.runtime.diagnostics.probe({ signal: signal(), connection: await served(root, "chat", NANOGPT_PROVIDER_ID, generationCapability()) }),
  },
  {
    name: "an endpoint inspection answered 400",
    fetch: echoing(HTTP_STATUS.badRequest),
    run: async (root) =>
      root.app.runtime.diagnostics.inspect({ signal: signal(), connection: await served(root, "chat", CUSTOM_OPENAI_PROVIDER_ID, generationCapability()) }),
  },
];

test.for(PATHS)("$name carries the service's words and never the key, in the failure, its log form or the log lines", async ({ fetch, run }) => {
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
  expect(shown).toContain(ECHO_WORDS);
  expect(shown).not.toContain(RUNTIME_KEY);
  expect(nonEmpty(root.observability.logLines()).join("\n")).not.toContain(RUNTIME_KEY);
});
