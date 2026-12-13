// @subject packages/inference/src/roles/executor.ts
// A provider's refusal strikes the stored key by one rule on every task the executor runs: a 401 always, and a 403
// unless the row says its 403 judges nothing and the body names no key code. A NanoGPT embed or rerank, a LiteRouter
// image or an OpenRouter rerank or image, refused for its model, leaves the key alone and fails in the service's own words;
// a row without that rule strikes on any 403. A turn no route composes is never evidence against the key.

import { PDF_MIME } from "@orb/contracts/assets";
import type { Capability, ChatApi, Task, Wire } from "@orb/contracts/inference";
import {
  CHAT_APIS,
  CUSTOM_OPENAI_PROVIDER_ID,
  GENERATION_FLOOR,
  LITEROUTER_PROVIDER_ID,
  NANOGPT_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  VLLM_PROVIDER_ID,
  WIRE,
} from "@orb/contracts/inference";
import type { ProviderErrorKind, Resolved } from "@orb/inference";
import { mediaPart } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { driveRefusedChat, hostedScript, settledProviderError } from "../conformance/runtime.fixtures.ts";
import { eventResponse } from "../conformance/transport.fixtures.ts";
import { createRuntimeRoot, generationCapability, NANOGPT_FORBIDDEN_BODIES, RUNTIME_KEY, wireConnection } from "./runtime.fixtures.ts";

const MODEL = "vendor/model";
const MODEL_REFUSAL = "Model vendor/model is not allowed on this plan";
const LITEROUTER_MISSPELLED = "[LiteRouter] Model 'vendor/model' is not available or misspelled";

type ServedTask = Extract<Task, "embed" | "rerank" | "generateImage">;

const CAPABILITIES: Record<ServedTask, Capability> = {
  embed: { kind: "embedding", embedding: { dims: 3, maxInputTokens: 2048, mrl: true, input: ["text"], output: ["vector"], instructionAware: false } },
  rerank: { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } },
  generateImage: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
};

/** Every read answers the one model; every task request answers `status` with `body`. */
function refusing(status: number, body: unknown): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    return Promise.resolve(
      request.method === "GET" ? Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }) : Response.json(body, { status }),
    );
  };
}

async function runTask(root: ServerTestHarness, task: ServedTask, providerId: string): Promise<Awaited<ReturnType<typeof settledProviderError>>> {
  const signal = new AbortController().signal;
  const executor = root.app.runtime.executor;
  const connect = <T extends ServedTask>(served: T): Promise<Resolved<T>> =>
    // An endpoint row stores a key only when one is given; each case strikes or keeps one.
    wireConnection(root, { task: served, providerId, model: MODEL, capability: CAPABILITIES[served], key: RUNTIME_KEY });
  switch (task) {
    case "embed": {
      const connection = await connect("embed");
      return await settledProviderError(() => executor.embed({ signal, connection, input: "a memory" }));
    }
    case "rerank": {
      const connection = await connect("rerank");
      return await settledProviderError(() => executor.rerank({ signal, connection, query: "control", documents: [{ id: "document", text: "control" }] }));
    }
    case "generateImage": {
      const connection = await connect("generateImage");
      return await settledProviderError(() => executor.generateImage({ signal, connection, prompt: "a lake at dusk", size: { width: 512, height: 512 } }));
    }
  }
}

interface Case {
  readonly task: ServedTask;
  readonly providerId: string;
  readonly answer: string;
  readonly status: number;
  readonly body: unknown;
  readonly kind: ProviderErrorKind;
  readonly struck: boolean;
  /** The service's words the failure carries. */
  readonly words: string;
}

const MODEL_REFUSAL_BODY = { error: { message: MODEL_REFUSAL, type: "invalid_request_error", code: "model_not_allowed" } };
const UNAUTHORIZED_BODY = { error: { message: "Invalid session", type: "invalid_api_key", code: "invalid_api_key" } };
const { wrongKey, missingKey } = NANOGPT_FORBIDDEN_BODIES;

// The rows that carry the 403 rule, on each task they newly serve, then the rows without it.
const RULED: readonly { readonly task: ServedTask; readonly providerId: string; readonly refusal: unknown; readonly words: string }[] = [
  { task: "embed", providerId: NANOGPT_PROVIDER_ID, refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
  { task: "rerank", providerId: NANOGPT_PROVIDER_ID, refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
  { task: "generateImage", providerId: LITEROUTER_PROVIDER_ID, refusal: { error: LITEROUTER_MISSPELLED }, words: LITEROUTER_MISSPELLED },
  // OpenRouter answers 403 for a guardrail, budget, moderation or permission block, and 401 for a bad key.
  { task: "rerank", providerId: OPENROUTER_PROVIDER_ID, refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
  { task: "generateImage", providerId: OPENROUTER_PROVIDER_ID, refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
];

const CASES: readonly Case[] = [
  ...RULED.flatMap(({ task, providerId, refusal, words }): Case[] => [
    { task, providerId, answer: "a 403 for the model", status: HTTP_STATUS.forbidden, body: refusal, kind: "invalid", struck: false, words },
    {
      task,
      providerId,
      answer: "a 401",
      status: HTTP_STATUS.unauthorized,
      body: UNAUTHORIZED_BODY,
      kind: "auth_failed",
      struck: true,
      words: UNAUTHORIZED_BODY.error.message,
    },
    {
      task,
      providerId,
      answer: "a 403 coded invalid_api_key",
      status: HTTP_STATUS.forbidden,
      body: wrongKey,
      kind: "auth_failed",
      struck: true,
      words: wrongKey.error.message,
    },
    {
      task,
      providerId,
      answer: "a 403 coded missing_api_key",
      status: HTTP_STATUS.forbidden,
      body: missingKey,
      kind: "auth_failed",
      struck: true,
      words: missingKey.error.message,
    },
  ]),
  {
    task: "embed",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    answer: "a 403 for the model",
    status: HTTP_STATUS.forbidden,
    body: MODEL_REFUSAL_BODY,
    kind: "auth_failed",
    struck: true,
    words: MODEL_REFUSAL,
  },
];

test.for(CASES)(
  "a $providerId $task answered $answer fails as $kind, and strikes the key: $struck",
  async ({ task, providerId, status, body, kind, struck, words }) => {
    await using root = await createRuntimeRoot({ providerFetch: refusing(status, body) });
    const settled = await runTask(root, task, providerId);
    // The stored key is this case's subject, so it is read first.
    const [credential, ...others] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
    expect(others).toEqual([]);
    expect(credential?.revokedReason ?? null).toBe(struck ? "auth_failed" : null);
    const error = present(settled.error);
    expect({ kind: error.kind, status: error.apiErrorStatus, named: error.message.includes(words) }).toEqual({ kind, status, named: true });
  },
);

// A chat turn's document upload is a call of its own that no chat classifier reads: the executor's strike decision is the
// one rule that judges its refusal, on the same terms as every other task.
const PDF_BASE64 = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF").toString("base64");
const UPLOAD_PATH = "/files";

const UPLOAD_CASES = [
  {
    answer: "a 403 on a row whose 403 judges nothing",
    judgesNothing: true,
    body: MODEL_REFUSAL_BODY,
    kind: "invalid",
    struck: false,
  },
  { answer: "a 403 coded invalid_api_key on that row", judgesNothing: true, body: wrongKey, kind: "auth_failed", struck: true },
  { answer: "a 403 on a row without the rule", judgesNothing: false, body: MODEL_REFUSAL_BODY, kind: "auth_failed", struck: true },
] as const satisfies readonly {
  readonly answer: string;
  readonly judgesNothing: boolean;
  readonly body: unknown;
  readonly kind: ProviderErrorKind;
  readonly struck: boolean;
}[];

test.for(UPLOAD_CASES)(
  "a document upload answered $answer fails the chat turn as $kind, and strikes the key: $struck",
  async ({ judgesNothing, body, kind, struck }) => {
    const requests: string[] = [];
    const providerFetch: typeof fetch = (input, init) => {
      const request = new Request(input, init);
      requests.push(`${request.method} ${new URL(request.url).pathname}`);
      return Promise.resolve(Response.json(body, { status: HTTP_STATUS.forbidden }));
    };
    await using root = await createRuntimeRoot({ providerFetch });
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: VLLM_PROVIDER_ID,
      model: MODEL,
      api: "chat-completions",
      key: RUNTIME_KEY,
      capability: generationCapability({ input: ["text", "file"] }),
      declaredFeatures: {
        documentUpload: { path: UPLOAD_PATH, purpose: "text_recognition", usdPerPage: 0 },
        ...(judgesNothing ? { forbiddenIsNotCredentialVerdict: true } : {}),
      },
    });
    const settled = await settledProviderError(() =>
      root.app.runtime.executor.runChatTurn({
        connection: transcriptConnection(connection),
        signal: new AbortController().signal,
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        history: [
          {
            role: "user",
            content: [{ type: "text", text: "Read it." }, mediaPart({ kind: "file", url: `data:${PDF_MIME};base64,${PDF_BASE64}`, mediaType: PDF_MIME })],
          },
        ],
      }),
    );
    const [credential, ...others] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
    expect(others).toEqual([]);
    expect(credential?.revokedReason ?? null).toBe(struck ? "auth_failed" : null);
    const error = present(settled.error);
    expect({ kind: error.kind, status: error.apiErrorStatus, retryable: error.retryable }).toEqual({ kind, status: HTTP_STATUS.forbidden, retryable: false });
    // The refusal came from the upload, once: the turn never reached its chat request and never asked again.
    expect(requests.filter((line) => line === `POST ${UPLOAD_PATH}`)).toHaveLength(1);
  },
);

// A chat turn's 403 meets the executor's one strike decision on every route of a row whose 403 judges nothing; no
// openai-compat or Messages runner re-voices it first. The Google route's own wire reads a 403 that names no key as a
// refusal before the executor does (`classifyHttpAnswer`), so its row holds whichever reading runs.
const RULED_CHAT_ROUTES: Readonly<Record<ChatApi, { readonly wire: Wire; readonly providerId: string } | null>> = {
  "chat-completions": { wire: WIRE.openaiCompat, providerId: OPENROUTER_PROVIDER_ID },
  responses: { wire: WIRE.openaiCompat, providerId: OPENROUTER_PROVIDER_ID },
  "anthropic-messages": { wire: WIRE.anthropicMessages, providerId: OPENROUTER_PROVIDER_ID },
  "google-generative-ai": { wire: WIRE.googleGenerativeAi, providerId: LITEROUTER_PROVIDER_ID },
  // No row on the SDK route states the 403 rule; its 401 and 403 reach the same executor decision.
  "agent-sdk": null,
};

test.for(CHAT_APIS.flatMap((api) => [RULED_CHAT_ROUTES[api]].flatMap((row) => (row === null ? [] : [{ api, ...row }]))))(
  "a $providerId chat turn on $api answered a 403 for the model fails as invalid in the service's words",
  async ({ api, wire, providerId }) => {
    const { error, sent } = await driveRefusedChat(
      { wire, api },
      { providerId, model: MODEL, refusal: () => Response.json(MODEL_REFUSAL_BODY, { status: HTTP_STATUS.forbidden }) },
    );
    const settled = present(error);
    expect({ kind: settled.kind, status: settled.apiErrorStatus, named: settled.message.includes(MODEL_REFUSAL), sent: sent.length }).toEqual({
      kind: "invalid",
      status: HTTP_STATUS.forbidden,
      named: true,
      sent: 1,
    });
  },
);

// A batch's 403 on a row whose 403 judges nothing is re-voiced as a refusal by the executor, which must keep the items the
// batch already finished: each is billed, and a caller re-sends only the items the failure does not carry.
const FINISHED_REPLY = "The first scene, summarized.";
const REFUSED_PROMPT = "The second scene.";

test("a summarize batch on the Messages route refused by a 403 on one item keeps the finished item and leaves the key alone", async () => {
  const route = { wire: "anthropic-messages", api: "anthropic-messages" } as const;
  const providerFetch: typeof fetch = async (input, init) => {
    const sent = await new Request(input, init).text();
    return sent.includes(REFUSED_PROMPT)
      ? Response.json(MODEL_REFUSAL_BODY, { status: HTTP_STATUS.forbidden })
      : eventResponse(hostedScript(route, { deltas: [FINISHED_REPLY], stop: "end_turn", tokensIn: 5, tokensOut: 4 }));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: OPENROUTER_PROVIDER_ID,
    model: MODEL,
    api: route.api,
    key: RUNTIME_KEY,
    capability: generationCapability(),
  });
  const settled = await settledProviderError(() =>
    root.app.runtime.executor.summarize({
      signal: new AbortController().signal,
      connection,
      inputs: [
        { systemPrompt: "Summarize.", userPrompt: "The first scene." },
        { systemPrompt: "Summarize.", userPrompt: REFUSED_PROMPT },
      ],
    }),
  );
  const [credential, ...others] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
  expect(others).toEqual([]);
  expect(credential?.revokedReason ?? null).toBeNull();
  const error = present(settled.error);
  expect({ kind: error.kind, status: error.apiErrorStatus, named: error.message.includes(MODEL_REFUSAL) }).toEqual({
    kind: "invalid",
    status: HTTP_STATUS.forbidden,
    named: true,
  });
  expect(error.partialItems?.map((item) => item?.text)).toEqual([FINISHED_REPLY, undefined]);
});

test("a chat turn the route cannot compose fails as uncomposable before it dials, is never retried, and leaves the key alone", async () => {
  // Any dial is a defect here: the planner refuses the turn before a request exists.
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => Promise.reject(new Error(`a refused turn dialed ${new Request(input, init).url}`)),
  });
  // One route, so the refusal is the backend's own and reaches the strike decision the executor makes for every task.
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: MODEL,
    key: RUNTIME_KEY,
    capability: generationCapability({
      reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      tools: { parallel: true, requiresReasoningOff: true },
    }),
  });
  const settled = await settledProviderError(() =>
    root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: { effort: "high" },
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Look it up." }] }],
      tools: [
        {
          type: "function",
          name: "lookup",
          description: "Look up a fact",
          inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
        },
      ],
      toolChoice: { type: "auto" },
    }),
  );
  const [credential, ...others] = await (await root.internalCallerFor(root.ownerId)).credentials.list();
  expect(others).toEqual([]);
  expect(credential?.revokedReason ?? null).toBeNull();
  const error = present(settled.error);
  expect({ kind: error.kind, retryable: error.retryable, conflicts: error.uncomposable?.conflicts }).toEqual({
    kind: "uncomposable",
    retryable: false,
    conflicts: ["reasoning-forbids-tools"],
  });
});
