// @subject packages/inference/src/roles/executor.ts
// A provider's refusal strikes the stored key by one rule on every task the executor runs: a 401 always, and a 403
// unless the row says its 403 judges nothing and the body names no key code. A NanoGPT embed or rerank, a LiteRouter
// image or an OpenRouter rerank or image, refused for its model, leaves the key alone and fails in the service's own words;
// a row without that rule strikes on any 403. A turn no route composes is never evidence against the key.
import { PDF_MIME } from "@orb/contracts/assets";
import type { Capability, Task } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ProviderErrorKind, Resolved } from "@orb/inference";
import { mediaPart } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { settledProviderError } from "../conformance/runtime.fixtures.ts";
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
  { task: "embed", providerId: "nanogpt", refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
  { task: "rerank", providerId: "nanogpt", refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
  { task: "generateImage", providerId: "literouter", refusal: { error: LITEROUTER_MISSPELLED }, words: LITEROUTER_MISSPELLED },
  // OpenRouter answers 403 for a guardrail, budget, moderation or permission block, and 401 for a bad key.
  { task: "rerank", providerId: "openrouter", refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
  { task: "generateImage", providerId: "openrouter", refusal: MODEL_REFUSAL_BODY, words: MODEL_REFUSAL },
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
        api: "chat-completions",
        connection,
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
      api: "chat-completions",
      connection,
      signal: new AbortController().signal,
      params: { effort: "high" },
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Look it up." }] }],
      tools: [
        { type: "function", name: "lookup", description: "Look up a fact", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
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
