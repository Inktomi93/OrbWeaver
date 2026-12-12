// @subject packages/inference/src/backends/http/stream-read.ts
import { expect, test } from "@orb/testkit/node";
import { readableFrom } from "#inference/backends/http/stream-read.ts";

class TornReply extends Error {}

test("a source whose own read fails ends the stream with the transform's reading of that failure", async () => {
  const reset = new Error("socket reset");
  const source = new ReadableStream<string>({
    pull(controller): void {
      controller.error(reset);
    },
  });
  const out = readableFrom(source, async function* (items): AsyncGenerator<string> {
    try {
      for await (const item of items) {
        yield item;
      }
    } catch (error) {
      throw new TornReply("the reply was cut", { cause: error });
    }
  });
  const failure = await out
    .getReader()
    .read()
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(failure).toBeInstanceOf(TornReply);
  expect(failure).toMatchObject({ cause: reset });
});
