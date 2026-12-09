// @subject packages/inference/src/backends/local-light/scheduled-cache.ts
// A model that answers fewer vectors than the texts it was handed would leave a text with no vector, which reads as a
// blank input. The scheduled cache every embed runs through refuses it with a count error, before the task layer's
// scatter could see a short reply.
import type { LocalLightModelCache } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { DEFAULT_EMBED_MODEL } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

test("a model cache that returns one vector for two texts fails the embed with a count error", async () => {
  const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
  let width = 0;
  const localLightCache: LocalLightModelCache = {
    embedTexts: () => Promise.resolve([new Float32Array(width).fill(1)]),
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
  const failure = await root.app.runtime.executor
    .embed({ signal: new AbortController().signal, connection, input: ["first", "second"] })
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure instanceof Error ? failure.message : "").toContain("wrong vector count");
});
