// @subject packages/inference/src/backends/language-model/fetch.ts
// A Google image reply is as large as the pictures it carries: a reply of several 4K pictures past the chat and embed
// success bound reaches the caller whole, and only a body past the image reply bound is refused, its stream cancelled.
// The provider's HTTP edge is scripted; no call leaves the process.
import { Buffer } from "node:buffer";
import { expect, test } from "@orb/testkit/node";
import { IMAGE_REPLY_BODY_LIMIT, SUCCESS_BODY_LIMIT } from "#inference/backends/http/wire-literals.ts";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const PRO_IMAGE = "gemini-3-pro-image";
const BASE64 = "base64";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// One large picture's bytes: its base64 runs about 24 MiB, past the size of a 4K reply Google users report.
const PICTURE_BYTES = 18 * 1_048_576;
const PICTURES = 4;
const BODY_CHUNK_CHARS = 1_048_576;

const picture = (): string => {
  const bytes = new Uint8Array(PICTURE_BYTES);
  bytes.set(PNG_SIGNATURE);
  return Buffer.from(bytes).toString(BASE64);
};

function generateContentOf(fetchPost: () => Response): typeof fetch {
  return (input, init) => Promise.resolve(new Request(input, init).method === "GET" ? Response.json({ models: [] }) : fetchPost());
}

test("a Google reply of several 4K pictures past the chat success bound reaches the caller with every picture", async () => {
  const data = picture();
  const reply = {
    candidates: [
      {
        content: { role: "model", parts: Array.from({ length: PICTURES }, () => ({ inlineData: { mimeType: "image/png", data } })) },
        finishReason: "STOP",
      },
    ],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: PICTURES * 2000, totalTokenCount: 1 + PICTURES * 2000 },
  };
  const body = JSON.stringify(reply);
  expect(body.length, "the reply outgrows the chat success bound").toBeGreaterThan(SUCCESS_BODY_LIMIT);
  await using root = await createRuntimeRoot({
    providerFetch: generateContentOf(() => new Response(body, { headers: { "content-type": "application/json" } })),
  });
  const connection = await wireConnection(root, { task: "generateImage", providerId: "google", model: PRO_IMAGE });

  const result = await root.app.runtime.executor.generateImage({
    signal: new AbortController().signal,
    connection,
    prompt: "four lakes",
    size: { width: 4096, height: 4096 },
  });

  expect(result.images.map((image) => image.base64?.length)).toStrictEqual(Array.from({ length: PICTURES }, () => data.length));
});

test("a Google image reply body past the image reply bound is refused as a final server error, its stream cancelled, not drained", async () => {
  const chunk = new TextEncoder().encode(" ".repeat(BODY_CHUNK_CHARS));
  // Twice the bound: a reader that drains the body pulls every chunk.
  const chunks = 2 * Math.ceil(IMAGE_REPLY_BODY_LIMIT / BODY_CHUNK_CHARS);
  const state = { pulled: 0 };
  const lazyBody = (): Response =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller): void {
          state.pulled += 1;
          controller.enqueue(chunk);
          if (state.pulled >= chunks) {
            controller.close();
          }
        },
      }),
      { headers: { "content-type": "application/json" } },
    );
  await using root = await createRuntimeRoot({ providerFetch: generateContentOf(lazyBody) });
  const connection = await wireConnection(root, { task: "generateImage", providerId: "google", model: PRO_IMAGE });

  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake" }),
  );

  expect(error).toMatchObject({ kind: "server", retryable: false });
  expect(state.pulled, "the read reached the image reply bound").toBeGreaterThanOrEqual(Math.floor(IMAGE_REPLY_BODY_LIMIT / BODY_CHUNK_CHARS));
  expect(state.pulled).toBeLessThan(chunks);
});
