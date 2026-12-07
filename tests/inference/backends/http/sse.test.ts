// @subject packages/inference/src/backends/http/sse.ts
// The one place an OpenAI-dialect `data:` stream is split. The reader yields each JSON payload and stops at `[DONE]`;
// a data line that is not JSON is a protocol error that names its head, a line past the buffer limit is refused, and a
// last line the server never terminated is still read. The frame transform rewrites the frames it is asked to and
// forwards every other byte as sent, including a tail that outgrew the limit.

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

async function eventsOf(...chunks: readonly string[]): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of parseOpenAiSse(streamOf(...chunks))) {
    events.push(event);
  }
  return events;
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

test("a data line that is not JSON is a protocol error naming its head, cut at 200 characters", async () => {
  // The protocol error carries the parser's own failure and the payload's head: the whole of a short one.
  await expect(eventsOf('data: {"n":1}\n\ndata: {oops\n\n')).rejects.toMatchObject({
    cause: expect.any(SyntaxError),
    message: expect.stringContaining("{oops"),
  });

  const long = `{${"x".repeat(300)}`;
  const cut = await eventsOf(`data: ${long}\n\n`).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(cut).toMatchObject({ cause: expect.any(SyntaxError), message: expect.stringContaining(long.slice(0, 200)) });
  expect(cut).not.toMatchObject({ message: expect.stringContaining(long.slice(0, 201)) });
});

test("a line past the buffer limit is refused with the limit named, and one at the limit is read", async () => {
  const atLimit = `data: ${JSON.stringify("y".repeat(SSE_BUFFER_LIMIT - 'data: ""'.length))}\n\n`;
  expect(atLimit.indexOf("\n")).toBe(SSE_BUFFER_LIMIT);
  expect(await eventsOf(atLimit)).toHaveLength(1);

  await expect(eventsOf(`data: ${"z".repeat(SSE_BUFFER_LIMIT)}`)).rejects.toThrow(
    `OpenAI-compatible SSE line exceeded the ${SSE_BUFFER_LIMIT}-character limit`,
  );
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
