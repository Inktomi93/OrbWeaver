// @subject packages/inference/src/backends/local-light/scheduled-cache.ts
// @subject packages/inference/src/backends/local-light/tasks.ts
// A person's search runs ahead of queued indexing on the local-light worker (Knowledge-Cluster.md, local native CPU
// budget): a text-to-image query through the clip text tower takes the same query priority as a text query embed, while a
// caption embedded for indexing waits its turn. The model edge is scripted through the harness's cache seam; every model
// call holds until the case lets it finish, so the case reads the order the scheduler started them in.
import { LOCAL_LIGHT_SEED_ROWS } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { DEFAULT_EMBED_MODEL } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

const IMAGE_QUERY = "a lighthouse at dusk";
const CAPTION = "a caption of an indexed portrait";

interface HeldCall {
  readonly label: string;
  readonly finish: () => void;
}

interface HeldModel {
  readonly cache: LocalLightModelCache;
  readonly started: HeldCall[];
  readonly holding: { on: boolean };
}

/** A model whose calls each hold until finished while `holding.on`; `started` lists the held calls in the order they began. */
function heldModel(width: () => number): HeldModel {
  const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
  const started: HeldCall[] = [];
  const holding = { on: false };
  const answer = (label: string, texts: readonly string[]): Promise<Float32Array[]> => {
    const vectors = texts.map(() => new Float32Array(width()).fill(1));
    if (!holding.on) {
      return Promise.resolve(vectors);
    }
    const done = Promise.withResolvers<Float32Array[]>();
    started.push({ label, finish: () => done.resolve(vectors) });
    return done.promise;
  };
  const cache: LocalLightModelCache = {
    embedTexts: (_model, texts): Promise<Float32Array[]> => answer(`index ${texts.join(",")}`, texts),
    embedClipTexts: (_model, texts): Promise<Float32Array[]> => answer(`clip ${texts.join(",")}`, texts),
    scorePairs: unscripted,
    embedImages: unscripted,
    preload: (): Promise<void> => Promise.resolve(),
    loadFailed: (): boolean => false,
  };
  return { cache, started, holding };
}

// One macrotask turn drains every microtask a queued call still needs to reach the scheduler; no timer is involved.
const nextTask = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("a text-to-image query runs ahead of queued indexing, and a caption embedded for indexing waits behind it", async () => {
  let width = 0;
  const model = heldModel(() => width);
  await using root = await createRuntimeRoot({ localLightCache: model.cache });
  const signal = new AbortController().signal;
  const text = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  const image = await runtimeConnection(root, "imageEmbed", {
    providerId: "local-light",
    model: LOCAL_LIGHT_SEED_ROWS[0].model,
    baseUrl: null,
    allowBackground: true,
  });
  if (image.capability.kind !== "embedding") {
    throw new Error("the local-light image connection did not resolve an embedding capability");
  }
  width = image.capability.embedding.dims;
  // Warm both encoders, so no first-load preload queues ahead of the calls the case orders.
  await root.app.runtime.executor.imageEmbed({ signal, connection: image, input: { kind: "text", input: "warm" } });
  await root.app.runtime.executor.embed({ signal, connection: text, input: "warm" });

  model.holding.on = true;
  const running = root.app.runtime.executor.embed({ signal, connection: text, input: "a" });
  await expect.poll(() => model.started.length).toBe(1);
  // Two indexing batches: the second text is past twice the first's length, so it opens a call of its own.
  const queued = root.app.runtime.executor.embed({ signal, connection: text, input: ["b", "c".repeat(10)] });
  const caption = root.app.runtime.executor.imageEmbed({
    signal,
    connection: image,
    input: { kind: "multimodal", input: { image: new Uint8Array([1]), text: CAPTION }, allowTextFallback: true },
  });
  await nextTask();
  const query = root.app.runtime.executor.imageEmbed({ signal, connection: image, input: { kind: "text", input: IMAGE_QUERY } });
  await nextTask();

  for (let finished = 0; finished < 5; finished += 1) {
    await expect.poll(() => model.started.length).toBe(finished + 1);
    model.started[finished]?.finish();
  }
  await Promise.all([running, queued, caption, query]);
  expect(model.started.map((call) => call.label)).toEqual(["index a", `clip ${IMAGE_QUERY}`, "index b", `index ${"c".repeat(10)}`, `clip ${CAPTION}`]);
});
