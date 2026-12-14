// @subject packages/inference/src/backends/language-model/fetch.ts
// @subject packages/inference/src/backends/wire/upstream-echo.ts
// A router asked to echo returns the body it actually forwarded on an early frame of the stream; the route's echo row
// names the ask and the answer (OpenRouter's is `debug.echo_upstream_body`). The transport records it beside the
// request it sent, scrubbed by the same value pass the request body takes, and records nothing when the final outgoing
// body never asked, whatever the provider echoes anyway.

import type { WireCapture } from "@orb/contracts/debug";
import { wireCaptureSchema } from "@orb/contracts/debug";
import type { EchoSpelling } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import type { InferenceDeps } from "@orb/inference";
import { ownText } from "@orb/inference";
import { createFrozenClock, present, testModelId, testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { wrapFetch } from "#inference/backends/language-model/fetch.ts";
import { resolvedScrubSet } from "#inference/contract/sanitize.ts";
import { ECHO_SPELLINGS } from "#inference/plan/features.ts";

// The clock a cut rate limit's `retry-after` is read against.
const CLOCK = createFrozenClock();

const MODEL = testModelId("echo-model");
const PROVIDER = testProviderId("echo-provider");
const SECRET = "echo-secret-value-1234";

/** The body the provider says it forwarded: our own fields, its routing rewrite, and the key it says it saw. */
const ECHOED: Record<string, unknown> = { model: MODEL, prompt: "cached", ["api_key"]: SECRET, debug: { ["echo_upstream_body"]: true } };

const ASKED: Record<string, unknown> = {
  model: MODEL,
  stream: true,
  messages: [{ role: "user", content: "hello" }],
  debug: { ["echo_upstream_body"]: true },
};
const UNSKED: Record<string, unknown> = { model: MODEL, stream: true, messages: [{ role: "user", content: "hello" }] };

const REPLY_CHUNK: Record<string, unknown> = { id: "gen-1", model: MODEL, choices: [{ delta: { content: "hi" }, ["finish_reason"]: null }] };

function frame(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

const DONE_LINE = "data: [DONE]\n\n";

/** A request carrying a `debug` block for other purposes: the echo switch is present and off. */
const DEBUG_OFF: Record<string, unknown> = { ...ASKED, debug: { ["echo_upstream_body"]: false } };

/** The echo frame, then one reply chunk and the terminator. */
const ECHO_FRAME = frame({ id: "gen-1", model: MODEL, choices: [], debug: { ["echo_upstream_body"]: ECHOED } });
const ECHO_STREAM = `${ECHO_FRAME}${frame(REPLY_CHUNK)}${DONE_LINE}`;
/** An SSE writer that pads the first `data:` line with whitespace; the frame is the same echo. */
const SPACED_ECHO_STREAM = ` ${ECHO_FRAME}${frame(REPLY_CHUNK)}${DONE_LINE}`;
/** A provider that answers the asking send with no echo frame at all: one reply chunk and the terminator. */
const UNSKED_STREAM = `${frame(REPLY_CHUNK)}${DONE_LINE}`;

type SinkEntry = Parameters<NonNullable<InferenceDeps["captureWire"]>>[0];

interface Scripted {
  readonly entries: SinkEntry[];
  readonly provider: typeof fetch;
}

/** `wrapFetch` over a provider that answers `stream`, with the sink collecting every entry it emits. */
function scripted(
  stream: string,
  { reply = false, echo = ECHO_SPELLINGS["openrouter-debug"] }: { reply?: boolean; echo?: EchoSpelling | null } = {},
): Scripted {
  const entries: SinkEntry[] = [];
  const args: Parameters<typeof wrapFetch>[0] = {
    fetch: async () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: ownText`echo test`,
    now: CLOCK.now,
    upstreamEcho: echo,
    capture: {
      sink: (entry) => entries.push(entry),
      chatId: undefined,
      buddyStep: undefined,
      api: "chat-completions",
      wire: WIRE.openaiCompat,
      providerId: PROVIDER,
      model: MODEL,
      reply,
    },
  };
  return { entries, provider: wrapFetch(args) };
}

/** Send `request` and drain the SDK's branch, so the capture tap's own read settles too. */
async function send(provider: typeof fetch, request: Record<string, unknown>): Promise<void> {
  const response = await provider("https://example.test/v1/chat/completions", { method: "POST", body: JSON.stringify(request) });
  await response.text();
}

// The sink's entry is the row before the root's clock stamps it; the contract parses the stamped row.
function captured(entry: SinkEntry): WireCapture {
  return wireCaptureSchema.parse({ ...entry, at: 1 });
}

test("a connection that asks for the echo records the body the provider forwarded, scrubbed like the request, with no reply text", async () => {
  const { entries, provider } = scripted(ECHO_STREAM);
  await send(provider, ASKED);
  await expect.poll(() => entries.length).toBe(1);

  const entry = present(entries.map(captured)[0]);
  // The request half is the body we sent, unchanged by the echo machinery.
  expect(entry.body).toStrictEqual(ASKED);
  // The provider's half is what it says it forwarded, and the credential it echoed is gone.
  expect(entry.upstreamBody).toMatchObject({ model: MODEL, prompt: "cached" });
  expect(JSON.stringify(entry.upstreamBody)).not.toContain(SECRET);
  // Asking for the echo never turns on the reply tap: the model's prose stays out of the ring.
  expect(entry.responseBody).toBeUndefined();
});

test("a provider that echoes a request nobody asked to echo leaves no upward body behind", async () => {
  // The same stream — the provider answers every send with its echo frame — over a request that never asked.
  const { entries, provider } = scripted(ECHO_STREAM);
  await send(provider, UNSKED);
  await expect.poll(() => entries.length).toBe(1);

  const entry = present(entries.map(captured)[0]);
  expect(entry.body).toStrictEqual(UNSKED);
  expect(entry.upstreamBody).toBeUndefined();
});

test("a debug block that does not ask for the echo leaves no upward body behind", async () => {
  const { entries, provider } = scripted(ECHO_STREAM);
  await send(provider, DEBUG_OFF);
  await expect.poll(() => entries.length).toBe(1);

  const entry = present(entries.map(captured)[0]);
  expect(entry.body).toStrictEqual(DEBUG_OFF);
  expect(entry.upstreamBody).toBeUndefined();
});

test("the echo frame is read from a `data:` line padded with whitespace", async () => {
  const { entries, provider } = scripted(SPACED_ECHO_STREAM);
  await send(provider, ASKED);
  await expect.poll(() => entries.length).toBe(1);

  const entry = present(entries.map(captured)[0]);
  expect(entry.upstreamBody).toMatchObject({ model: MODEL, prompt: "cached" });
});

test("with the reply tap also on, one entry carries the literal reply and the provider's echo", async () => {
  const { entries, provider } = scripted(ECHO_STREAM, { reply: true });
  await send(provider, ASKED);
  await expect.poll(() => entries.length).toBe(1);

  const entry = present(entries.map(captured)[0]);
  expect(entry.responseBody).toContain('"content":"hi"');
  expect(entry.upstreamBody).toMatchObject({ prompt: "cached" });
});

// A reply that echoes the key with one character written as a `\u` escape: the capture keeps the reply's literal bytes,
// and only the run that spells the key is masked (Tier-3b-Providers §10.14).
const ESCAPED_KEY = `\\u${(SECRET.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}${SECRET.slice(1)}`;
const LITERAL_ACCENT = "caf\\u00e9";
const ESCAPED_ECHO_STREAM = `data: {"id":"gen-1","choices":[{"delta":{"content":"your key ${ESCAPED_KEY} and ${LITERAL_ACCENT}"}}]}\n\n${DONE_LINE}`;

test("a reply that echoes the key in an escaped spelling is captured with the key masked and its other bytes literal", async () => {
  const { entries, provider } = scripted(ESCAPED_ECHO_STREAM, { reply: true });
  await send(provider, UNSKED);
  await expect.poll(() => entries.length).toBe(1);

  const entry = present(entries.map(captured)[0]);
  expect(entry.responseBody).not.toContain(SECRET.slice(1));
  // Positive control: the capture still holds the reply as the wire spelled it.
  expect(entry.responseBody).toContain(LITERAL_ACCENT);
  expect(entry.responseBody).toContain('"content":"your key ');
});

// OpenRouter's Responses stream answers on a `response.debug` frame after the envelope's own frames (live, Claude).
const RESPONSES_ECHO_STREAM = [
  frame({ type: "response.created", response: { id: "resp-1" } }),
  frame({ type: "response.in_progress", response: { id: "resp-1" } }),
  frame({ type: "response.debug", debug: { ["echo_upstream_body"]: ECHOED } }),
  frame({ type: "response.output_text.delta", delta: "hi" }),
].join("");

test("a Responses stream's echo on its debug frame is recorded, though frames without one come first", async () => {
  const { entries, provider } = scripted(RESPONSES_ECHO_STREAM);
  await send(provider, ASKED);
  await expect.poll(() => entries.length).toBe(1);
  expect(present(entries.map(captured)[0]).upstreamBody).toMatchObject({ model: MODEL, prompt: "cached" });
});

test("a send whose consumer throws after the first frame still records its row and echo once the rest arrives", async () => {
  const { entries, provider } = scripted(RESPONSES_ECHO_STREAM);
  const response = await provider("https://example.test/v1/responses", { method: "POST", body: JSON.stringify(ASKED) });
  const reader = present(response.body).getReader();
  await reader.read();
  // The SDK's side breaks the turn, as a refused frame does: its branch is cancelled with the reply unread.
  await reader.cancel(new Error("refused frame"));
  await expect.poll(() => entries.length).toBe(1);
  expect(present(entries.map(captured)[0]).upstreamBody).toMatchObject({ model: MODEL, prompt: "cached" });
});

test("a provider that echoes nothing still leaves the asking step's request row", async () => {
  const { entries, provider } = scripted(UNSKED_STREAM);
  await send(provider, ASKED);
  await expect.poll(() => entries.length).toBe(1);

  const entry = present(entries.map(captured)[0]);
  expect(entry.body).toStrictEqual(ASKED);
  expect(entry.upstreamBody).toBeUndefined();
});

// A second router that asks and answers under its own paths: one row, driven through the same transport.
const TRACE_ECHO: EchoSpelling = { ask: ["trace", "forward"], answer: ["trace", "forwarded"] };
const TRACE_ASKED: Record<string, unknown> = { ...UNSKED, trace: { forward: true } };
const TRACE_STREAM = `${frame({ id: "gen-1", model: MODEL, choices: [], trace: { forwarded: ECHOED } })}${frame(REPLY_CHUNK)}${DONE_LINE}`;

test("another router's echo row is recorded through the same path, and its ask means nothing to a route without that row", async () => {
  const traced = scripted(TRACE_STREAM, { echo: TRACE_ECHO });
  await send(traced.provider, TRACE_ASKED);
  await expect.poll(() => traced.entries.length).toBe(1);
  expect(present(traced.entries.map(captured)[0]).upstreamBody).toMatchObject({ model: MODEL, prompt: "cached" });

  // The OpenRouter row does not read the other router's ask.
  const routed = scripted(TRACE_STREAM);
  await send(routed.provider, TRACE_ASKED);
  await expect.poll(() => routed.entries.length).toBe(1);
  expect(present(routed.entries.map(captured)[0]).upstreamBody).toBeUndefined();
});

test("a route with no echo row records no upward body even when its body carries an ask", async () => {
  const { entries, provider } = scripted(ECHO_STREAM, { echo: null });
  await send(provider, ASKED);
  await expect.poll(() => entries.length).toBe(1);
  expect(present(entries.map(captured)[0]).upstreamBody).toBeUndefined();
});
