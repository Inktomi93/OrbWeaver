// @subject packages/inference/src/backends/http/error-classify.ts
// A 429 before anything streams is retried on every hosted chat wire. With `Retry-After` the retry waits the stated
// seconds; without one it waits the exponential backoff, which never equals that figure. The wait is announced on
// the turn's event channel while it lasts, not when the turn settles.
import type { ChatApi, Wire } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { ChatEvent } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { MS_PER_SECOND } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { ANTHROPIC_SPEND_CODES, OPENAI_SPEND_CODES } from "#inference/backends/http/error-classify.ts";
import { observeRuntimeTimers } from "../roles/runtime.fixtures.ts";
import type { ChatScript } from "./runtime.fixtures.ts";
import { driveChat, driveRefusedChat } from "./runtime.fixtures.ts";

const RETRY_AFTER_SECONDS = 2;
const STATED_WAIT_MS = RETRY_AFTER_SECONDS * MS_PER_SECOND;
/** The first backoff with no `Retry-After`: the vendor-neutral 500 ms base at the harness's midpoint jitter. */
const FIRST_BACKOFF_MS = 500;
const REQUEST_TIMEOUT_MS = 50;

const ROWS: readonly { readonly providerId: string; readonly wire: Wire; readonly api: ChatApi; readonly stop: string }[] = [
  { providerId: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", stop: "stop" },
  { providerId: OPENROUTER_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", stop: "stop" },
  { providerId: NANOGPT_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", stop: "stop" },
  { providerId: LITEROUTER_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", stop: "stop" },
  { providerId: "deepseek", wire: WIRE.openaiCompat, api: "responses", stop: "stop" },
  { providerId: "anthropic", wire: WIRE.anthropicMessages, api: "anthropic-messages", stop: "end_turn" },
  { providerId: "google", wire: WIRE.googleGenerativeAi, api: "google-generative-ai", stop: "stop" },
];

function limited(headers: Record<string, string>): () => Response {
  return () => Response.json({ error: { message: "Rate limit exceeded", type: "rate_limit_error" } }, { status: 429, headers });
}

async function retriedTurn(row: (typeof ROWS)[number], headers: Record<string, string>): Promise<{ readonly waitMs: number; readonly reply: string }> {
  const timer = observeRuntimeTimers();
  const cancel = new AbortController();
  const script: ChatScript = { deltas: ["Hi"], stop: row.stop, tokensIn: 3, tokensOut: 1 };
  const outcome = driveChat(
    { wire: row.wire, api: row.api },
    {
      script,
      providerId: row.providerId,
      refusals: [limited(headers)],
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
        throw new Error("the rate-limited turn settled before asking for its retry window");
      }),
    ]);
    wait.fire();
    return { waitMs: wait.ms, reply: (await outcome).turn.reply };
  } finally {
    cancel.abort();
    await outcome.catch(() => undefined);
  }
}

test.for(ROWS)("a $providerId $api 429 with Retry-After retries after the stated seconds", async (row) => {
  const { waitMs, reply } = await retriedTurn(row, { ["retry-after"]: String(RETRY_AFTER_SECONDS) });
  expect(waitMs).toBe(STATED_WAIT_MS);
  expect(reply).toBe("Hi");
});

test.for(ROWS)("a $providerId $api 429 without Retry-After retries after the backoff", async (row) => {
  const { waitMs, reply } = await retriedTurn(row, {});
  expect(waitMs).toBe(FIRST_BACKOFF_MS);
  expect(waitMs).not.toBe(STATED_WAIT_MS);
  expect(reply).toBe("Hi");
});

const STATUS_RATE_LIMITED = HTTP_STATUS.tooManyRequests;

function failing(status: number): () => Response {
  return () => Response.json({ error: { message: "upstream refused the request", type: "server_error" } }, { status });
}

type WaitEvent = Extract<ChatEvent, { readonly kind: "api_retry" | "rate_limit" }>;

function waitEvents(events: readonly ChatEvent[]): WaitEvent[] {
  return events.filter((event): event is WaitEvent => event.kind === "api_retry" || event.kind === "rate_limit");
}

function describeWait(event: WaitEvent): string {
  return event.kind === "rate_limit" ? `${event.kind}:${event.status}` : event.kind;
}

interface LiveWaitTurn {
  readonly waitMs: number;
  /** What the turn had raised when it asked for its retry window. */
  readonly atWait: readonly WaitEvent[];
  /** Everything it raised by the end. */
  readonly all: readonly WaitEvent[];
  /** What the settled turn records. */
  readonly recorded: readonly WaitEvent[];
}

/** One refused attempt, then a good reply. */
async function liveWaitTurn(row: (typeof ROWS)[number], refusal: () => Response): Promise<LiveWaitTurn> {
  const timer = observeRuntimeTimers();
  const cancel = new AbortController();
  const seen: ChatEvent[] = [];
  const outcome = driveChat(
    { wire: row.wire, api: row.api },
    {
      script: { deltas: ["Hi"], stop: row.stop, tokensIn: 3, tokensOut: 1 },
      providerId: row.providerId,
      refusals: [refusal],
      timers: timer.timers,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
      signal: cancel.signal,
      onEvent: (event) => {
        seen.push(event);
      },
    },
  );
  try {
    const wait = await Promise.race([
      timer.next((window) => window.ms !== REQUEST_TIMEOUT_MS, cancel.signal),
      outcome.then((): never => {
        throw new Error("the refused turn settled before asking for its retry window");
      }),
    ]);
    const atWait = waitEvents(seen);
    wait.fire();
    const settled = await outcome;
    return { waitMs: wait.ms, atWait, all: waitEvents(seen), recorded: waitEvents(settled.turn.events) };
  } finally {
    cancel.abort();
    await outcome.catch(() => undefined);
  }
}

test.for(ROWS)("a $providerId $api 429 announces the retry and the rate limit while it waits, then lifts the limit once answered", async (row) => {
  const { waitMs, atWait, all, recorded } = await liveWaitTurn(row, failing(STATUS_RATE_LIMITED));
  expect(atWait.map(describeWait)).toEqual(["api_retry", "rate_limit:rejected"]);
  expect(atWait[0]).toMatchObject({ attempt: 1, retryDelayMs: waitMs, errorStatus: STATUS_RATE_LIMITED });
  expect(all.map(describeWait)).toEqual(["api_retry", "rate_limit:rejected", "rate_limit:allowed"]);
  expect(recorded).toEqual(all);
});

test.for(ROWS)("a $providerId $api 503 announces the retry while it waits and raises no rate limit", async (row) => {
  const { atWait, all, recorded } = await liveWaitTurn(row, failing(HTTP_STATUS.serviceUnavailable));
  expect(atWait.map(describeWait)).toEqual(["api_retry"]);
  expect(atWait[0]).toMatchObject({ attempt: 1, errorStatus: HTTP_STATUS.serviceUnavailable });
  expect(all.map(describeWait)).toEqual(["api_retry"]);
  expect(recorded).toEqual(all);
});

// A billing or spend-cap 429 shares the status with a rate limit and differs only in its body's code. No retry can
// succeed until the user acts or the vendor resets the cap, so the turn fails once with the billing kind.
const OPENAI_ROUTES = [
  { providerId: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", stop: "stop" },
  { providerId: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, api: "responses", stop: "stop" },
] as const satisfies readonly (typeof ROWS)[number][];
const ANTHROPIC_ROW = { providerId: "anthropic", wire: "anthropic-messages", api: "anthropic-messages", stop: "end_turn" } as const;

/** OpenAI's error body (`docs/law/openai-api-surface-replies.md`, Errors and rate limits). */
function openAiRefusal(code: string | null, type: string): () => Response {
  return () => Response.json({ error: { message: "refused", type, param: null, code } }, { status: STATUS_RATE_LIMITED });
}

/** Anthropic's error body (`docs/law/anthropic-api-surface-replies.md`): the code rides `error.details.error_code`. */
function anthropicRefusal(status: number, errorCode: string | undefined, headers: Record<string, string> = {}): () => Response {
  const details = errorCode === undefined ? {} : { details: { ["error_code"]: errorCode } };
  return () =>
    Response.json({ type: "error", error: { type: "rate_limit_error", message: "refused", ...details }, ["request_id"]: "req_fixture" }, { status, headers });
}

// Every code the classifier reads as a spend cap gets its own refusal, so a code added there is a case here.
const OPENAI_BILLING_CASES = OPENAI_SPEND_CODES.flatMap((code) =>
  OPENAI_ROUTES.map((row) => ({ ...row, code, refusal: openAiRefusal(code, "insufficient_quota") })),
);
// The long-standing quota body names the billing type with no code at all.
const OPENAI_QUOTA_TYPE_CASES = OPENAI_ROUTES.map((row) => ({
  ...row,
  code: "type insufficient_quota, no code",
  refusal: openAiRefusal(null, "insufficient_quota"),
}));
const ANTHROPIC_BILLING_CASES = ANTHROPIC_SPEND_CODES.map((code) => ({
  ...ANTHROPIC_ROW,
  code,
  refusal: anthropicRefusal(STATUS_RATE_LIMITED, code),
}));

test.for([...OPENAI_BILLING_CASES, ...OPENAI_QUOTA_TYPE_CASES, ...ANTHROPIC_BILLING_CASES])(
  "a $providerId $api 429 naming $code fails the turn once as billing",
  async (row) => {
    const { error, sent } = await driveRefusedChat(row, { providerId: row.providerId, refusal: row.refusal });
    expect({ kind: error?.kind, retryable: error?.retryable, sent: sent.length }).toEqual({ kind: "billing", retryable: false, sent: 1 });
  },
);

// The temporary 429 codes keep retrying: the positive control for the billing cases above.
test.for(
  OPENAI_ROUTES.flatMap((row) => [
    { ...row, code: "rate_limit_exceeded", type: "requests" },
    { ...row, code: "slow_down", type: "rate_limit_error" },
  ]),
)("a $providerId $api 429 naming $code still retries", async (row) => {
  const { all } = await liveWaitTurn(row, openAiRefusal(row.code, row.type));
  expect(all.map(describeWait)).toEqual(["api_retry", "rate_limit:rejected", "rate_limit:allowed"]);
});

test("an anthropic ramp-limit 429 still retries", async () => {
  const { all } = await liveWaitTurn(ANTHROPIC_ROW, anthropicRefusal(STATUS_RATE_LIMITED, "ramp_limit_exceeded"));
  expect(all.map(describeWait)).toEqual(["api_retry", "rate_limit:rejected", "rate_limit:allowed"]);
});

test("an anthropic 500 with x-should-retry false fails the turn once, and the same 500 without it retries", async () => {
  const refused = await driveRefusedChat(ANTHROPIC_ROW, {
    providerId: ANTHROPIC_ROW.providerId,
    refusal: anthropicRefusal(HTTP_STATUS.internalServerError, undefined, { ["x-should-retry"]: "false" }),
  });
  expect({ kind: refused.error?.kind, retryable: refused.error?.retryable, sent: refused.sent.length }).toEqual({ kind: "server", retryable: false, sent: 1 });
  const { all } = await liveWaitTurn(ANTHROPIC_ROW, anthropicRefusal(HTTP_STATUS.internalServerError, undefined));
  expect(all.map(describeWait)).toEqual(["api_retry"]);
});
