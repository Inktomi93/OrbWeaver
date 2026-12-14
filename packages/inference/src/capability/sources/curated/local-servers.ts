// Curated capability rows — the sampler set each local server takes, whatever model it runs, composed LAST so
// it replaces a family row's set (`sampling` replaces). A Custom endpoint's default set composes FIRST instead:
// it may proxy a hosted family, whose own stated set must win, and it is the OpenAI chat standard, since an unknown
// server is never given one server's extras. Body spellings live on the provider rows.

import type { Range, SamplerSpellings } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { MIROSTAT_MODE, MIROSTAT_TAU, OPENAI_TEMPERATURE, PENALTY, PROBABILITY, TOP_K } from "../ranges.ts";
import type { ShippedRowInput } from "../rows.ts";

const ANY_MODEL = ".*";
// Each set below is a chat-completions body's; a server's `/responses` body is a row of its own where one is read.
const CHAT_BODY = "chat-completions";
const DATED = "2026-10-03";
const SPELLINGS_DATED = "2026-12-07";

// Shared spans. A server that clamps nothing still needs a slider span; these are the spans the clamp holds.
// A repetition penalty multiplies or divides logits: llama.cpp divides by it (src/llama-sampler.cpp), so 0 is a
// division by zero, and vLLM refuses it (`> 0`). Every server's span starts just above.
const REPETITION: Range = { min: 0.01, max: 2 };
const LOCAL_TEMPERATURE: Range = { min: 0, max: 5 };
const TOKEN_WINDOW: Range = { min: 0, max: 8192 };
const TOP_N_SIGMA: Range = { min: 0, max: 5 };
const DRY_MULTIPLIER: Range = { min: 0, max: 5 };
const DRY_BASE: Range = { min: 1, max: 4 };
const DRY_ALLOWED_LENGTH: Range = { min: 0, max: 20 };
const DYNATEMP_RANGE: Range = { min: 0, max: 5 };
const DYNATEMP_EXPONENT: Range = { min: 0, max: 10 };
const SMOOTHING_FACTOR: Range = { min: 0, max: 10 };
const SMOOTHING_CURVE: Range = { min: 1, max: 10 };
// Adaptive-P's EMA decay: llama.cpp hard-limits 0..0.99, KoboldCpp clamps to 0.01..0.99.
const LLAMA_ADAPTIVE_DECAY: Range = { min: 0, max: 0.99 };
const KOBOLD_ADAPTIVE_DECAY: Range = { min: 0.01, max: 0.99 };
const MIN_KEEP: Range = { min: 0, max: 100 };
// vLLM refuses `top_p` 0 (`(0, 1]`), so its span starts just above.
const VLLM_TOP_P: Range = { min: 0.01, max: 1 };
// llama.cpp's request schema refuses a token count past a 32-bit int; the span a slider shows is the window above.
const LLAMA_TOKEN_COUNT: Range = { min: 0, max: 2_147_483_647 };

// llama.cpp's off for each sampler it takes, since a launch flag can turn any of them on by default; its n-sigma is off
// at -1. Its token windows' hard limits are 0 to the int maximum, so `-1` is refused and "the whole context" has no
// spelling; the slider spans the useful window.
const LLAMA_SPELLINGS = {
  topK: { off: 0 },
  topP: { off: 1 },
  minP: { off: 0 },
  typicalP: { off: 1 },
  xtcProbability: { off: 0 },
  dynatempRange: { off: 0 },
  repetitionPenalty: { off: 1 },
  frequencyPenalty: { off: 0 },
  presencePenalty: { off: 0 },
  dryMultiplier: { off: 0 },
  mirostatMode: { off: 0 },
  topNSigma: { off: -1 },
  minKeep: { off: 0 },
  repetitionPenaltyRange: { off: 0, suggested: TOKEN_WINDOW },
  dryPenaltyLastN: { off: 0, suggested: TOKEN_WINDOW },
  dryAllowedLength: { suggested: DRY_ALLOWED_LENGTH },
} as const satisfies SamplerSpellings;

// vLLM's off for each sampler in its stock set. Its request defaults come from the model's `generation_config`, so an
// off is always sent.
const VLLM_SPELLINGS = {
  topK: { off: 0 },
  topP: { off: 1 },
  minP: { off: 0 },
  repetitionPenalty: { off: 1 },
  frequencyPenalty: { off: 0 },
  presencePenalty: { off: 0 },
} as const satisfies SamplerSpellings;
const VLLM_SPELLINGS_CITE =
  "vllm 4ba787e vllm/sampling_params.py:296-324 (presence/frequency 0, repetition_penalty 1, top_p 1, top_k 0 and min_p 0 each disable)";

// KoboldCpp reads each sampler off the body with a fixed default (koboldcpp.py generate()). Each `defaultOff` knob runs
// off unless sent on a stock launch, so a preset's off is left out; top-k, top-p and the repetition window default on
// and are sent off. `defaultOff` is only that stock launch's statement: a server launched with `--gendefaults` runs
// other defaults, and a connection that states a default for the knob is sent the off, which each of these spells. Its
// DRY window reads 0 or less as the whole context and has no off; its repetition window is clamped to the context, so
// the largest count is the whole context.
const KOBOLD_SPELLINGS = {
  topK: { off: 0 },
  topP: { off: 1 },
  topA: { off: 0, defaultOff: true },
  minP: { off: 0, defaultOff: true },
  typicalP: { off: 1, defaultOff: true },
  topNSigma: { off: 0, defaultOff: true },
  repetitionPenalty: { off: 1, defaultOff: true },
  presencePenalty: { off: 0, defaultOff: true },
  mirostatMode: { off: 0, defaultOff: true },
  dryMultiplier: { off: 0, defaultOff: true },
  xtcProbability: { off: 0, defaultOff: true },
  dynatempRange: { off: 0, defaultOff: true },
  smoothingFactor: { off: 0, defaultOff: true },
  repetitionPenaltyRange: { off: 0, special: { wholeContext: LLAMA_TOKEN_COUNT.max } },
  dryPenaltyLastN: { special: { wholeContext: 0 } },
} as const satisfies SamplerSpellings;

// Ollama merges its defaults, the model's Modelfile and the request's options, then hands llama-server every one of them,
// so an unsent knob runs the default (top-k 40, top-p 0.9, a 64-token repetition window) or the Modelfile's: each off is
// sent. A negative repetition window is read as the whole context.
const OLLAMA_SPELLINGS = {
  topK: { off: 0 },
  topP: { off: 1 },
  minP: { off: 0 },
  repetitionPenalty: { off: 1 },
  frequencyPenalty: { off: 0 },
  presencePenalty: { off: 0 },
  repetitionPenaltyRange: { off: 0, special: { wholeContext: -1 } },
} as const satisfies SamplerSpellings;

// LM Studio runs the sampler settings of the loaded model's preset for a knob the request leaves out, so each off is
// sent.
const LM_STUDIO_SPELLINGS = {
  topK: { off: 0 },
  topP: { off: 1 },
  repetitionPenalty: { off: 1 },
  frequencyPenalty: { off: 0 },
  presencePenalty: { off: 0 },
} as const satisfies SamplerSpellings;

// The DRY, XTC, Mirostat and dynamic-temperature samplers both llama.cpp and KoboldCpp take.
const SHARED_LOCAL_SAMPLERS = {
  temperature: LOCAL_TEMPERATURE,
  topP: PROBABILITY,
  topK: TOP_K,
  minP: PROBABILITY,
  typicalP: PROBABILITY,
  topNSigma: TOP_N_SIGMA,
  repetitionPenalty: REPETITION,
  repetitionPenaltyRange: TOKEN_WINDOW,
  presencePenalty: PENALTY,
  xtcProbability: PROBABILITY,
  xtcThreshold: PROBABILITY,
  dryMultiplier: DRY_MULTIPLIER,
  dryBase: DRY_BASE,
  dryAllowedLength: DRY_ALLOWED_LENGTH,
  dryPenaltyLastN: TOKEN_WINDOW,
  drySequenceBreakers: true,
  mirostatMode: MIROSTAT_MODE,
  mirostatTau: MIROSTAT_TAU,
  mirostatEta: PROBABILITY,
  dynatempRange: DYNATEMP_RANGE,
  dynatempExponent: DYNATEMP_EXPONENT,
  adaptiveTarget: PROBABILITY,
  bannedStrings: true,
  banEos: true,
  seed: true,
  stop: true,
  logitBias: true,
} as const;

// The samplers a deployment's own processors read from `vllm_xargs`, with llama.cpp's spans.
const VLLM_XARGS_SAMPLING = {
  minP: PROBABILITY,
  topA: PROBABILITY,
  topNSigma: TOP_N_SIGMA,
  repetitionPenaltyRange: TOKEN_WINDOW,
  xtcProbability: PROBABILITY,
  xtcThreshold: PROBABILITY,
  dryMultiplier: DRY_MULTIPLIER,
  dryBase: DRY_BASE,
  dryAllowedLength: DRY_ALLOWED_LENGTH,
  dryPenaltyLastN: TOKEN_WINDOW,
  drySequenceBreakers: true,
  dynatempRange: DYNATEMP_RANGE,
  dynatempExponent: DYNATEMP_EXPONENT,
  smoothingFactor: SMOOTHING_FACTOR,
  smoothingCurve: SMOOTHING_CURVE,
  adaptiveTarget: PROBABILITY,
  adaptiveDecay: LLAMA_ADAPTIVE_DECAY,
} as const;

// What vLLM's `AnthropicMessagesRequest` maps onto its chat request: `stop_sequences`, `temperature`, `top_p`, `top_k`.
const VLLM_MESSAGES_SAMPLING = {
  temperature: OPENAI_TEMPERATURE,
  topP: VLLM_TOP_P,
  topK: TOP_K,
  stop: true,
} as const;

// The OpenAI chat-completions request's sampling parameters: the set an unknown OpenAI-compatible server is offered.
const OPENAI_STANDARD_SAMPLING = {
  temperature: OPENAI_TEMPERATURE,
  topP: PROBABILITY,
  frequencyPenalty: PENALTY,
  presencePenalty: PENALTY,
  seed: true,
  stop: true,
  logitBias: true,
} as const;

// vLLM's chat request: the OpenAI set plus its documented extras (`top_k`, `min_p`, `repetition_penalty`).
const VLLM_SAMPLING = {
  temperature: OPENAI_TEMPERATURE,
  topP: VLLM_TOP_P,
  topK: TOP_K,
  minP: PROBABILITY,
  repetitionPenalty: REPETITION,
  frequencyPenalty: PENALTY,
  presencePenalty: PENALTY,
  seed: true,
  stop: true,
  logitBias: true,
} as const;

// vLLM's `/responses` body: the chat set and `ignore_eos`, but no `bad_words`.
const VLLM_RESPONSES_SAMPLING = { ...VLLM_SAMPLING, banEos: true } as const;

// The generating routes besides chat completions whose vLLM request carries the envelope, each with its own samplers.
const ENVELOPE_ROUTE_SAMPLING = [
  ["responses", VLLM_RESPONSES_SAMPLING],
  ["anthropic-messages", VLLM_MESSAGES_SAMPLING],
] as const;

export const localServerRows = [
  {
    match: { model: ANY_MODEL, provider: "llama-cpp", api: CHAT_BODY },
    generation: {
      sampling: {
        ...SHARED_LOCAL_SAMPLERS,
        repetitionPenaltyRange: LLAMA_TOKEN_COUNT,
        dryPenaltyLastN: LLAMA_TOKEN_COUNT,
        dryAllowedLength: LLAMA_TOKEN_COUNT,
        frequencyPenalty: PENALTY,
        adaptiveDecay: LLAMA_ADAPTIVE_DECAY,
        minKeep: MIN_KEEP,
        // The server's default chain (common/common.h `samplers`), then `adaptive_p`: it replaces the final
        // draw only while `adaptive_target` is set (sampling.cpp, llama-sampler.cpp), so listing it is inert.
        samplerOrder: ["penalties", "dry", "topNSigma", "topK", "typicalP", "topP", "minP", "xtc", "temperature", "adaptiveP"],
        // Mirostat 1 or 2 builds a chain of plain temperature and Mirostat alone (common/sampling.cpp).
        mirostatSkips: [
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
        ],
      },
    },
    evidence: {
      dated: DATED,
      cite: "llama.cpp a55e952b tools/server/server-schema.cpp make_llama_cmpl_schema (89-176, 434-503); the OAI chat route copies every remaining body key through (server-common.cpp:1443-1448); no top_a / smoothing field; llama.cpp 0e4e925 server-schema.cpp:128-157 hard-limits repeat_last_n, dry_allowed_length and dry_penalty_last_n to 0..INT32_MAX",
    },
  },
  {
    match: { model: ANY_MODEL, provider: "llama-cpp", api: CHAT_BODY },
    generation: { samplerSpellings: LLAMA_SPELLINGS },
    evidence: {
      dated: SPELLINGS_DATED,
      cite: "llama.cpp 0e4e925 tools/server/server-schema.cpp:128-130,155-157 set_hard_limits(0, INT32_MAX) on repeat_last_n and dry_penalty_last_n (0 = disabled; -1 refused); common/common.h:236-257 each sampler's disabled value (top_n_sigma -1), which launch flags can move off",
    },
  },
  {
    match: { model: ANY_MODEL, provider: "koboldcpp", api: CHAT_BODY },
    // No frequency penalty: the OpenAI route reads `frequency_penalty` only as a stand-in for an absent
    // presence penalty (koboldcpp.py:4680), so a stated range would put the value on the wrong knob.
    generation: {
      sampling: {
        ...SHARED_LOCAL_SAMPLERS,
        topA: PROBABILITY,
        smoothingFactor: SMOOTHING_FACTOR,
        smoothingCurve: SMOOTHING_CURVE,
        adaptiveDecay: KOBOLD_ADAPTIVE_DECAY,
        // The default `sampler_order` [6, 0, 1, 3, 4, 2, 5] without tail-free sampling (3), which no preset knob sets.
        samplerOrder: ["penalties", "topK", "topA", "typicalP", "topP", "temperature"],
        // Its Mirostat branch runs DRY, the repetition stage and temperature with smoothing, then Mirostat; the order,
        // the truncation samplers, n-sigma, XTC and Adaptive-P do not run (gpttype_adapter.cpp SampleLogits).
        mirostatSkips: [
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
        ],
      },
    },
    evidence: {
      dated: DATED,
      cite: "koboldcpp f9a32456 koboldcpp.py generate() (2226-2289) reads each key by name off the raw body; transform_genparams (4650-4690) aliases repetition penalties, maps stop/seed, takes mirostat only as mirostat_mode",
    },
  },
  {
    match: { model: ANY_MODEL, provider: "koboldcpp", api: CHAT_BODY },
    generation: { samplerSpellings: KOBOLD_SPELLINGS },
    evidence: {
      dated: SPELLINGS_DATED,
      cite: "koboldcpp 69dedbe koboldcpp.py:2470-2514 generate() defaults (top_k 100, top_p 0.9, rep_pen_range 320; top_a 0, min_p 0, typical 1, nsigma 0, rep_pen 1, presence_penalty 0, mirostat 0, dry_multiplier 0, xtc_probability 0, dynatemp_range 0, smoothing_factor 0); kcpp_src/gpttype_adapter.cpp:1281 top_k <= 0, :1900 top_p >= 1 and :1814-1820 rep_pen_range 0 each skip; koboldcpp.py:2555 clamps rep_pen_range to max_context_length; kcpp_src/gpttype_adapter.cpp:1555 sample_dry reads dry_penalty_last_n <= 0 as n_ctx; koboldcpp bc74893 koboldcpp.py:8480-8495 --gendefaults fills only the keys the body leaves out (all of them under --gendefaultsoverwrite), so an off the body states wins; :1603 /api/extra/version reports only that the defaults were modified, never their values",
    },
  },
  {
    // The native `/api/chat` route (D310): its `options` map takes these and logs and ignores any other key; it
    // has no logit bias, Mirostat, DRY or XTC field.
    match: { model: ANY_MODEL, provider: "ollama", api: CHAT_BODY },
    generation: {
      sampling: {
        temperature: LOCAL_TEMPERATURE,
        topP: PROBABILITY,
        topK: TOP_K,
        minP: PROBABILITY,
        repetitionPenalty: REPETITION,
        repetitionPenaltyRange: TOKEN_WINDOW,
        frequencyPenalty: PENALTY,
        presencePenalty: PENALTY,
        seed: true,
        stop: true,
      },
    },
    // `typical_p` is left out: Ollama deprecated it (api/types.go:578) and only warns while passing it on.
    // The common decoder gates what this row can send. A connection does not identify the runner that consumes it.
    evidence: {
      dated: DATED,
      cite: "Ollama 42e911bc api/types.go:568-596,1022-1040 defines the accepted option keys. llm/llama_server.go:2259-2275 forwards these sampling options to llama-server. mlxrunner/server.go:130-141 binds temperature, top_p, min_p, top_k, penalty settings and seed for MLX. Orbweaver has no observation of the deployed runner or of an option's effect on its output.",
    },
  },
  {
    // The same server with its native route turned off (`nativeChat: none`): `/v1/chat/completions` converts only
    // these into options and drops `top_k`, `min_p`, `repeat_penalty`, `repeat_last_n` and `num_ctx` unread.
    match: { model: ANY_MODEL, provider: "ollama", api: CHAT_BODY, nativeChat: "none" },
    generation: {
      sampling: {
        temperature: LOCAL_TEMPERATURE,
        topP: PROBABILITY,
        frequencyPenalty: PENALTY,
        presencePenalty: PENALTY,
        seed: true,
        stop: true,
      },
      routeSamplingDefaults: { temperature: 1, topP: 1 },
    },
    evidence: {
      dated: DATED,
      cite: "ollama 42e911bc openai/openai.go ChatCompletionRequest (118-144) and fromChatRequest (604-816); fromChatRequest sets options temperature and top_p to 1.0 when the request omits them (ollama main openai/openai.go, read 2026-10-04)",
    },
  },
  {
    // Both Ollama routes: a knob the `/v1` route cannot take is never sent, so its spelling is never read there.
    match: { model: ANY_MODEL, provider: "ollama", api: CHAT_BODY },
    generation: { samplerSpellings: OLLAMA_SPELLINGS },
    evidence: {
      dated: SPELLINGS_DATED,
      cite: "ollama 8c13b10 api/types.go:1132-1147 DefaultOptions (top_k 40, top_p 0.9, repeat_last_n 64, repeat_penalty 1.0, penalties 0); :1033 Options.FromMap sets a stated 0; llm/llama_server.go:2099-2107 hands llama-server every option, so an unsent knob runs its default; :134-141 repeat_last_n below 0 becomes the context size, and the offs llama.cpp reads are LLAMA_SPELLINGS' (0 top_k, 1 top_p, 0 min_p, 1 repeat_penalty, 0 repeat_last_n and penalties)",
    },
  },
  {
    match: { model: ANY_MODEL, provider: "lm-studio", api: CHAT_BODY },
    generation: {
      sampling: {
        temperature: OPENAI_TEMPERATURE,
        topP: PROBABILITY,
        topK: TOP_K,
        repetitionPenalty: REPETITION,
        frequencyPenalty: PENALTY,
        presencePenalty: PENALTY,
        seed: true,
        stop: true,
        logitBias: true,
      },
    },
    evidence: {
      dated: DATED,
      cite: "lmstudio.ai/docs/developer/openai-compat/chat-completions 'Supported payload parameters' (top_p, top_k, temperature, stop, presence/frequency_penalty, logit_bias, repeat_penalty, seed)",
    },
  },
  {
    match: { model: ANY_MODEL, provider: "lm-studio", api: CHAT_BODY },
    generation: { samplerSpellings: LM_STUDIO_SPELLINGS },
    evidence: {
      dated: SPELLINGS_DATED,
      cite: "lmstudio.ai/docs/developer/rest/chat (repeat_penalty '1 is no penalty'; top_p a cumulative probability in [0,1]; presence/frequency_penalty read as OpenAI's, whose 0 is off); lmstudio.ai/changelog/lmstudio/lmstudio-v0.3.15 ('top-k sampling parameter could not be set to 0' fixed for GGUF, whose engine is llama.cpp, where 0 disables top_k); the server documents no default, and the loaded model's preset supplies one",
    },
  },
  {
    match: { model: ANY_MODEL, provider: VLLM_PROVIDER_ID, api: CHAT_BODY },
    // Beyond the vLLM chat set: `bad_words` and `ignore_eos` (chat_completion/protocol.py), spelled on its row.
    generation: { sampling: { ...VLLM_SAMPLING, bannedStrings: true, banEos: true }, samplerSpellings: VLLM_SPELLINGS },
    evidence: {
      dated: DATED,
      cite: `vllm main entrypoints/openai/chat_completion/protocol.py ChatCompletionRequest (temperature, top_p, top_k, min_p, repetition_penalty, penalties, seed, stop, logit_bias); sampling_params.py _verify_args bounds; ${VLLM_SPELLINGS_CITE}`,
    },
  },
  {
    // vLLM's `/responses` body takes the chat set and `ignore_eos`, but no `bad_words`; what rides is the route's carriage.
    match: { model: ANY_MODEL, provider: VLLM_PROVIDER_ID, api: "responses" },
    generation: { sampling: VLLM_RESPONSES_SAMPLING, samplerSpellings: VLLM_SPELLINGS },
    evidence: {
      dated: "2026-12-05",
      cite: `vllm main entrypoints/openai/responses/protocol.py ResponsesRequest (temperature, top_p, top_k, min_p, repetition_penalty, presence/frequency_penalty, seed, stop, logit_bias, ignore_eos; no bad_words), read 2026-12-05; ${VLLM_SPELLINGS_CITE}`,
    },
  },
  {
    // A vLLM whose own logits processors read the extended samplers from `vllm_xargs`, on any row that declares the
    // envelope: the stock set plus the llama.cpp samplers those processors take. Spans follow llama.cpp's.
    match: { model: ANY_MODEL, api: CHAT_BODY, samplerEnvelope: "vllm-xargs" },
    generation: {
      sampling: {
        ...VLLM_SAMPLING,
        topA: PROBABILITY,
        topNSigma: TOP_N_SIGMA,
        repetitionPenaltyRange: TOKEN_WINDOW,
        xtcProbability: PROBABILITY,
        xtcThreshold: PROBABILITY,
        dryMultiplier: DRY_MULTIPLIER,
        dryBase: DRY_BASE,
        dryAllowedLength: DRY_ALLOWED_LENGTH,
        dryPenaltyLastN: TOKEN_WINDOW,
        drySequenceBreakers: true,
        dynatempRange: DYNATEMP_RANGE,
        dynatempExponent: DYNATEMP_EXPONENT,
        smoothingFactor: SMOOTHING_FACTOR,
        smoothingCurve: SMOOTHING_CURVE,
        adaptiveTarget: PROBABILITY,
        adaptiveDecay: LLAMA_ADAPTIVE_DECAY,
        bannedStrings: true,
        banEos: true,
      },
    },
    evidence: {
      dated: "2026-11-26",
      cite: "vllm v0.33.0 chat_completion/protocol.py vllm_xargs reaches SamplingParams.extra_args, read by a deployment's logits processors; key names and spans follow llama.cpp tools/server/server-schema.cpp",
    },
  },
  {
    match: { model: ANY_MODEL, provider: VLLM_PROVIDER_ID, api: "anthropic-messages" },
    generation: { sampling: VLLM_MESSAGES_SAMPLING },
    evidence: {
      dated: "2026-12-13",
      cite: "vllm main entrypoints/anthropic/protocol.py AnthropicMessagesRequest (stop_sequences, temperature, top_k, top_p); entrypoints/anthropic/serving.py maps those four onto its ChatCompletionRequest, read 2026-12-13",
    },
  },
  // The same envelope on vLLM's other generating routes: `ResponsesRequest` and `AnthropicMessagesRequest` both carry
  // `vllm_xargs` into `SamplingParams.extra_args`, so the extended samplers ride it there too. `sampling` is one stated
  // set, so each row restates its route's own samplers beside the ones the envelope adds.
  ...ENVELOPE_ROUTE_SAMPLING.map(([api, own]) => ({
    match: { model: ANY_MODEL, api, samplerEnvelope: "vllm-xargs" } as const,
    generation: { sampling: { ...own, ...VLLM_XARGS_SAMPLING } },
    evidence: {
      dated: "2026-12-06",
      cite: "vllm main entrypoints/openai/responses/protocol.py ResponsesRequest and entrypoints/anthropic/protocol.py AnthropicMessagesRequest carry vllm_xargs into SamplingParams.extra_args",
    } as const,
  })),
] as const satisfies readonly ShippedRowInput[];

// What the OpenAI standard runs off when a request leaves a sampler unset: `top_p` 1 and both penalties 0. A server
// that spells its own off, or runs another default, states it on a row of its own, which replaces the knob's record.
const OPENAI_STANDARD_OFFS = {
  topP: { defaultOff: true },
  frequencyPenalty: { defaultOff: true },
  presencePenalty: { defaultOff: true },
} as const satisfies SamplerSpellings;

/** The set a Custom endpoint, or an authored OpenAI-compatible row, is offered when no family row states one for its
 *  model: an unknown server gets the OpenAI standard, a proxied hosted model keeps its family's (D68). */
export const customEndpointRows = [
  {
    // The protocol's own defaults hold for every server on it, hosted or not, until a row or a connection states others,
    // so an unspelled off on these knobs is a default the server already runs.
    match: { model: ANY_MODEL, api: CHAT_BODY },
    generation: { samplerSpellings: OPENAI_STANDARD_OFFS },
    evidence: {
      dated: "2026-12-07",
      cite: "platform.openai.com/docs/api-reference/chat/create (top_p defaults to 1, frequency_penalty and presence_penalty to 0)",
    },
  },
  {
    match: { model: ANY_MODEL, api: "responses" },
    generation: { samplerSpellings: { topP: OPENAI_STANDARD_OFFS.topP } },
    evidence: {
      dated: "2026-12-07",
      cite: "platform.openai.com/docs/api-reference/responses/create (top_p defaults to 1)",
    },
  },
  {
    match: { model: ANY_MODEL, provider: CUSTOM_OPENAI_PROVIDER_ID, api: CHAT_BODY },
    generation: { sampling: OPENAI_STANDARD_SAMPLING },
    evidence: {
      dated: "2026-12-07",
      cite: "platform.openai.com/docs/api-reference/chat/create (temperature, top_p, frequency_penalty, presence_penalty, stop, seed, logit_bias); a family row states its own, and the connection's declared sampling replaces both",
    },
  },
  {
    match: { model: ANY_MODEL, origin: "authored", wire: WIRE.openaiCompat, api: CHAT_BODY },
    generation: { sampling: OPENAI_STANDARD_SAMPLING },
    evidence: {
      dated: "2026-12-07",
      cite: "an admin or plugin row on the OpenAI-compatible wire is an unknown server, offered the OpenAI chat standard; a family row states its own, and the connection's declared sampling replaces both",
    },
  },
] as const satisfies readonly ShippedRowInput[];
