// The ADVERTISED tier from an OpenRouter catalog row: the catalog is the truth about modalities, window,
// output cap WHEN IT STATES ONE, moderation, the reasoning object (R0 — its `supportedEfforts` allowlist
// supersedes any family effort list) and WHICH sampling knobs exist (`supported_parameters` gives NAMES, not
// ranges — the ranges are the constants below, §8.7). Turn cells are NOT advertised: they come from the curated rows. NEITHER is
// `verbosity`: OR maps it to `output_config.effort` on a Claude id, the field `reasoning.effort` lands on too, so on
// those ids it is a second spelling of the effort knob, not a verbosity control; and it is absent on `openai/gpt-5.4`,
// where OR forwards `text.verbosity` upstream. The list cannot tell the two apart, so the knob stays a curated/measured
// statement only. The sampling NAMES are advertised-tier evidence, never the last word: a dated measured row
// outranks them where OR strips upstream what it lists (opus-5 / opus-4.8, `../measured/openrouter.ts`).
//
// The model-level row states the UNION of its upstreams, and a turn may land on any of them. Where the per-upstream list
// was read, a fact the router does not route on is stated only as far as every upstream states it: the sampling knobs,
// the parallel switch, the forced and `none` tool-choice forms, and implicit caching. Three facts keep the union, because
// the router sends a request that uses them only to an upstream that takes them: `tools` and a structured
// `response_format` (provider-selection docs, "Default parameter preferences"), and the output cap (a set `max_tokens`
// "will only route to providers that support a response of that length"). A forced form is stated only as refused,
// so the list narrows a curated statement and never widens one. No upstream pin is read (decision 2 of the model-facts
// plan), so a route that pins one still folds every upstream.

import type {
  AttemptCite,
  EffortLevel,
  ModelCatalogEntry,
  ReasoningCapability,
  RerankCapability,
  SamplingCapability,
  ToolChoiceForm,
} from "@orb/contracts/inference";
import { EFFORT_LEVELS, generationInputOf, LOGPROB_DEPTH_MAX, parseModalities, TOOLS_PARAMETER } from "@orb/contracts/inference";
import type { AdvertisedStatement, GenerationPatch, Stated } from "#src/contract/capability.ts";

const TEMP_RANGE = { min: 0, max: 2 };
const TOP_P_RANGE = { min: 0, max: 1 };
const TOP_K_RANGE = { min: 0, max: 200 };
const PENALTY_RANGE = { min: -2, max: 2 };
const REPETITION_RANGE = { min: 0, max: 2 };
const MIN_P_RANGE = { min: 0, max: 1 };
const TOP_A_RANGE = { min: 0, max: 1 };
const MIN_OUTPUT = 1;
/** The `supported_parameters` member that says a model takes the parallel tool-call switch. */
const PARALLEL_TOOL_CALLS_PARAMETER = "parallel_tool_calls";
/** The `supported_parameters` member without which an upstream ignores every `tool_choice` form. */
const TOOL_CHOICE_PARAMETER = "tool_choice";
const STRUCTURED_OUTPUTS_PARAMETER = "structured_outputs";
/** The `supported_parameters` member that says a model returns token logprobs, to the vendor's 20 alternatives. The
 *  router does not route on it (a turn that asks can land on an upstream that sends none), so with the provider list
 *  read it holds only where every upstream lists it. */
const LOGPROBS_PARAMETER = "logprobs";

type UpstreamList = NonNullable<ModelCatalogEntry["upstreams"]>;
type Upstream = UpstreamList["endpoints"][number];

/** The cite on the facts the provider list decided, worded for the explain pane, at the URL the list was read from. */
function upstreamsCite(model: string, read: UpstreamList, named: boolean): AttemptCite {
  const list = `OpenRouter's list of providers for ${model} (${read.url})`;
  return {
    cite: named ? `${list}: a setting counts only where every provider takes it` : `${list} names no provider, so the model's own settings stand`,
  };
}

/** The upstreams the per-model list named, or `undefined` when it was not read or named none. */
function listedUpstreams(entry: ModelCatalogEntry): readonly [Upstream, ...Upstream[]] | undefined {
  const [first, ...rest] = entry.upstreams?.endpoints ?? [];
  return first === undefined ? undefined : [first, ...rest];
}

/** The parameters every upstream takes. */
function everyUpstreamTakes(upstreams: readonly [Upstream, ...Upstream[]]): ReadonlySet<string> {
  const [first, ...rest] = upstreams;
  return new Set(first.supportedParameters.filter((parameter) => rest.every((upstream) => upstream.supportedParameters.includes(parameter))));
}

/** The tool facts of the upstreams a tool request can reach: the parallel switch where every one takes it, and each
 *  forced or `none` form some one refuses, stated `false`. An upstream that takes no `tool_choice` refuses every form;
 *  one that states no forms states nothing. With no upstream listing tools, no upstream vouches for the parallel switch. */
function toolFactsOf(upstreams: readonly Upstream[]): NonNullable<GenerationPatch["tools"]> {
  const reachable = upstreams.filter((upstream) => upstream.supportedParameters.includes(TOOLS_PARAMETER));
  if (reachable.length === 0) {
    return { parallel: false };
  }
  const refuses = (form: ToolChoiceForm): boolean =>
    reachable.some((upstream) => !upstream.supportedParameters.includes(TOOL_CHOICE_PARAMETER) || upstream.toolChoice?.[form] === false);
  return {
    parallel: reachable.every((upstream) => upstream.supportedParameters.includes(PARALLEL_TOOL_CALLS_PARAMETER)),
    ...(refuses("required") ? { requiredChoice: false } : {}),
    ...(refuses("named") ? { namedChoice: false } : {}),
    ...(refuses("none") ? { noneChoice: false } : {}),
  };
}

/** Implicit caching where every upstream states it alike, else unstated. */
function implicitCachingOf(upstreams: readonly Upstream[]): boolean | undefined {
  if (upstreams.some((upstream) => upstream.implicitCaching === false)) {
    return false;
  }
  return upstreams.every((upstream) => upstream.implicitCaching === true) ? true : undefined;
}

/** Whether a catalog's effort word is one of the model effort levels (`EFFORT_LEVELS`). A server's thinking descriptor also
 *  states `true`/`false`, which are switches, never levels. */
export function isModelEffortLevel(value: boolean | string): value is EffortLevel {
  return typeof value === "string" && EFFORT_LEVELS.includes(value);
}

/** OR's allowlist in OUR order. `null`/absent (no allowlist ⇒ all gateway efforts) or an all-unknown list
 *  falls back to the full `EFFORT_LEVELS`. */
function toEffortLevels(supported: readonly string[] | null | undefined): EffortLevel[] {
  if (supported === null || supported === undefined) {
    return [...EFFORT_LEVELS];
  }
  const levels = EFFORT_LEVELS.filter((level) => supported.includes(level));
  return levels.length > 0 ? levels : [...EFFORT_LEVELS];
}

function reasoningFromOr(reasoning: NonNullable<ModelCatalogEntry["reasoning"]>): ReasoningCapability {
  const defaultEffort =
    reasoning.defaultEffort !== null && reasoning.defaultEffort !== undefined && isModelEffortLevel(reasoning.defaultEffort)
      ? reasoning.defaultEffort
      : undefined;
  return {
    mode: "effort",
    // CAN reason — an OR reasoning model can always reason; `defaultEnabled` is carried as truth and gates the
    // default-on fill in the funnel (keeping `enabled` = defaultEnabled would block an EXPLICIT effort).
    enabled: true,
    effortLevels: toEffortLevels(reasoning.supportedEfforts),
    ...(reasoning.mandatory ? { mandatory: true } : {}),
    ...(reasoning.defaultEnabled !== undefined ? { defaultEnabled: reasoning.defaultEnabled } : {}),
    ...(defaultEffort !== undefined ? { defaultEffort } : {}),
    ...(reasoning.supportsMaxTokens === true ? { supportsMaxTokens: true } : {}),
  };
}

/** A cold/empty `supported` set yields the permissive baseline (temperature + top_p). The names are OpenRouter's
 *  `supported_parameters`, which LiteRouter's list states in the same vocabulary. */
export function samplingFromOr(supported: ReadonlySet<string>): SamplingCapability {
  return supported.size === 0 ? { temperature: TEMP_RANGE, topP: TOP_P_RANGE } : listedKnobs(supported);
}

/** The knobs a parameter list names, and no others: an empty list names none. */
function listedKnobs(supported: ReadonlySet<string>): SamplingCapability {
  return {
    ...(supported.has("temperature") ? { temperature: TEMP_RANGE } : {}),
    ...(supported.has("top_p") ? { topP: TOP_P_RANGE } : {}),
    ...(supported.has("top_k") ? { topK: TOP_K_RANGE } : {}),
    ...(supported.has("frequency_penalty") ? { frequencyPenalty: PENALTY_RANGE } : {}),
    ...(supported.has("presence_penalty") ? { presencePenalty: PENALTY_RANGE } : {}),
    ...(supported.has("repetition_penalty") ? { repetitionPenalty: REPETITION_RANGE } : {}),
    ...(supported.has("min_p") ? { minP: MIN_P_RANGE } : {}),
    ...(supported.has("top_a") ? { topA: TOP_A_RANGE } : {}),
    ...(supported.has("seed") ? { seed: true } : {}),
    ...(supported.has("logit_bias") ? { logitBias: true } : {}),
    ...(supported.has("stop") ? { stop: true } : {}),
  };
}

/** The REAL per-model output cap when OR advertises it; `undefined` when it states none (D68: absence-degrades,
 *  never a guessed cap). The fold then leaves the kind floor's cap marked assumed. Floored at MIN_OUTPUT so a bogus
 *  0 cannot zero the range. */
function outputCapOf(entry: ModelCatalogEntry): number | undefined {
  const advertisedMax = entry.maxCompletionTokens;
  return advertisedMax === undefined || advertisedMax === null ? undefined : Math.max(MIN_OUTPUT, advertisedMax);
}

/** The advertised partial for a NON-CHAT row: the catalog states the window (the per-pair context) and the
 *  input modalities; `dims`/`mrl` are never advertised (curated `embedders.ts`, or the row's `declared`). */
function advertisedVectorFromOpenRouter(entry: ModelCatalogEntry): Partial<Pick<RerankCapability, "maxInputTokens" | "input">> {
  const input = parseModalities(entry.inputModalities);
  return {
    ...(entry.contextLength !== null ? { maxInputTokens: entry.contextLength } : {}),
    ...(input.modalities.length > 0 ? { input: [...input.modalities] } : {}),
  };
}

/** The advertised PARTIAL, shaped by the row's KIND: only what the catalog states. An unstated window leaves the kind
 *  floor's guess standing (a cold snapshot is the norm on a fresh install). */
export function advertisedFromOpenRouter(entry: ModelCatalogEntry): AdvertisedStatement {
  if (entry.kind === "embedding") {
    return { kind: "embedding", patch: advertisedVectorFromOpenRouter(entry), guesses: [] };
  }
  if (entry.kind === "rerank") {
    return { kind: "rerank", patch: advertisedVectorFromOpenRouter(entry), guesses: [] };
  }
  return { kind: "generation", ...advertisedGenerationFromOpenRouter(entry) };
}

function advertisedGenerationFromOpenRouter(entry: ModelCatalogEntry): Stated<GenerationPatch> {
  const upstreams = listedUpstreams(entry);
  const input = parseModalities(entry.inputModalities);
  const output = parseModalities(entry.outputModalities);
  // A word the parser does not know is dropped; the members it kept are the catalog's own statement. Only the `text`
  // fallback a row with no carriable input lands on is this tier's guess, and it is stated as a guess of that member.
  const statedInput = generationInputOf(input.modalities);
  const inputModalities = statedInput.length > 0 ? statedInput : ["text" as const];
  const outputModalities = output.modalities.length > 0 ? [...output.modalities] : ["text" as const];
  const cap = outputCapOf(entry);
  const routed = new Set(entry.supportedParameters);
  const patch = generationPatchOf(entry, { routed, sampling: samplingFromOr(routed), inputModalities, outputModalities, cap });
  const guesses = statedInput.length === 0 ? [{ keys: ["input"], member: "text" } as const] : [];
  if (entry.upstreams === undefined) {
    return { patch, guesses };
  }
  // The provider list was read, so the facts it decides are stated apart, with its cite, and only those.
  const { sampling: _modelSampling, tools: _modelTools, logprobs: _modelLogprobs, ...rest } = patch;
  const decided =
    upstreams === undefined
      ? { sampling: patch.sampling, ...(patch.logprobs === undefined ? {} : { logprobs: patch.logprobs }) }
      : upstreamFacts(patch, upstreams);
  return {
    patch: { ...rest, ...(patch.tools === undefined || "tools" in decided ? {} : { tools: patch.tools }) },
    guesses,
    cited: { patch: decided, cite: upstreamsCite(entry.id, entry.upstreams, upstreams !== undefined) },
  };
}

/** The facts the provider list decides: the knobs every provider takes (none, never the cold-row baseline, where they
 *  share none), the tool facts of the providers a tool request reaches, on a model that takes tools, and implicit
 *  caching. */
function upstreamFacts(patch: GenerationPatch, upstreams: readonly [Upstream, ...Upstream[]]): GenerationPatch {
  const implicit = implicitCachingOf(upstreams);
  const shared = everyUpstreamTakes(upstreams);
  return {
    sampling: listedKnobs(shared),
    ...(patch.tools === undefined || patch.tools === null ? {} : { tools: toolFactsOf(upstreams) }),
    ...(patch.logprobs === undefined ? {} : { logprobs: shared.has(LOGPROBS_PARAMETER) ? patch.logprobs : null }),
    ...(implicit === undefined ? {} : { turns: { providerImplicitPromptCache: implicit } }),
  };
}

/** The tools cell the model row states. Most tool models list no `parallel_tool_calls`, and the cell cannot say
 *  "unknown", so parallel calls are claimed only where the list names the switch; where the upstream list was read, its
 *  tool facts replace this cell. A row that names parameters but not `tools` states none: the router answers a tool
 *  request for it with a 404, so no family row may claim them. An empty list (a cold row) states nothing. */
function listedTools(routed: ReadonlySet<string>): Pick<GenerationPatch, "tools"> {
  if (routed.has(TOOLS_PARAMETER)) {
    return { tools: { parallel: routed.has(PARALLEL_TOOL_CALLS_PARAMETER) } };
  }
  return routed.size === 0 ? {} : { tools: null };
}

function generationPatchOf(
  entry: ModelCatalogEntry,
  {
    routed,
    sampling,
    inputModalities,
    outputModalities,
    cap,
  }: {
    /** The model row's parameters, what some upstream takes: the router sends a request that uses tools or a structured
     *  format only where it is taken. */
    readonly routed: ReadonlySet<string>;
    readonly sampling: SamplingCapability;
    readonly inputModalities: NonNullable<GenerationPatch["input"]>;
    readonly outputModalities: NonNullable<NonNullable<GenerationPatch["output"]>["modalities"]>;
    readonly cap: number | undefined;
  },
): GenerationPatch {
  return {
    sampling,
    ...(entry.reasoning !== null && entry.reasoning !== undefined ? { reasoning: reasoningFromOr(entry.reasoning) } : {}),
    input: inputModalities,
    ...listedTools(routed),
    output: {
      ...(cap === undefined ? {} : { maxTokens: { min: MIN_OUTPUT, max: cap } }),
      ...(routed.has(STRUCTURED_OUTPUTS_PARAMETER) ? { structured: ["schema"] } : {}),
      modalities: outputModalities,
    },
    ...(entry.contextLength !== null ? { context: { window: entry.contextLength } } : {}),
    ...(routed.has(LOGPROBS_PARAMETER) ? { logprobs: { maxDepth: LOGPROB_DEPTH_MAX } } : {}),
    // `image.edit` ⇐ image IN and image OUT (the model both accepts a reference image and produces one — R1).
    ...(inputModalities.includes("image") && outputModalities.includes("image") ? { image: { edit: true } } : {}),
  };
}
