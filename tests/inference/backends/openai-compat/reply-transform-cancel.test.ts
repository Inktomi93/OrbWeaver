// @subject packages/inference/src/backends/openai-compat/ollama-native.ts
// @subject packages/inference/src/backends/openai-compat/response-map.ts
// @subject packages/inference/src/backends/http/stream-read.ts
// A reply the openai-compatible wire re-spells before the SDK reads it (Ollama's NDJSON as SSE, a response map's
// reshaped chunks) ends its own request: a read that fails cancels the server's body, and so does a consumer's cancel
// while a body read is still pending. Neither waits on the turn's abort, so a transform used outside a turn holds no
// socket open. Each case drives the wire's own reply translation over a body that holds open until cancelled.
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { EVENT_STREAM } from "#inference/backends/http/wire-literals.ts";
import { fromOllamaChat } from "#inference/backends/openai-compat/ollama-native.ts";
import { responseMapTranslation } from "#inference/backends/openai-compat/response-map.ts";

const NDJSON = "application/x-ndjson";
const LABEL = "reply transform";

interface HeldBody {
  readonly body: ReadableStream<Uint8Array>;
  readonly cancelled: () => boolean;
}

/** A body that sends `head` and then holds open until a reader cancels it. */
function heldBody(head: string): HeldBody {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller): void {
      if (head !== "") {
        controller.enqueue(new TextEncoder().encode(head));
      }
    },
    cancel(): void {
      cancelled = true;
    },
  });
  return { body, cancelled: () => cancelled };
}

const ollama = (held: HeldBody): Promise<Response> => fromOllamaChat(new Response(held.body, { headers: { "content-type": NDJSON } }), LABEL);

const reshaped = (held: HeldBody): Promise<Response> => {
  const translate = responseMapTranslation({ responseMap: { contentPath: "result.text" }, reasoningKeys: undefined, label: LABEL });
  if (translate === undefined) {
    throw new Error("a response map must ask for a translation");
  }
  return translate(new Response(held.body, { headers: { "content-type": EVENT_STREAM } }));
};

const TRANSLATIONS = [
  {
    name: "Ollama's NDJSON",
    translate: ollama,
    broken: "<html>bad gateway</html>\n",
    whole: `${JSON.stringify({ model: "fixture", message: { role: "assistant", content: "hi" }, done: false })}\n`,
  },
  { name: "a response map's reshape", translate: reshaped, broken: "data: {not json}\n\n", whole: `data: ${JSON.stringify({ result: { text: "hi" } })}\n\n` },
] as const;

test.for(TRANSLATIONS)("$name: a line the read refuses fails the reply and cancels the server's body", async ({ translate, broken, whole }) => {
  const held = heldBody(whole + broken);
  const reader = (await translate(held)).body?.getReader();
  // The control: the line before the refused one was read and handed on.
  expect((await reader?.read())?.done).toBe(false);
  await expect(reader?.read()).rejects.toBeInstanceOf(ProviderError);
  expect(held.cancelled()).toBe(true);
});

test.for(TRANSLATIONS)("$name: a consumer's cancel while a body read is pending cancels the server's body", async ({ translate, whole }) => {
  const held = heldBody(whole);
  const reader = (await translate(held)).body?.getReader();
  expect((await reader?.read())?.done).toBe(false);
  // The next read waits on a body that sends nothing more; the cancel must reach the body anyway.
  const pending = reader?.read();
  await reader?.cancel(new Error("the consumer left"));
  expect(held.cancelled()).toBe(true);
  expect((await pending)?.done).toBe(true);
});
