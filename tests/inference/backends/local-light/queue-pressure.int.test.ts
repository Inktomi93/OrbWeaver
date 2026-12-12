// @subject packages/inference/src/backends/local-light/scheduled-cache.ts
// @subject packages/inference/src/backends/local-light/readiness.ts
// What the local-light queue does under pressure. A call whose caller stopped waiting never starts a native pass, and a
// first load the full queue refused is not a failed load: the next check starts it afresh instead of answering `failed`.
// The model edge is scripted through the harness's cache seam and held until the case lets a call finish.
import { modelIdSchema } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { LOCAL_LIGHT_LOAD_PRIORITY } from "@orb/inference";
import { DEFAULT_EMBED_MODEL } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

interface HeldCall {
  readonly texts: readonly string[];
  readonly finish: () => void;
}

interface HeldTextModel {
  readonly cache: LocalLightModelCache;
  /** The texts of every call, in the order the calls began. */
  readonly began: (readonly string[])[];
  /** The calls held while `holding.on`, in the order they began. */
  readonly started: HeldCall[];
  readonly holding: { on: boolean };
}

/** A model whose text calls each hold until finished while `holding.on`. */
function heldTextModel(width: () => number): HeldTextModel {
  const began: (readonly string[])[] = [];
  const started: HeldCall[] = [];
  const holding = { on: false };
  const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
  const cache: LocalLightModelCache = {
    embedTexts: (_model, texts) => {
      const vectors = texts.map(() => new Float32Array(width()).fill(1));
      began.push(texts);
      if (!holding.on) {
        return Promise.resolve(vectors);
      }
      const done = Promise.withResolvers<Float32Array[]>();
      started.push({ texts, finish: () => done.resolve(vectors) });
      return done.promise;
    },
    scorePairs: unscripted,
    embedImages: unscripted,
    embedClipTexts: unscripted,
    preload: () => Promise.resolve(),
    loadFailed: () => false,
  };
  return { cache, began, started, holding };
}

// One macrotask turn drains every microtask a queued call still needs to reach the scheduler; no timer is involved.
const nextTask = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function warmConnection(
  root: Awaited<ReturnType<typeof createRuntimeRoot>>,
  width: { value: number },
): Promise<Awaited<ReturnType<typeof runtimeConnection<"embed">>>> {
  const connection = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (connection.capability.kind !== "embedding") {
    throw new Error("the local-light embed connection did not resolve an embedding capability");
  }
  width.value = connection.capability.embedding.dims;
  // Warm the encoder, so no first-load preload queues ahead of the calls the case orders.
  await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "warm" });
  return connection;
}

test("an indexing call whose caller aborted while it waited in the queue never starts a native pass", async () => {
  const width = { value: 0 };
  const model = heldTextModel(() => width.value);
  await using root = await createRuntimeRoot({ localLightCache: model.cache });
  const connection = await warmConnection(root, width);
  model.holding.on = true;
  const running = root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a" });
  await expect.poll(() => model.started.length).toBe(1);
  const stopped = new AbortController();
  const abandoned = root.app.runtime.executor.embed({ signal: stopped.signal, connection, input: "b".repeat(10) });
  const kept = root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "c".repeat(100) });
  await nextTask();
  stopped.abort();
  await expect(abandoned).rejects.toMatchObject({ kind: "aborted" });
  model.holding.on = false;
  model.started[0]?.finish();
  await Promise.all([running, kept]);
  await nextTask();
  // The running call and the one still wanted began; the abandoned text's pass never did.
  expect(model.began.slice(1)).toEqual([["a"], ["c".repeat(100)]]);
});

test("a first load the full queue refused is not remembered as a failed load", async () => {
  const width = { value: 0 };
  const model = heldTextModel(() => width.value);
  await using root = await createRuntimeRoot({ localLightCache: model.cache });
  const connection = await warmConnection(root, width);
  model.holding.on = true;
  const signal = new AbortController().signal;
  // Hold the shared worker, then fill its pending bound with calls queued behind the held one.
  const calls = Array.from({ length: 70 }, (_, index) => root.app.runtime.executor.embed({ signal, connection, input: `${index}`.repeat(1 + index * 3) }));
  const settled = Promise.allSettled(calls);
  await nextTask();
  const target = { slot: "embed", modelId: modelIdSchema.parse("probe/second-encoder") } as const;
  // The full queue turns the load away; the caller proceeds and meets the refusal itself.
  await root.app.runtime.localLight.readiness.check(target, LOCAL_LIGHT_LOAD_PRIORITY.background);
  model.holding.on = false;
  for (const call of model.started.splice(0)) {
    call.finish();
  }
  await expect.poll(async () => (await settled).length).toBe(70);
  expect(await root.app.runtime.localLight.readiness.check(target, LOCAL_LIGHT_LOAD_PRIORITY.background)).not.toBe("failed");
});
