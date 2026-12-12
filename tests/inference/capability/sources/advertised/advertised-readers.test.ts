// @subject packages/inference/src/capability/sources/advertised/openrouter.ts
// @subject packages/inference/src/capability/sources/advertised/openai-compat.ts
// @subject packages/inference/src/capability/sources/advertised/google.ts
// The advertised readers' less travelled branches, each from a list entry as its reader receives it: an effort
// allowlist that is absent or names nothing we know, a zero output cap, a vector row's window, a provider list where
// not every upstream returns logprobs, an embedder whose input cap is only the server's floor, a thinker that can only be
// off, a reranker's pair cap, and Google's output cap and thinking switch.
import type { ModelCatalogEntry } from "@orb/contracts/inference";
import { capabilityOverrideSchema, endpointFeaturesSchema, LOGPROB_DEPTH_MAX } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { advertisedFromGoogle } from "#inference/capability/sources/advertised/google.ts";
import { advertisedFromOpenAiCompat } from "#inference/capability/sources/advertised/openai-compat.ts";
import { advertisedFromOpenRouter } from "#inference/capability/sources/advertised/openrouter.ts";

const LISTED: ModelCatalogEntry = { id: "vendor/model", name: "Model", contextLength: 131_072, inputModalities: ["text"], supportedParameters: [] };
const FEATURES = endpointFeaturesSchema.parse({});
type OpenAiCompatEntry = Parameters<typeof advertisedFromOpenAiCompat>[0];
const SERVED: OpenAiCompatEntry = { contextLength: null };

function generationPatch(entry: ModelCatalogEntry): Extract<ReturnType<typeof advertisedFromOpenRouter>, { readonly kind: "generation" }>["patch"] {
  const statement = advertisedFromOpenRouter(entry);
  if (statement.kind !== "generation") {
    throw new Error(`expected a generation statement, got ${statement.kind}`);
  }
  return statement.patch;
}

test("an OpenRouter effort allowlist that is absent or names no level we know states no levels, and a known one keeps our order", () => {
  const levelsOf = (supportedEfforts: readonly string[] | null): unknown =>
    generationPatch({ ...LISTED, reasoning: { mandatory: false, supportedEfforts: supportedEfforts === null ? null : [...supportedEfforts] } }).reasoning
      ?.effortLevels;
  expect(levelsOf(null)).toBeUndefined();
  expect(levelsOf(["turbo"])).toBeUndefined();
  expect(levelsOf(["high", "low"])).toEqual(["low", "high"]);
});

test("an OpenRouter embedding or rerank row states its window as the input cap, with its input modalities", () => {
  for (const kind of ["embedding", "rerank"] as const) {
    expect(advertisedFromOpenRouter({ ...LISTED, kind, inputModalities: ["text", "image"] })).toEqual({
      kind,
      patch: { maxInputTokens: 131_072, input: ["text", "image"] },
      guesses: [],
    });
  }
});

test("a provider list where one upstream returns no logprobs states none, and one where every upstream does states the depth", () => {
  const withUpstreams = (logprobsOnEvery: boolean): ModelCatalogEntry => ({
    ...LISTED,
    supportedParameters: ["logprobs"],
    upstreams: {
      url: "https://router.test/api/v1/models/vendor/model/endpoints",
      endpoints: [{ supportedParameters: ["logprobs"] }, { supportedParameters: logprobsOnEvery ? ["logprobs"] : [] }],
    },
  });
  const decided = (entry: ModelCatalogEntry): unknown => {
    const statement = advertisedFromOpenRouter(entry);
    return statement.kind === "generation" ? statement.cited?.patch.logprobs : statement.kind;
  };
  expect(decided(withUpstreams(false))).toBeNull();
  expect(decided(withUpstreams(true))).toEqual({ maxDepth: LOGPROB_DEPTH_MAX });
});

test("an embedder whose server states only a floor window takes it as an assumed input cap, and a stated cap is a reading", () => {
  expect(advertisedFromOpenAiCompat({ ...SERVED, contextFloor: 2048, embeddingDims: 768 }, "embedding", FEATURES)).toEqual({
    kind: "embedding",
    patch: { dims: 768, maxInputTokens: 2048 },
    guesses: [{ keys: ["maxInputTokens"] }],
  });
  expect(advertisedFromOpenAiCompat({ ...SERVED, contextFloor: 2048, embedInputTokens: 512 }, "embedding", FEATURES)).toEqual({
    kind: "embedding",
    patch: { maxInputTokens: 512 },
    guesses: [],
  });
});

test("a server's thinking descriptor that offers only off states no thinking, and a reranker states its pair cap", () => {
  const off = advertisedFromOpenAiCompat({ ...SERVED, thinks: true, thinking: { values: [false] } }, "generation", FEATURES);
  expect(off.kind === "generation" ? off.patch.reasoning : off.kind).toBeUndefined();
  // The control: a descriptor that takes `true` as well states a switchable thinker.
  const both = advertisedFromOpenAiCompat({ ...SERVED, thinks: true, thinking: { values: [false, true] } }, "generation", FEATURES);
  expect(both.kind === "generation" ? both.patch.reasoning : both.kind).toMatchObject({ mode: "effort", enabled: true });
  expect(advertisedFromOpenAiCompat({ ...SERVED, rerankInputTokens: 1024 }, "rerank", FEATURES)).toEqual({
    kind: "rerank",
    patch: { maxInputTokens: 1024 },
    guesses: [],
  });
});

test("Google's list states the output cap it names, and a model whose list says it does not think states no thinking", () => {
  const native = { contextLength: 1_048_576, maxCompletionTokens: 65_536 };
  expect(advertisedFromGoogle(native, []).output).toEqual({ maxTokens: { min: 1, max: 65_536 } });
  expect(advertisedFromGoogle({ ...native, google: { thinking: false } }, []).reasoning).toEqual({
    mode: "none",
    enabled: false,
    mandatory: false,
    replay: "none",
  });
  // A list that says a model thinks names no mode, so it states thinking only where a curated row names one.
  expect(advertisedFromGoogle({ ...native, google: { thinking: true } }, []).reasoning).toBeUndefined();
  const budget = capabilityOverrideSchema.parse({ generation: { reasoning: { mode: "budget", enabled: true } } });
  expect(advertisedFromGoogle({ ...native, google: { thinking: true } }, [budget]).reasoning).toEqual({ enabled: true });
});
