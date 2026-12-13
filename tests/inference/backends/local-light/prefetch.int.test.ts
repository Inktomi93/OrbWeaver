// @subject packages/inference/src/backends/local-light/prefetch.ts
// @subject packages/inference/src/backends/local-light/readiness.ts
// The boot warm-up walks the slots a task resolved to, one at a time, and a slot that fails to warm is a warning, never a
// crash and never the end of the walk. The composed root runs the production prefetch and readiness over a scripted
// cache, the one seam the worker's physical model calls sit behind.
import { modelIdSchema } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { LOCAL_LIGHT_LOAD_PRIORITY } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { vi } from "vitest";

const REFUSAL = "scripted download refusal";
const ENCODER = modelIdSchema.parse("scripted/encoder");
const RERANKER = modelIdSchema.parse("scripted/reranker");
const LATE = modelIdSchema.parse("scripted/late");

interface Preload {
  readonly slot: string;
  readonly modelId: string;
}

// A cache whose preload answers per model id and holds the walk where a case needs it held; every other call is refused,
// since the warm-up asks for nothing else.
function scriptedCache(answer: (modelId: string) => Promise<void>): { readonly cache: LocalLightModelCache; readonly asked: Preload[] } {
  const asked: Preload[] = [];
  const refused = (): Promise<never> => Promise.reject(new Error("the warm-up asked for inference"));
  const cache: LocalLightModelCache = {
    embedTexts: refused,
    embedImages: refused,
    embedClipTexts: refused,
    scorePairs: refused,
    preload: async (slot, modelId): Promise<void> => {
      asked.push({ slot, modelId });
      await answer(modelId);
    },
    loadFailed: () => false,
  };
  return { cache, asked };
}

test("a slot that fails to warm is a warning naming it, and the walk goes on to the next slot", async () => {
  const { cache, asked } = scriptedCache((modelId) => (modelId === ENCODER ? Promise.reject(new Error(REFUSAL)) : Promise.resolve()));
  await using root = await createServerHarness({ logLevel: "error", localLightCache: cache });
  using warning = vi.spyOn(root.logger, "warn");
  root.app.runtime.localLight.prefetch.start([
    { slot: "embed", modelId: ENCODER },
    { slot: "rerank", modelId: RERANKER },
  ]);
  await expect
    .poll(() => asked)
    .toEqual([
      { slot: "embed", modelId: ENCODER },
      { slot: "rerank", modelId: RERANKER },
    ]);
  await expect.poll(() => warning.mock.calls.map(([fields]) => fields)).toContainEqual({ slot: "embed", modelId: ENCODER, err: REFUSAL });
  // The control: the refusal belongs to the slot that failed, and the slot that warmed carries none of it.
  expect(
    nonEmpty(warning.mock.calls.map(([fields]) => fields)).filter(
      (fields) =>
        typeof fields === "object" &&
        fields !== null &&
        "slot" in fields &&
        fields.slot === "rerank" &&
        "err" in fields &&
        String(fields.err).includes(REFUSAL),
    ),
  ).toEqual([]);
});

test("the drain a start returns stops the walk before its next slot, and a start with no targets returns a drain that does nothing", async () => {
  const held = Promise.withResolvers<void>();
  const { cache, asked } = scriptedCache((modelId) => (modelId === ENCODER ? held.promise : Promise.resolve()));
  await using root = await createServerHarness({ logLevel: "error", localLightCache: cache });
  const stop = root.app.runtime.localLight.prefetch.start([
    { slot: "embed", modelId: ENCODER },
    { slot: "rerank", modelId: LATE },
  ]);
  await expect.poll(() => asked).toEqual([{ slot: "embed", modelId: ENCODER }]);
  stop();
  held.resolve();
  // The walk waits on the same load this call does, registered first, so it has taken its next step by the time this returns.
  await root.app.runtime.localLight.readiness.ready({ slot: "embed", modelId: ENCODER }, LOCAL_LIGHT_LOAD_PRIORITY.background);
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  expect(() => root.app.runtime.localLight.prefetch.start([])()).not.toThrow();
  expect(asked).toEqual([{ slot: "embed", modelId: ENCODER }]);
});
