// @subject packages/inference/src/backends/http/error-classify.ts
// A 429 before anything streams is retried on every hosted chat wire. With `Retry-After` the retry waits the stated
// seconds; without one it waits the exponential backoff, which never equals that figure. The wait is announced on
// the turn's event channel while it lasts, not when the turn settles.
import type { ChatApi, Wire } from "@orb/contracts/inference";
import type { ChatEvent } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { MS_PER_SECOND } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { observeRuntimeTimers } from "../roles/runtime.fixtures.ts";
import type { ChatScript } from "./runtime.fixtures.ts";
import { driveChat } from "./runtime.fixtures.ts";

const RETRY_AFTER_SECONDS = 2;
const STATED_WAIT_MS = RETRY_AFTER_SECONDS * MS_PER_SECOND;
const REQUEST_TIMEOUT_MS = 50;

const ROWS: readonly { readonly providerId: string; readonly wire: Wire; readonly api: ChatApi; readonly stop: string }[] = [
  { providerId: "openai", wire: "openai-compat", api: "chat-completions", stop: "stop" },
  { providerId: "openrouter", wire: "openai-compat", api: "chat-completions", stop: "stop" },
  { providerId: "nanogpt", wire: "openai-compat", api: "chat-completions", stop: "stop" },
  { providerId: "literouter", wire: "openai-compat", api: "chat-completions", stop: "stop" },
  { providerId: "deepseek", wire: "openai-compat", api: "responses", stop: "stop" },
  { providerId: "anthropic", wire: "anthropic-messages", api: "anthropic-messages", stop: "end_turn" },
  { providerId: "google", wire: "google-generative-ai", api: "google-generative-ai", stop: "stop" },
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
  expect(waitMs).toBeGreaterThan(0);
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
