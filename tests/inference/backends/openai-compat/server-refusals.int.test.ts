// @subject packages/inference/src/backends/openai-compat/server-refusals.ts
// A server's error prose is re-voiced as its fix only where the server's row states that spelling
// (`features.errorSpellings`), on chat-completions and responses alike. Two servers on the openai-compat wire answer
// the same words: the one that states the spelling names the fix and is not retried; the one that does not keeps the
// shared classifier's reading. The jinja refusal answers only a turn that carries tools. Both apis also warn when a
// metered service, or a route that cannot carry it, ignores an own-server feature.
// A refusal that names a fact about the server carries that fact with its connection fix: a 4xx body's `param` naming a
// sampler or the parallel-calls field the turn sent, or the template's role refusal with the next stricter level.

import type { ChatApi, ErrorSpelling, ServerFactFix } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  DEFAULT_SAMPLER_KEYS,
  LITEROUTER_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  PARALLEL_TOOL_CALLS_FIELD,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatTool } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveChat, driveRefusedChat, warningCodesOf } from "../../conformance/runtime.fixtures.ts";
import { observeRuntimeTimers } from "../../roles/runtime.fixtures.ts";

const TEMPLATE_WORDS = "System message must be at the beginning.";
const JINJA_WORDS = "tools param requires --jinja flag";
const TOOL: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look one thing up.",
  inputSchema: present(toolInputOf({ type: "object", properties: {} })),
};

interface Case {
  readonly providerId: string;
  readonly api: ChatApi;
  readonly words: string;
  readonly status: number;
  readonly tools: boolean;
  /** A vLLM row asks its sleep probe before the turn, so the probe is answered awake first. */
  readonly asksSleep?: true;
  /** The spelling whose fix the failure names, or `null` when the server states no spelling for these words. */
  readonly fix: ErrorSpelling | null;
}

const CASES: readonly Case[] = [
  {
    providerId: "llama-cpp",
    api: "chat-completions",
    words: TEMPLATE_WORDS,
    status: HTTP_STATUS.internalServerError,
    tools: false,
    fix: "chat-template-roles",
  },
  {
    providerId: VLLM_PROVIDER_ID,
    api: "responses",
    words: TEMPLATE_WORDS,
    status: HTTP_STATUS.badRequest,
    tools: false,
    asksSleep: true,
    fix: "chat-template-roles",
  },
  { providerId: OPENROUTER_PROVIDER_ID, api: "chat-completions", words: TEMPLATE_WORDS, status: HTTP_STATUS.badRequest, tools: false, fix: null },
  { providerId: "llama-cpp", api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: true, fix: "llama-cpp-jinja" },
  { providerId: VLLM_PROVIDER_ID, api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: true, asksSleep: true, fix: null },
  { providerId: "llama-cpp", api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: false, fix: null },
];

test.for(CASES)(
  "a $providerId $api turn (tools $tools) refused with server words names its fix: $fix",
  async ({ providerId, api, words, status, tools, asksSleep, fix }) => {
    const refusal = (): Response => Response.json({ error: { message: words, type: "invalid_request_error" } }, { status });
    const { error } = await driveRefusedChat(
      { wire: "openai-compat", api },
      { providerId, refusal, ...(asksSleep === true ? { asksSleep } : {}), ...(tools ? { tools: [TOOL] } : {}) },
    );
    if (error === null) {
      throw new Error("the refused turn settled with a reply");
    }
    expect({ kind: error.kind, retryable: error.retryable, spelling: error.detail ?? null }).toEqual({ kind: "invalid", retryable: false, spelling: fix });
  },
);

// The refusal's words state the server's fact; the control that fixes it is the client's to name, so no UI label rides here.
test("a llama.cpp refusal of tools without --jinja states the tools-off fact and names no control of the client", async () => {
  const refusal = (): Response => Response.json({ error: { message: JINJA_WORDS, type: "invalid_request_error" } }, { status: HTTP_STATUS.badRequest });
  const { error } = await driveRefusedChat({ wire: "openai-compat", api: "chat-completions" }, { providerId: "llama-cpp", refusal, tools: [TOOL] });
  if (error === null) {
    throw new Error("the refused turn settled with a reply");
  }
  expect(error.serverFact).toEqual({ kind: "tools-off" });
  expect(error.message).toContain("--jinja");
  expect(error.message).not.toMatch(/Advanced|Override|preset/iu);
});

test("a template's role refusal names no control of the client, only the roles it refused", async () => {
  const refusal = (): Response => Response.json({ error: { message: TEMPLATE_WORDS, type: "invalid_request_error" } }, { status: HTTP_STATUS.badRequest });
  const { error } = await driveRefusedChat({ wire: "openai-compat", api: "chat-completions" }, { providerId: "llama-cpp", refusal });
  if (error === null) {
    throw new Error("the refused turn settled with a reply");
  }
  expect(error.message).not.toMatch(/Adjacent|Message handling|preset|Prompt tab/iu);
});

// LiteRouter's 502 when the model spent the whole output cap reasoning, as the live cross-route run recorded it.
const REASONING_CAP_WORDS =
  "[LiteRouter] All providers failed. Attempts: 5x. Provider response: The output token limit was exhausted by model reasoning before an answer was produced.";

// A 502 is retried by the shared reading; this one fails the same way every time, so it is refused once with the cap
// named, and the reply plan holds one answer.
test("a LiteRouter 502 that says reasoning used up the output cap is one max_output refusal, never retried", async () => {
  const spelling: ErrorSpelling = "literouter-reasoning-cap";
  const refusal = (): Response => Response.json({ error: { message: REASONING_CAP_WORDS } }, { status: HTTP_STATUS.badGateway });
  const { error, sent } = await driveRefusedChat({ wire: "openai-compat", api: "chat-completions" }, { providerId: LITEROUTER_PROVIDER_ID, refusal });
  if (error === null) {
    throw new Error("the refused turn settled with a reply");
  }
  expect({ kind: error.kind, retryable: error.retryable, spelling: error.detail ?? null, requests: sent.length }).toEqual({
    kind: "max_output",
    retryable: false,
    spelling,
    requests: 1,
  });
});

// The control for the refusal above: a LiteRouter 502 whose words are anything else keeps the shared reading, a
// retryable server fault, so the turn waits out its backoff, asks again and answers.
const OTHER_BAD_GATEWAY_WORDS =
  "[LiteRouter] All providers failed. Attempts: 5x. Provider response: upstream connect error or disconnect/reset before headers.";
const REQUEST_TIMEOUT_MS = 50;

test("a LiteRouter 502 with other words is still retried and the turn answers", async () => {
  const timer = observeRuntimeTimers();
  const cancel = new AbortController();
  const outcome = driveChat(
    { wire: "openai-compat", api: "chat-completions" },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
      providerId: LITEROUTER_PROVIDER_ID,
      refusals: [(): Response => Response.json({ error: { message: OTHER_BAD_GATEWAY_WORDS } }, { status: HTTP_STATUS.badGateway })],
      timers: timer.timers,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
      signal: cancel.signal,
    },
  );
  try {
    // Besides each request's idle window, the retry's wait is the one window the turn asks for.
    const wait = await Promise.race([
      timer.next((window) => window.ms !== REQUEST_TIMEOUT_MS, cancel.signal),
      outcome.then((): never => {
        throw new Error("the 502 turn settled without asking for its retry window");
      }),
    ]);
    wait.fire();
    expect((await outcome).turn.reply).toBe("Hi");
  } finally {
    cancel.abort();
    await outcome.catch(() => undefined);
  }
});

test.for([
  { providerId: "deepseek", api: "chat-completions", warned: true },
  { providerId: "deepseek", api: "responses", warned: true },
  // An own server keeps the antislop proxy only on a route whose plan builds the whole body (D359).
  { providerId: VLLM_PROVIDER_ID, api: "chat-completions", warned: false },
  { providerId: VLLM_PROVIDER_ID, api: "responses", warned: true },
] as const)("a $providerId $api turn that states an own-server feature warns that it was ignored: $warned", async ({ providerId, api, warned }) => {
  const { events } = await driveChat(
    { wire: "openai-compat", api },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
      providerId,
      declared: { kind: "generation", routes: [{ route: { wire: "openai-compat", api, path: null }, features: { antislop: true } }] },
      ...(providerId === VLLM_PROVIDER_ID ? { refusals: [(): Response => Response.json({ ["is_sleeping"]: false })] } : {}),
    },
  );
  expect(warningCodesOf(events).includes(WARNING_CODE.ownServerFeaturesIgnored)).toBe(warned);
});

// An own server that takes temperature and top-k, so a turn that sets both sends both.
const TOP_K_SERVER = chatCapability({ sampling: { temperature: { min: 0, max: 2 }, topK: { min: 0, max: 200 } } });
const SAMPLED: UserIntent = { temperature: 0.7, topK: 40 };
const refusedField =
  (param: string, status: number = HTTP_STATUS.badRequest) =>
  (): Response =>
    Response.json({ error: { message: "Unrecognized request argument supplied", type: "invalid_request_error", param } }, { status });

interface FieldCase {
  readonly name: string;
  readonly param: string;
  readonly params: UserIntent;
  readonly tools?: true;
  /** Whether the turn's request carried the field the server named. */
  readonly sent: boolean;
  readonly fact: ServerFactFix | null;
}

const FIELD_CASES: readonly FieldCase[] = [
  { name: "a sampler the turn sent", param: DEFAULT_SAMPLER_KEYS.topK, params: SAMPLED, sent: true, fact: { kind: "sampler", knob: "topK" } },
  {
    name: "the parallel-calls field the turn sent",
    param: PARALLEL_TOOL_CALLS_FIELD,
    params: { advanced: { parallelToolCalls: false } },
    tools: true,
    sent: true,
    fact: { kind: "parallel-control" },
  },
  // The server named a field this turn never sent, so nothing on the connection would change what it refused.
  { name: "a sampler the turn did not send", param: DEFAULT_SAMPLER_KEYS.topK, params: { temperature: 0.7 }, sent: false, fact: null },
  { name: "a field no fix reaches", param: "messages", params: SAMPLED, sent: true, fact: null },
];

test.for(FIELD_CASES)("a 400 whose body names $name states its server fact: $fact", async ({ param, params, tools, sent: carried, fact }) => {
  const { error, sent } = await driveRefusedChat(
    { wire: "openai-compat", api: "chat-completions" },
    { providerId: CUSTOM_OPENAI_PROVIDER_ID, capability: TOP_K_SERVER, params, refusal: refusedField(param), ...(tools === true ? { tools: [TOOL] } : {}) },
  );
  if (error === null) {
    throw new Error("the refused turn settled with a reply");
  }
  // The control: the request carried exactly what the case says it sent.
  expect(Object.hasOwn(sent[0]?.body ?? {}, param)).toBe(carried);
  expect({ kind: error.kind, retryable: error.retryable, fact: error.serverFact ?? null }).toEqual({ kind: "invalid", retryable: false, fact });
});

test("a 5xx whose body names a sampler the turn sent is a server fault the turn retries, never a server fact", async () => {
  const timer = observeRuntimeTimers();
  const cancel = new AbortController();
  const outcome = driveRefusedChat(
    { wire: "openai-compat", api: "chat-completions" },
    {
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      capability: TOP_K_SERVER,
      params: SAMPLED,
      refusal: refusedField(DEFAULT_SAMPLER_KEYS.topK, HTTP_STATUS.internalServerError),
      attempts: 3,
      timers: timer.timers,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
    },
  );
  try {
    // Each retry asks for its wait besides the request's idle window; fire both waits so the attempts run out.
    for (const _retry of [1, 2]) {
      (await timer.next((window) => window.ms !== REQUEST_TIMEOUT_MS, cancel.signal)).fire();
    }
    const { error, sent } = await outcome;
    expect(sent).toHaveLength(3);
    expect({ kind: error?.kind, fact: error?.serverFact ?? null }).toEqual({ kind: "server", fact: null });
  } finally {
    cancel.abort();
    await outcome.catch(() => undefined);
  }
});

test.for([
  { floor: "none", fact: { kind: "roles", floor: "merge" } },
  { floor: "merge", fact: { kind: "roles", floor: "semi-strict" } },
  // A turn that already ran at the strictest level has no stricter one to offer.
  { floor: "strict", fact: null },
] as const)("a template's role refusal on a turn run at $floor offers $fact", async ({ floor, fact }) => {
  const turns = { assistantPrefill: false, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: floor, explicitPromptCache: false };
  const { error } = await driveRefusedChat(
    { wire: "openai-compat", api: "chat-completions" },
    {
      providerId: "llama-cpp",
      capability: chatCapability({ turns }),
      refusal: () => Response.json({ error: { message: TEMPLATE_WORDS, type: "invalid_request_error" } }, { status: HTTP_STATUS.badRequest }),
    },
  );
  if (error === null) {
    throw new Error("the refused turn settled with a reply");
  }
  expect({ spelling: error.detail, fact: error.serverFact ?? null }).toEqual({ spelling: "chat-template-roles", fact });
});
