// @subject packages/inference/src/backends/local-light/scheduled-cache.ts
// @subject packages/inference/src/backends/local-light/tasks.ts
// @subject packages/inference/src/backends/local-light/readiness.ts
// A person's search runs ahead of queued indexing on the local-light worker (Knowledge-Cluster.md, local native CPU
// budget): a text-to-image query through the clip text tower takes the same query priority as a text query embed, while a
// caption embedded for indexing waits its turn, and a search's rerank runs ahead of indexing too. The first query on a cold model loads it at that priority too, and moves a
// load indexing started ahead of the work queued before it. The model edge is scripted through the harness's cache seam;
// every model call and load holds until the case lets it finish, so the case reads the order the scheduler started them in.
import type { EmbedInputType } from "@orb/contracts/inference";
import { LOCAL_LIGHT_MODELS, LOCAL_LIGHT_SEED_ROWS, modelIdSchema } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { LOCAL_LIGHT_LOAD_PRIORITY } from "@orb/inference";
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
  const started: HeldCall[] = [];
  const holding = { on: false };
  const held = <T>(label: string, value: T): Promise<T> => {
    if (!holding.on) {
      return Promise.resolve(value);
    }
    const done = Promise.withResolvers<T>();
    started.push({ label, finish: () => done.resolve(value) });
    return done.promise;
  };
  const answer = (label: string, texts: readonly string[]): Promise<Float32Array[]> =>
    held(
      label,
      texts.map(() => new Float32Array(width()).fill(1)),
    );
  const cache: LocalLightModelCache = {
    embedTexts: (_model, texts): Promise<Float32Array[]> => answer(`index ${texts.join(",")}`, texts),
    embedClipTexts: (_model, texts): Promise<Float32Array[]> => answer(`clip ${texts.join(",")}`, texts),
    scorePairs: (_model, query, documents): Promise<number[]> =>
      held(
        `rerank ${query}`,
        documents.map(() => 1),
      ),
    embedImages: (_model, images): Promise<Float32Array[]> =>
      held(
        "image",
        images.map(() => new Float32Array(width()).fill(1)),
      ),
    preload: (slot): Promise<void> => held(`load ${slot}`, undefined),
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

const RERANKER = modelIdSchema.parse(LOCAL_LIGHT_SEED_ROWS[1].model);
const LIGHT_RERANKER = modelIdSchema.parse(LOCAL_LIGHT_MODELS.lightReranker);

interface ColdModel {
  readonly model: HeldModel;
  readonly setWidth: (dims: number) => void;
}

function coldModel(): ColdModel {
  let width = 0;
  return {
    model: heldModel(() => width),
    setWidth: (dims): void => {
      width = dims;
    },
  };
}

/** Warm the root's reranker and leave its encoder never loaded, with the shared worker held by a running rerank and a
 *  background load of the light reranker queued behind it. */
async function coldEncoderBehindWork(
  root: Awaited<ReturnType<typeof createRuntimeRoot>>,
  { model, setWidth }: ColdModel,
): Promise<{
  readonly embed: (input: string, inputType: EmbedInputType) => Promise<unknown>;
  readonly held: Promise<unknown>;
}> {
  const signal = new AbortController().signal;
  const text = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (text.capability.kind !== "embedding") {
    throw new Error("the local-light text connection did not resolve an embedding capability");
  }
  setWidth(text.capability.embedding.dims);
  const reranker = await runtimeConnection(root, "rerank", { providerId: "local-light", model: RERANKER, baseUrl: null, allowBackground: true });
  const rerank = (query: string): Promise<unknown> =>
    root.app.runtime.executor.rerank({ signal, connection: reranker, query, documents: [{ id: "doc-0", text: "a document" }] });
  await rerank("warm");

  model.holding.on = true;
  const first = rerank("first");
  await expect.poll(() => model.started.length).toBe(1);
  const background = root.app.runtime.localLight.readiness.ready({ slot: "rerank", modelId: LIGHT_RERANKER }, LOCAL_LIGHT_LOAD_PRIORITY.background);
  await nextTask();
  return {
    embed: (input, inputType) => root.app.runtime.executor.embed({ signal, connection: text, input, inputType }),
    held: Promise.all([first, background]),
  };
}

/** Let each held call finish in the order it started until `count` have run, and answer that order. */
async function startedOrder(model: HeldModel, count: number): Promise<readonly string[]> {
  for (let finished = 0; finished < count; finished += 1) {
    await expect.poll(() => model.started.length).toBe(finished + 1);
    model.started[finished]?.finish();
  }
  return model.started.map((call) => call.label);
}

test("a query on a cold encoder loads it ahead of the background work queued before it, and the query runs next", async () => {
  const cold = coldModel();
  await using root = await createRuntimeRoot({ localLightCache: cold.model.cache });
  const { embed, held } = await coldEncoderBehindWork(root, cold);
  const query = embed("q", "query");
  await nextTask();
  expect(await startedOrder(cold.model, 4)).toEqual(["rerank first", "load embed", "index q", "load rerank"]);
  await Promise.all([query, held]);
});

test("a load indexing started on a cold encoder moves ahead of the queued background work once a query waits on it", async () => {
  const cold = coldModel();
  await using root = await createRuntimeRoot({ localLightCache: cold.model.cache });
  const { embed, held } = await coldEncoderBehindWork(root, cold);
  const indexing = embed("b", "document");
  await nextTask();
  const query = embed("q", "query");
  await nextTask();
  expect(await startedOrder(cold.model, 5)).toEqual(["rerank first", "load embed", "index q", "load rerank", "index b"]);
  await Promise.all([indexing, query, held]);
  // The control: the same load with no query waiting stays behind the background work queued before it.
  const quietModel = coldModel();
  await using quietRoot = await createRuntimeRoot({ localLightCache: quietModel.model.cache });
  const quiet = await coldEncoderBehindWork(quietRoot, quietModel);
  const alone = quiet.embed("b", "document");
  await nextTask();
  expect(await startedOrder(quietModel.model, 4)).toEqual(["rerank first", "load rerank", "load embed", "index b"]);
  await Promise.all([alone, quiet.held]);
});

test("a search's rerank runs ahead of indexing queued before it on the shared worker", async () => {
  const cold = coldModel();
  await using root = await createRuntimeRoot({ localLightCache: cold.model.cache });
  const signal = new AbortController().signal;
  const text = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (text.capability.kind !== "embedding") {
    throw new Error("the local-light text connection did not resolve an embedding capability");
  }
  cold.setWidth(text.capability.embedding.dims);
  const reranker = await runtimeConnection(root, "rerank", { providerId: "local-light", model: RERANKER, baseUrl: null, allowBackground: true });
  const rerank = (query: string): Promise<unknown> =>
    root.app.runtime.executor.rerank({ signal, connection: reranker, query, documents: [{ id: "doc-0", text: "a document" }] });
  const index = (input: string): Promise<unknown> => root.app.runtime.executor.embed({ signal, connection: text, input, inputType: "document" });
  // Warm both models, so no first-load preload queues ahead of the calls the case orders.
  await rerank("warm");
  await index("warm");

  cold.model.holding.on = true;
  const running = index("a");
  await expect.poll(() => cold.model.started.length).toBe(1);
  const queued = index("b");
  await nextTask();
  const search = rerank("search");
  await nextTask();
  expect(await startedOrder(cold.model, 3)).toEqual(["index a", "rerank search", "index b"]);
  await Promise.all([running, queued, search]);
});

test("a search's rerank on a cold reranker loads it ahead of indexing queued before it, and the rerank runs next", async () => {
  const cold = coldModel();
  await using root = await createRuntimeRoot({ localLightCache: cold.model.cache });
  const signal = new AbortController().signal;
  const text = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (text.capability.kind !== "embedding") {
    throw new Error("the local-light text connection did not resolve an embedding capability");
  }
  cold.setWidth(text.capability.embedding.dims);
  const reranker = await runtimeConnection(root, "rerank", { providerId: "local-light", model: RERANKER, baseUrl: null, allowBackground: true });
  const index = (input: string): Promise<unknown> => root.app.runtime.executor.embed({ signal, connection: text, input, inputType: "document" });
  // Only the encoder is warm: the reranker's first load is the search's own.
  await index("warm");

  cold.model.holding.on = true;
  const running = index("a");
  await expect.poll(() => cold.model.started.length).toBe(1);
  const queued = index("b");
  await nextTask();
  const search = root.app.runtime.executor.rerank({ signal, connection: reranker, query: "search", documents: [{ id: "doc-0", text: "a document" }] });
  await nextTask();
  expect(await startedOrder(cold.model, 4)).toEqual(["index a", "load rerank", "rerank search", "index b"]);
  await Promise.all([running, queued, search]);
});

const LOAD_REFUSAL = "scripted load refusal";

// A query's call queues behind its load before the load ends, so a load that fails must fail that call, never leave it
// waiting on the lane.
test("a query whose cold load fails is answered with the load's own failure, and the next query loads again", async () => {
  let width = 0;
  const model = heldModel(() => width);
  let refuse = true;
  const cache: LocalLightModelCache = {
    ...model.cache,
    preload: (): Promise<void> => (refuse ? Promise.reject(new Error(LOAD_REFUSAL)) : Promise.resolve()),
  };
  await using root = await createRuntimeRoot({ localLightCache: cache });
  const signal = new AbortController().signal;
  const text = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (text.capability.kind !== "embedding") {
    throw new Error("the local-light text connection did not resolve an embedding capability");
  }
  width = text.capability.embedding.dims;
  const query = (): Promise<unknown> => root.app.runtime.executor.embed({ signal, connection: text, input: "q", inputType: "query" });
  await expect(query()).rejects.toThrow(LOAD_REFUSAL);
  // The control: once the load succeeds the same query reaches the model and is answered.
  refuse = false;
  await expect(query()).resolves.toMatchObject({ vectors: [expect.any(Float32Array)] });
});
