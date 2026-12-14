// @subject packages/inference/src/capability/sources/curated/local-servers.ts
// @subject packages/inference/src/capability/sources/curated/local-light.ts
// @subject packages/inference/src/capability/sources/measured/local-servers.ts
// The sampler set each local server's chat body takes, as its source code reads it: the knobs, their spans, the stage
// order a server runs them in and what Mirostat turns off, the Ollama route with its native chat off, vLLM's Responses
// route, and the extended set a vLLM `vllm_xargs` envelope carries on each route. Qwen 3.8 27B speaks beside its tool
// calls on the servers measured to co-emit, and the built-in encoder and rerankers state the windows they serve.
import type { ChatApi, GenerationCapability, SamplerKnob } from "@orb/contracts/inference";
import { BUILT_IN_EMBED_DIMS, LOCAL_LIGHT_SEED_ROWS, LOCAL_TEXT_ENCODING, SAMPLER_KNOBS, taskDef, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import type { WireConnectionInput } from "../../roles/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };
const MODEL = "plain-model";

type Features = WireConnectionInput<"chat">["declaredFeatures"];

/** The sampling each route of a `providerId` connection states, by api. */
async function samplingByRoute(
  root: ServerTestHarness,
  providerId: string,
  declaredFeatures?: Features,
): Promise<Partial<Record<ChatApi, GenerationCapability["sampling"]>>> {
  const resolved = await wireConnection(root, { task: "chat", providerId, model: MODEL, ...(declaredFeatures === undefined ? {} : { declaredFeatures }) });
  return Object.fromEntries(
    (resolved.routes ?? []).flatMap((route) => (route.capability.kind !== "generation" ? [] : [[route.api, route.capability.generation.sampling]])),
  );
}

/** The knobs a sampling block offers, in the catalog's order. */
function knobsOf(sampling: GenerationCapability["sampling"] | undefined): readonly SamplerKnob[] {
  return SAMPLER_KNOBS.filter((knob) => sampling?.[knob] !== undefined && sampling[knob] !== false);
}

test("llama.cpp's chat body takes its own chain: the knobs, their spans, the stage order and what Mirostat skips", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const chat = (await samplingByRoute(root, "llama-cpp"))["chat-completions"];
  expect(knobsOf(chat)).toContain("minKeep");
  expect(knobsOf(chat)).not.toContain("topA");
  expect({
    temperature: chat?.temperature,
    repetitionPenaltyRange: chat?.repetitionPenaltyRange,
    dryBase: chat?.dryBase,
    adaptiveDecay: chat?.adaptiveDecay,
    minKeep: chat?.minKeep,
  }).toEqual({
    temperature: { min: 0, max: 5 },
    // The request schema's hard limit; the slider spans a smaller window (`samplerSpellings`).
    repetitionPenaltyRange: { min: 0, max: 2_147_483_647 },
    dryBase: { min: 1, max: 4 },
    adaptiveDecay: { min: 0, max: 0.99 },
    minKeep: { min: 0, max: 100 },
  });
  expect(chat?.samplerOrder).toEqual(["penalties", "dry", "topNSigma", "topK", "typicalP", "topP", "minP", "xtc", "temperature", "adaptiveP"]);
  expect(chat?.mirostatSkips).toEqual([
    "topP",
    "topK",
    "minP",
    "typicalP",
    "topNSigma",
    "repetitionPenalty",
    "repetitionPenaltyRange",
    "presencePenalty",
    "frequencyPenalty",
    "xtcProbability",
    "xtcThreshold",
    "dryMultiplier",
    "dryBase",
    "dryAllowedLength",
    "dryPenaltyLastN",
    "drySequenceBreakers",
    "dynatempRange",
    "dynatempExponent",
    "adaptiveTarget",
    "adaptiveDecay",
    "minKeep",
  ]);
});

test("KoboldCpp takes top-a and smoothing but no frequency penalty, in its own order", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const chat = (await samplingByRoute(root, "koboldcpp"))["chat-completions"];
  expect([chat?.topA, chat?.smoothingFactor, chat?.smoothingCurve, chat?.frequencyPenalty]).toEqual([
    { min: 0, max: 1 },
    { min: 0, max: 10 },
    { min: 1, max: 10 },
    undefined,
  ]);
  expect(chat?.samplerOrder).toEqual(["penalties", "topK", "topA", "typicalP", "topP", "temperature"]);
  expect(chat?.mirostatSkips).toEqual([
    "topK",
    "topA",
    "topP",
    "minP",
    "typicalP",
    "topNSigma",
    "dynatempRange",
    "dynatempExponent",
    "xtcProbability",
    "xtcThreshold",
    "adaptiveTarget",
    "adaptiveDecay",
  ]);
});

test("Ollama's native chat takes its options map, and with native chat off the compatible route takes six knobs and its own defaults", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const native = (await samplingByRoute(root, "ollama"))["chat-completions"];
  expect(knobsOf(native)).toEqual([
    "temperature",
    "topP",
    "topK",
    "frequencyPenalty",
    "presencePenalty",
    "repetitionPenalty",
    "minP",
    "repetitionPenaltyRange",
    "seed",
    "stop",
  ]);
  const resolved = await wireConnection(root, { task: "chat", providerId: "ollama", model: MODEL, declaredFeatures: { nativeChat: "none" } });
  const compatible = resolved.capability.kind === "generation" ? resolved.capability.generation : undefined;
  expect(knobsOf(compatible?.sampling)).toEqual(["temperature", "topP", "frequencyPenalty", "presencePenalty", "seed", "stop"]);
  expect(compatible?.routeSamplingDefaults).toEqual({ temperature: 1, topP: 1 });
});

test("LM Studio takes OpenAI's temperature span with top-k and a logit bias", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const chat = (await samplingByRoute(root, "lm-studio"))["chat-completions"];
  expect(knobsOf(chat)).toEqual(["temperature", "topP", "topK", "frequencyPenalty", "presencePenalty", "repetitionPenalty", "seed", "logitBias", "stop"]);
  expect(chat?.temperature).toEqual({ min: 0, max: 2 });
});

// What each vLLM route's own body takes: the chat set, Responses without `bad_words`, and the four fields
// `AnthropicMessagesRequest` maps onto its chat request.
const VLLM_STOCK: readonly SamplerKnob[] = [
  "temperature",
  "topP",
  "topK",
  "frequencyPenalty",
  "presencePenalty",
  "repetitionPenalty",
  "minP",
  "seed",
  "logitBias",
  "stop",
];
const VLLM_APIS = ["chat-completions", "responses", "anthropic-messages"] as const satisfies readonly ChatApi[];
const VLLM_OWN: Readonly<Record<(typeof VLLM_APIS)[number], readonly SamplerKnob[]>> = {
  "chat-completions": [...VLLM_STOCK, "bannedStrings", "banEos"],
  responses: [...VLLM_STOCK, "banEos"],
  "anthropic-messages": ["temperature", "topP", "topK", "stop"],
};

test("each vLLM route takes its own body's samplers: banned strings on chat, all but them on Responses, four on Messages", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const routes = await samplingByRoute(root, VLLM_PROVIDER_ID);
  for (const api of VLLM_APIS) {
    expect({ api, knobs: new Set(knobsOf(routes[api])) }).toEqual({ api, knobs: new Set(VLLM_OWN[api]) });
  }
});

test("a vLLM that declares the vllm_xargs envelope offers the extended samplers on its chat, Responses and Messages routes", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const routes = await samplingByRoute(root, VLLM_PROVIDER_ID, { samplerEnvelope: "vllm-xargs" });
  const extended = ["topA", "xtcProbability", "dryMultiplier", "dynatempRange", "smoothingFactor", "adaptiveTarget"] as const;
  for (const api of ["chat-completions", "responses", "anthropic-messages"] as const satisfies readonly ChatApi[]) {
    expect(
      extended.filter((knob) => routes[api]?.[knob] !== undefined),
      api,
    ).toEqual(extended);
  }
  // The envelope adds to each route's own samplers and takes none of them away.
  for (const api of VLLM_APIS) {
    const knobs = knobsOf(routes[api]);
    expect({ api, lost: VLLM_OWN[api].filter((knob) => !knobs.includes(knob)) }).toEqual({ api, lost: [] });
  }
  // The control: the same server without the envelope offers none of them.
  const plain = await samplingByRoute(root, VLLM_PROVIDER_ID);
  expect(nonEmpty(extended).filter((knob) => plain["chat-completions"]?.[knob] !== undefined)).toEqual([]);
});

test("Qwen 3.8 27B speaks beside its tool calls on vLLM, llama.cpp and Ollama, under each server's spelling", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const silences = async (providerId: string, model: string): Promise<boolean | undefined> => {
    const { capability } = await wireConnection(root, { task: "chat", providerId, model });
    return capability.kind === "generation" ? capability.generation.tools?.silencesProse : undefined;
  };
  expect([
    await silences(VLLM_PROVIDER_ID, "Qwen/Qwen3.8-27B-W8A8"),
    await silences("llama-cpp", "Qwen3.8-27B-UD-Q4_K_M.gguf"),
    await silences("ollama", "qwen3.8:27b"),
  ]).toEqual([false, false, false]);
  // The controls: another size on the same server, and the same model on a server nobody measured, keep the floor's.
  expect([await silences(VLLM_PROVIDER_ID, "Qwen/Qwen3.8-35B-A3B"), await silences("lm-studio", "qwen3.8-27b")]).toEqual([true, true]);
});

// The forms each route of a connection carries, by api, with no server read answered.
async function toolChoiceByRoute(root: ServerTestHarness, providerId: string, model: string): Promise<Partial<Record<ChatApi, unknown>>> {
  const resolved = await wireConnection(root, { task: "chat", providerId, model });
  return Object.fromEntries(
    (resolved.routes ?? []).flatMap((route) => {
      const tools = route.capability.kind === "generation" ? route.capability.generation.tools : undefined;
      return [[route.api, { required: tools?.requiredChoice, named: tools?.namedChoice, none: tools?.noneChoice }]];
    }),
  );
}

test("Ollama's routes refuse every tool choice before the server's model read answers, so a forced choice is downgraded by name", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const refused = { required: false, named: false, none: false };
  expect(await toolChoiceByRoute(root, "ollama", "qwen3.8:27b")).toEqual({ "chat-completions": refused, responses: refused, "anthropic-messages": refused });
  // The control: the same model on vLLM, whose chat request takes `tool_choice`, keeps every form.
  const taken = { required: undefined, named: undefined, none: undefined };
  expect((await toolChoiceByRoute(root, VLLM_PROVIDER_ID, "Qwen/Qwen3.8-27B-W8A8"))["chat-completions"]).toEqual(taken);
});

test("the built-in encoder and rerankers state what they serve: the encoder's width and input, each reranker's window and weights", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const [encoderSeed, rerankerSeed] = LOCAL_LIGHT_SEED_ROWS;
  const encoder = (await wireConnection(root, { task: "embed", providerId: "local-light", model: encoderSeed.model })).capability;
  expect(encoder.kind === "embedding" ? encoder.embedding : undefined).toMatchObject({
    dims: BUILT_IN_EMBED_DIMS,
    mrl: true,
    maxInputTokens: 8192,
    input: ["text", "image"],
    dtype: "q8",
    localTextEncoding: LOCAL_TEXT_ENCODING,
  });
  const rerank = async (model: string): Promise<unknown> => {
    const { capability } = await wireConnection(root, { task: "rerank", providerId: "local-light", model });
    return capability.kind === "rerank" ? { maxInput: capability.rerank.maxInputTokens, onnx: capability.rerank.onnx } : capability.kind;
  };
  expect(await rerank(rerankerSeed.model)).toEqual({
    maxInput: 2048,
    onnx: {
      head: "sentence-transformers",
      dtype: "fp32",
      files: { x64: "model_quint8_avx2", arm64: "model_qint8_arm64" },
      revision: "b33e5ceb5110773ea9cf5e00c9bedc83a8c2afdd",
      dynamicQuantized: true,
    },
  });
  expect(await rerank("cross-encoder/ettin-reranker-17m-v1")).toEqual({
    maxInput: 2048,
    onnx: { head: "sentence-transformers", dtype: "fp32", revision: "9e4aa35321a6dd1a43ca313f500c4b4f7cfb5cc6" },
  });
  expect(await rerank("Xenova/ms-marco-MiniLM-L-6-v2")).toEqual({ maxInput: 512, onnx: undefined });
});

test("every model the seed names, current or earlier, has its own curated row in the built-in catalog", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const { provider } = await wireConnection(root, { task: "embed", providerId: "local-light", model: LOCAL_LIGHT_SEED_ROWS[0].model });
  const listed = new Map((root.app.runtime.catalogs.builtin(provider.id, root.ownerId) ?? []).map((entry) => [entry.id, entry.kind]));

  for (const { task, model, earlierModels } of LOCAL_LIGHT_SEED_ROWS) {
    for (const id of [model, ...earlierModels]) {
      expect(listed.get(id), `${task} seed model ${id}`).toBe(taskDef(task).kind);
    }
  }
});
