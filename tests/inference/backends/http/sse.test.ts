// @subject packages/inference/src/backends/http/sse.ts
// The one place an OpenAI-dialect `data:` stream is split. The reader yields each JSON payload and stops at `[DONE]`;
// a data line that is not JSON is a final protocol error that quotes none of it, a line past the buffer limit is refused,
// and a last line the server never terminated is still read. The frame transform rewrites the frames it is asked to and
// forwards every other byte as sent, including a tail that outgrew the limit.

import { ProviderError } from "@orb/inference";
import { errorChainMessages, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { encodeSseData, parseOpenAiSse, SSE_BUFFER_LIMIT, SSE_DONE_LINE, sseFrameTransform } from "#inference/backends/http/sse.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A rewrite that names no frame: every frame is forwarded as sent. */
function forward(frame: string): string | undefined {
  return new Map<string, string>().get(frame);
}

function streamOf(...chunks: readonly string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller): void {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

async function eventsIn(body: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of parseOpenAiSse(body)) {
    events.push(event);
  }
  return events;
}

async function eventsOf(...chunks: readonly string[]): Promise<unknown[]> {
  return await eventsIn(streamOf(...chunks));
}

async function transformed(rewrite: (frame: string) => string | undefined, ...chunks: readonly string[]): Promise<string> {
  const out = streamOf(...chunks).pipeThrough(sseFrameTransform(rewrite));
  let text = "";
  for await (const chunk of out) {
    text += decoder.decode(chunk, { stream: true });
  }
  return text;
}

test("the reader yields each data payload in order, skips comments, blank lines and other fields, and stops at DONE", async () => {
  const events = await eventsOf(': keep-alive\n\nevent: message\ndata: {"n":1}\n\n', 'data:{"n":2}\r\n\r\n', `${SSE_DONE_LINE}data: {"n":3}\n\n`);

  expect(events).toStrictEqual([{ n: 1 }, { n: 2 }]);
});

test("a data line split across chunks is read whole, and a last line the server never ended is flushed at the end", async () => {
  expect(await eventsOf('data: {"n"', ":1}\n\ndata: ", '{"n":2}')).toStrictEqual([{ n: 1 }, { n: 2 }]);
});

// The parser's own error quotes the payload's opening characters, a cut of a key that matches no spelling the scrub knows.
test("a data line that opens with a key is a final protocol error that keeps no fragment of it down the chain", async () => {
  const key = "synthetic-long-connection-key-0123456789";
  const events: unknown[] = [];
  const failure = await (async (): Promise<void> => {
    for await (const event of parseOpenAiSse(streamOf(`data: {"n":1}\n\ndata: ${key} is not a valid key\n\n`))) {
      events.push(event);
    }
  })().then(
    () => null,
    (error: unknown) => error,
  );
  // The control: the line before the broken one was read.
  expect(events).toStrictEqual([{ n: 1 }]);
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "invalid", retryable: false });
  expect(nonEmpty(errorChainMessages(failure)).filter((message) => message.includes(key.slice(0, 6)))).toEqual([]);
});

// The refusal is a protocol error by type, so its finality never rests on how a transport classifier reads its words.
test("a line past the buffer limit is a final protocol error with the limit named, and one at the limit is read", async () => {
  const atLimit = `data: ${JSON.stringify("y".repeat(SSE_BUFFER_LIMIT - 'data: ""'.length))}\n\n`;
  expect(atLimit.indexOf("\n")).toBe(SSE_BUFFER_LIMIT);
  expect(await eventsOf(atLimit)).toHaveLength(1);

  const refusal = eventsOf(`data: ${"z".repeat(SSE_BUFFER_LIMIT)}`);
  await expect(refusal).rejects.toBeInstanceOf(ProviderError);
  await expect(refusal).rejects.toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining(`${SSE_BUFFER_LIMIT}-character limit`) });
});

/** A body that sends `head` and then holds open, recording whether a reader cancelled it. */
function heldOpen(head: string): { readonly body: ReadableStream<Uint8Array>; readonly cancelled: () => boolean } {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller): void {
      controller.enqueue(encoder.encode(head));
    },
    cancel(): void {
      cancelled = true;
    },
  });
  return { body, cancelled: () => cancelled };
}

// A body left uncancelled keeps the request's socket open, and the vendor keeps generating into it.
test("a reader that stops early, on a refused line, at DONE or by its consumer's return, cancels the body", async () => {
  const refused = heldOpen('data: {"n":1}\n\ndata: {not json}\n\n');
  await expect(eventsIn(refused.body)).rejects.toBeInstanceOf(ProviderError);
  expect(refused.cancelled()).toBe(true);

  const done = heldOpen(`data: {"n":1}\n\n${SSE_DONE_LINE}`);
  expect(await eventsIn(done.body)).toStrictEqual([{ n: 1 }]);
  expect(done.cancelled()).toBe(true);

  const left = heldOpen('data: {"n":1}\n\ndata: {"n":2}\n\n');
  const reader = parseOpenAiSse(left.body);
  expect(await reader.next()).toStrictEqual({ done: false, value: { n: 1 } });
  await reader.return(undefined);
  expect(left.cancelled()).toBe(true);
});

test("the frame transform rewrites the frames it names, forwards the others with their own separator, and joins frames split across chunks", async () => {
  const rewrite = (frame: string): string | undefined => (frame === 'data: {"n":1}' ? encodeSseData({ n: 10 }) : undefined);
  const out = await transformed(rewrite, 'data: {"n"', ':1}\n\nevent: ping\r\n\r\ndata: {"n":2}\n\n');

  expect(out).toBe('data: {"n":10}\n\nevent: ping\r\n\r\ndata: {"n":2}\n\n');
});

test("the frame transform forwards an unterminated tail at the end, and a tail past the limit as it comes rather than refusing", async () => {
  expect(await transformed(forward, 'data: {"n":1}\n\ndata: {"tail"')).toBe('data: {"n":1}\n\ndata: {"tail"');

  const huge = `data: ${"q".repeat(SSE_BUFFER_LIMIT + 10)}`;
  const framed: string[] = [];
  const recording = (frame: string): string | undefined => {
    framed.push(frame);
    return forward(frame);
  };
  expect(await transformed(recording, huge, "\n\n")).toBe(`${huge}\n\n`);
  // The oversize tail went through unframed, so the closing separator framed an empty frame, not the tail.
  expect(framed).toStrictEqual([""]);
});
