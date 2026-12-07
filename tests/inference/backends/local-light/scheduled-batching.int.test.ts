// @subject packages/inference/src/backends/local-light/scheduled-cache.ts
// The scheduled cache groups the texts of one embed into model calls: shortest first, at most four to a call, a text
// longer than twice the call's first joining none, and a call padded to at most 8192 characters. The model edge is
// scripted through the harness's cache seam, so the case reads each call's texts by length, in the order the calls ran.
import type { LocalLightModelCache } from "@orb/inference";
import { DEFAULT_EMBED_MODEL } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

/** The text lengths of each model call one embed of `lengths` makes. */
async function callsFor(lengths: readonly number[]): Promise<readonly (readonly number[])[]> {
  const calls: number[][] = [];
  let width = 0;
  const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
  const localLightCache: LocalLightModelCache = {
    embedTexts: (_model, texts) => {
      calls.push(texts.map((text) => text.length));
      return Promise.resolve(texts.map(() => new Float32Array(width).fill(1)));
    },
    scorePairs: unscripted,
    embedImages: unscripted,
    embedClipTexts: unscripted,
    preload: () => Promise.resolve(),
    loadFailed: () => false,
  };
  await using root = await createRuntimeRoot({ localLightCache });
  const connection = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (connection.capability.kind !== "embedding") {
    throw new Error("the local-light embed connection did not resolve an embedding capability");
  }
  width = connection.capability.embedding.dims;
  const result = await root.app.runtime.executor.embed({
    signal: new AbortController().signal,
    connection,
    input: lengths.map((length, index) => String(index % 10).repeat(length)),
  });
  expect(result.vectors).toHaveLength(lengths.length);
  return calls;
}

test("texts join a call while within twice the first's length, four to a call, and a call padded past 8192 characters starts a new one", async () => {
  // Shortest first: 1 and 2 share a call (2 is not past twice 1); 3 is past twice 1 and opens one; 10 is past twice 3 and
  // opens the next, which takes 11; 100 stands alone.
  expect(await callsFor([100, 11, 3, 1, 10, 2])).toEqual([[1, 2], [3], [10, 11], [100]]);
  // A sixth equal text starts a second call: four to a call.
  expect(await callsFor([5, 5, 5, 5, 5, 5])).toEqual([
    [5, 5, 5, 5],
    [5, 5],
  ]);
  // Three texts of 3000 characters: a third would pad the call to 9000, past 8192.
  expect(await callsFor([3000, 3000, 3000])).toEqual([[3000, 3000], [3000]]);
});
