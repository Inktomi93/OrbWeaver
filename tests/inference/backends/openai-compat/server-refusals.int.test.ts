// @subject packages/inference/src/backends/openai-compat/server-refusals.ts
// A server's error prose is re-voiced as its fix only where the server's row states that spelling
// (`features.errorSpellings`), on chat-completions and responses alike. Two servers on the openai-compat wire answer
// the same words: the one that states the spelling names the fix and is not retried; the one that does not keeps the
// shared classifier's reading. The jinja refusal answers only a turn that carries tools. Both apis also warn when a
// metered service, or a route that cannot carry it, ignores an own-server feature.
import type { ChatApi, ErrorSpelling } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatTool } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { driveChat, driveRefusedChat, warningCodesOf } from "../../conformance/runtime.fixtures.ts";
import { observeRuntimeTimers } from "../../roles/runtime.fixtures.ts";

const TEMPLATE_WORDS = "System message must be at the beginning.";
const JINJA_WORDS = "tools param requires --jinja flag";
const TOOL: ChatTool = { type: "function", name: "lookup", description: "Look one thing up.", inputSchema: { type: "object", properties: {} } };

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
  { providerId: "vllm", api: "responses", words: TEMPLATE_WORDS, status: HTTP_STATUS.badRequest, tools: false, asksSleep: true, fix: "chat-template-roles" },
  { providerId: "openrouter", api: "chat-completions", words: TEMPLATE_WORDS, status: HTTP_STATUS.badRequest, tools: false, fix: null },
  { providerId: "llama-cpp", api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: true, fix: "llama-cpp-jinja" },
  { providerId: "vllm", api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: true, asksSleep: true, fix: null },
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
  { providerId: "vllm", api: "chat-completions", warned: false },
  { providerId: "vllm", api: "responses", warned: true },
] as const)("a $providerId $api turn that states an own-server feature warns that it was ignored: $warned", async ({ providerId, api, warned }) => {
  const { events } = await driveChat(
    { wire: "openai-compat", api },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
      providerId,
      declared: { kind: "generation", routes: [{ route: { wire: "openai-compat", api, path: null }, features: { antislop: true } }] },
      ...(providerId === "vllm" ? { refusals: [(): Response => Response.json({ ["is_sleeping"]: false })] } : {}),
    },
  );
  expect(warningCodesOf(events).includes(WARNING_CODE.ownServerFeaturesIgnored)).toBe(warned);
});
