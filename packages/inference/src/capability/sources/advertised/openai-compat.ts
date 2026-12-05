// The ADVERTISED tier from an OpenAI-compatible `/v1/models` row: ids and, when the server reports one, a chat
// model's context window (vLLM `max_model_len`, LM Studio `max_context_length`, llama.cpp `meta.n_ctx`, Ollama's
// pinned `num_ctx`, else its default floor as assumed), a hosted list's output cap, an embedder's width and input limit, a reranker's pair bound, and — where the row's native model-info API states them (D292) — the
// modalities a turn may carry, whether the model takes `tools[]` and whether it thinks, schema-constrained output, and whether a
// delivered assistant row is continued (the server's rendered prompt leaves it open), and the sampler values the
// server runs when a request leaves a knob unset. Everything else is curated or declared (§5.7, §6.3).

import type { EffortLevel, EmbeddingCapability, EndpointFeatures, ModelKind, StructuredShape } from "@orb/contracts/inference";
import { DEFAULT_SAMPLER_KEYS, EFFORT_LEVELS, SAMPLING_RANGE_KNOBS } from "@orb/contracts/inference";
import type { EndpointModel } from "#contract";
import type { AdvertisedPatch, GenerationPatch, Stated } from "#src/contract/capability.ts";
import { samplingFromOr } from "./openrouter.ts";

/** A stated window, else the server's floor for an unstated one. */
function advertisedContext(entry: Pick<EndpointModel, "contextLength" | "contextFloor">): Pick<GenerationPatch, "context"> {
  const window = entry.contextLength ?? entry.contextFloor;
  return window === undefined ? {} : { context: { window } };
}

/** A server's floor for a window it does not state stays assumed, so the editor marks it and the user is told to
 *  correct it. */
function windowIsFloor(entry: Pick<EndpointModel, "contextLength" | "contextFloor">): boolean {
  return entry.contextLength === null && entry.contextFloor !== undefined;
}

/** A stated output cap is reported; an unstated one is left to the floor, which the fold marks assumed. A stated
 *  output kind (an image model's) replaces the floor's text. */
function advertisedOutput(entry: Pick<EndpointModel, "maxCompletionTokens" | "structured" | "output">): Pick<GenerationPatch, "output"> {
  const cap = entry.maxCompletionTokens;
  const stated = {
    ...(entry.structured === true ? { structured: ["schema"] as StructuredShape[] } : {}),
    ...(entry.output === undefined ? {} : { modalities: [...entry.output] }),
  };
  if (cap === null || cap === undefined || cap < 1) {
    return Object.keys(stated).length === 0 ? {} : { output: stated };
  }
  return { output: { maxTokens: { min: 1, max: cap }, ...stated } };
}

/** The server's defaults keyed by sampler knob: each knob's value under the key this row spells it with
 *  (`features.samplerKeys` over `DEFAULT_SAMPLER_KEYS`), where the server states a number for it. */
function samplingDefaultsOf(serverDefaults: EndpointModel["serverDefaults"], features: EndpointFeatures): GenerationPatch["samplingDefaults"] {
  if (serverDefaults === undefined) {
    return;
  }
  const keys = { ...DEFAULT_SAMPLER_KEYS, ...features.samplerKeys };
  const defaults = SAMPLING_RANGE_KNOBS.flatMap((knob) => {
    const value = serverDefaults[keys[knob]];
    return typeof value === "number" ? [[knob, value] as const] : [];
  });
  return defaults.length === 0 ? undefined : Object.fromEntries(defaults);
}

/** An embedder's input limit is its embedding route's own, never the generation window; a server's floor for a
 *  window it does not state bounds that route too, and stays assumed. */
function advertisedEmbedding(
  entry: Pick<EndpointModel, "contextFloor" | "embeddingDims" | "embedInputTokens" | "embedMaxInputs" | "embedTruncatable">,
): Stated<Partial<EmbeddingCapability>> {
  const dims = {
    ...(entry.embeddingDims === undefined ? {} : { dims: entry.embeddingDims }),
    ...(entry.embedMaxInputs === undefined ? {} : { maxBatchInputs: entry.embedMaxInputs }),
    ...(entry.embedTruncatable === undefined ? {} : { mrl: entry.embedTruncatable }),
  };
  if (entry.embedInputTokens !== undefined) {
    return { patch: { ...dims, maxInputTokens: entry.embedInputTokens }, guesses: [] };
  }
  return entry.contextFloor === undefined
    ? { patch: dims, guesses: [] }
    : { patch: { ...dims, maxInputTokens: entry.contextFloor }, guesses: [{ keys: ["maxInputTokens"] }] };
}

function isEffortLevel(value: boolean | string): value is EffortLevel {
  return (EFFORT_LEVELS as readonly (boolean | string)[]).includes(value);
}

/** A stated thinker reasons by a switch, not a budget: `reasoning_effort` (Ollama's `think`) turns it on or off. Its
 *  descriptor, where the server states one, names the levels `think` takes (none: on or off only), whether `false`
 *  is among them, and what an omitted `think` runs. A name outside our levels is not one a preset can choose. */
function advertisedReasoning(entry: Pick<EndpointModel, "thinks" | "thinking">): Pick<GenerationPatch, "reasoning"> {
  const descriptor = entry.thinking;
  if (descriptor === undefined) {
    return entry.thinks === true ? { reasoning: { mode: "effort", enabled: true } } : {};
  }
  if (descriptor.values.every((value) => value === false)) {
    return {};
  }
  return {
    reasoning: {
      mode: "effort",
      enabled: true,
      effortLevels: EFFORT_LEVELS.filter((level) => descriptor.values.includes(level)),
      ...(descriptor.values.includes(false) ? {} : { mandatory: true }),
      defaultEnabled: descriptor.default !== false,
      ...(isEffortLevel(descriptor.default) ? { defaultEffort: descriptor.default } : {}),
    },
  };
}

export function advertisedFromOpenAiCompat(
  entry: Pick<
    EndpointModel,
    | "contextLength"
    | "contextFloor"
    | "maxCompletionTokens"
    | "embeddingDims"
    | "embedInputTokens"
    | "embedMaxInputs"
    | "embedTruncatable"
    | "rerankInputTokens"
    | "input"
    | "output"
    | "tools"
    | "structured"
    | "prefill"
    | "serverDefaults"
    | "supportedParameters"
    | "thinks"
    | "thinking"
  >,
  kind: ModelKind,
  features: EndpointFeatures,
): Stated<AdvertisedPatch> {
  if (kind === "embedding") {
    return advertisedEmbedding(entry);
  }
  if (kind === "rerank") {
    return { patch: entry.rerankInputTokens === undefined ? {} : { maxInputTokens: entry.rerankInputTokens }, guesses: [] };
  }
  return { patch: advertisedGeneration(entry, features), guesses: windowIsFloor(entry) ? [{ keys: ["context", "window"] }] : [] };
}

function advertisedGeneration(entry: Parameters<typeof advertisedFromOpenAiCompat>[0], features: EndpointFeatures): GenerationPatch {
  const samplingDefaults = samplingDefaultsOf(entry.serverDefaults, features);
  return {
    ...advertisedContext(entry),
    ...(entry.input === undefined ? {} : { input: [...entry.input] }),
    ...(entry.tools === undefined ? {} : { tools: { parallel: entry.tools.parallel } }),
    ...advertisedOutput(entry),
    ...advertisedReasoning(entry),
    // The server rendered a trailing assistant row and left it open: a delivered prefill is continued.
    ...(entry.prefill === undefined ? {} : { turns: { assistantPrefill: entry.prefill === "deliver" } }),
    ...(samplingDefaults === undefined ? {} : { samplingDefaults }),
    // A stated parameter list is the set of samplers the model honours; it replaces the tiers beneath.
    ...(entry.supportedParameters === undefined ? {} : { sampling: samplingFromOr(new Set(entry.supportedParameters)) }),
  };
}

const TOKENS_PER_MILLION = 1_000_000;

/** A hosted list's per-token price as the turn's cost estimate reads it, where the list states both halves. Beneath
 *  the row's and the user's `pricing`, which a connection declares on purpose. */
export function advertisedPricing(entry: Pick<EndpointModel, "listedPrice"> | undefined): EndpointFeatures["pricing"] {
  const listed = entry?.listedPrice;
  if (listed?.prompt === undefined || listed.completion === undefined) {
    return;
  }
  return {
    inputPerMTok: listed.prompt * TOKENS_PER_MILLION,
    outputPerMTok: listed.completion * TOKENS_PER_MILLION,
    ...(listed.cacheRead === undefined ? {} : { cacheReadPerMTok: listed.cacheRead * TOKENS_PER_MILLION }),
    ...(listed.cacheWrite === undefined ? {} : { cacheWritePerMTok: listed.cacheWrite * TOKENS_PER_MILLION }),
  };
}

/** Whether the advertised tier states what a turn may carry — the D292 bit the endpoint posture reads. */
export function advertisedStatesInput(entry: Pick<EndpointModel, "input"> | undefined): boolean {
  return entry?.input !== undefined;
}
