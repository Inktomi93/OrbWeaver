// Curated capability rows — deepseek. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through `capabilityOverrideSchema`, the schema the curated and measured row modules and the serving-tag overlays parse through. File order is
// composition order (a later row refines an earlier one). The direct API's ids read the model table
// (`../models/deepseek.ts`), where a new model is one key that states every fact.
//
// The direct API's rows split by what a fact belongs to: a MODEL row (window, output, reasoning levels, modalities)
// matches the model alone, and a ROUTE row (tool choice, structured vehicles, turns, sampling ranges) matches the route
// members of the endpoint it was measured on, for every model. DeepSeek's four routes differ (docs/law/deepseek-api-surface.md).

import type { PriceWeekday } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import type { DeepSeekServingModel } from "../models/deepseek.ts";
import { DEEPSEEK_SERVING_MODELS, DEEPSEEK_SPELLING, deepSeekIds } from "../models/deepseek.ts";
import { OPENAI_TEMPERATURE } from "../ranges.ts";
import type { ShippedRowInput } from "../rows.ts";

// Every id the direct API serves, for the rows that state a fact for all of them, and the ids each model answers.
const DIRECT_IDS = deepSeekIds(() => true, DEEPSEEK_SPELLING.direct);
const servedBy = (model: DeepSeekServingModel): ReturnType<typeof deepSeekIds> =>
  deepSeekIds(({ servedBy: served }) => served === model, DEEPSEEK_SPELLING.direct);

// `top_p` is `(0, 1]` on the chat and responses routes: 0 answers 400 on both. 0.01 is the least the clamp sends.
const TOP_P = { min: 0.01, max: 1 } as const;

// `stop` and `stop_sequences` at most 16 on chat and the Anthropic route; a 17th answers 400 for the whole list.
const MAX_STOP_SEQUENCES = 16;

// The shortest prompt a repeat was measured to hit the implicit cache on. Hits arrive in 128-token units, and a repeat of
// a 256-token prompt hit nothing where a 258-token one hit 124.
const CACHE_MIN_TOKENS = 257;

const TURNS = {
  midConversationSystem: true,
  historySystemRows: true,
  // Notes ride as system rows wherever the two booleans gate delivery. `merge` (not `none`) so same-role merging keeps
  // running as under the fail-closed `strict` floor; only the fold placement changes.
  roleHandlingFloor: "merge",
  providerImplicitPromptCache: true,
  cacheMinTokens: CACHE_MIN_TOKENS,
} as const;

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"] as const satisfies readonly PriceWeekday[];

// The weekday hours DeepSeek bills at the peak price, in minutes after UTC midnight: 01:00-04:00 and 06:00-10:00.
const PEAK_WINDOWS = [
  { startMinute: 60, endMinute: 240, days: [...WEEKDAYS] },
  { startMinute: 360, endMinute: 600, days: [...WEEKDAYS] },
];

interface PeakRates {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok: number;
}

// Each model's off-peak and peak rates per 1M tokens: the cache hit is the cache read, the cache miss the input.
const DIRECT_PRICES = {
  flash: {
    offPeak: { inputPerMTok: 0.15, outputPerMTok: 0.6, cacheReadPerMTok: 0.003 },
    peak: { inputPerMTok: 0.3, outputPerMTok: 1.2, cacheReadPerMTok: 0.006 },
  },
  pro: {
    offPeak: { inputPerMTok: 0.66, outputPerMTok: 1.98, cacheReadPerMTok: 0.022 },
    peak: { inputPerMTok: 1.32, outputPerMTok: 3.96, cacheReadPerMTok: 0.044 },
  },
} as const satisfies Record<DeepSeekServingModel, { readonly offPeak: PeakRates; readonly peak: PeakRates }>;

export const deepseekRows = [
  {
    match: {
      model: "^deepseek/",
    },
    kind: "generation",
    generation: {
      reasoning: {
        mode: "none",
        enabled: false,
      },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "the DeepSeek family (no reasoning by family; OR advertises the reasoner variants)",
    },
  },
  // MODEL: the direct API's own ids, the baseline when the list read is absent. The `deepseek` model-info reader
  // restates every figure per model from the live list; the pricing page's "1M"/"384K" are these figures rounded.
  {
    match: {
      ids: DIRECT_IDS,
    },
    generation: {
      context: {
        window: 1_048_576,
      },
      output: {
        maxTokens: { min: 1, max: 393_216 },
      },
    },
    evidence: {
      dated: "2026-12-05",
      cite: "live GET https://api.deepseek.com/v1/models (2026-11-16): context_window 1048576, max_output_tokens 393216 per row; deepseek-chat answered 200 served as deepseek-flash (live 2026-12-05), deepseek-reasoner answered 200 on /responses (live 2026-11-17)",
    },
  },
  // MODEL: reasoning levels, from the list's `effort` block.
  {
    match: {
      provider: "deepseek",
      ids: DIRECT_IDS,
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "high", "max"],
        defaultEnabled: true,
        defaultEffort: "high",
      },
    },
    evidence: {
      dated: "2026-11-17",
      cite: "api-docs.deepseek.com /api/list-models + /guides/thinking_mode and live probes 2026-11-16: effort levels low|high|max default high (/models effort); reasoning_effort none = no reasoning_content",
    },
  },
  // MODEL: vision and documents are the Flash model only: the live list names `image` on the flash rows and text on
  // v4-pro, and a pro call with an image part is accepted with the content dropped. A document rides as the id of a
  // parsed upload (the provider row's `documentUpload`), which the parsing guide names for `deepseek-flash` alone.
  {
    match: {
      provider: "deepseek",
      ids: servedBy("flash"),
    },
    generation: {
      input: ["text", "image", "file"],
    },
    evidence: {
      dated: "2026-12-07",
      cite: "live GET /v1/models input_modalities [text, image] on the flash rows; measured 2026-11-17: solid 600×600 PNGs answered 'Black' and 'white' correctly (thinking off) — real reading, both controls; a corrupt-PNG data URL 400s 'unsupported image', so flash validates image content it is sent. Documents: https://api-docs.deepseek.com/guides/document_parsing/ references an uploaded file_id with deepseek-flash on chat, Responses and Messages; file content or a file URL in the request is not supported",
    },
  },
  {
    match: {
      provider: "deepseek",
      ids: servedBy("pro"),
    },
    generation: {
      input: ["text"],
    },
    evidence: {
      dated: "2026-11-17",
      cite: "live GET /v1/models input_modalities [text] on deepseek-v4-pro; measured 2026-11-17: an image part is accepted with 200 and the content is dropped — solid black answered 'White', solid white answered 'Red', no validation of the bytes (the list's own claim that nothing reads it, confirmed by wrong answers on both controls)",
    },
  },
  // ROUTE: `/chat/completions`, on the plain base and on `/beta` alike. Why the cells read as they do:
  //   • a forced choice works with thinking off; under thinking it is ignored, which the route's
  //     `forcedToolNeedsReasoningOff` feature handles, so the choice cells say it is taken.
  //   • `reasoning.replay` stays none: a replayed prior-turn block is concatenated on a tools-carrying turn and dropped
  //     on a toolless one, so neither rung earns a cell.
  //   • `json_schema` with `strict` is enforced in both thinking modes, though the docs list only `json_object`.
  //   • temperature is inert in thinking mode and top_p's effective value is mode- and model-dependent; the
  //     documented-deprecated penalties stay out of the set; `stop` holds up to 16 sequences.
  //   • `json_object` is documented and `json_schema` is not, so the route states both carriers.
  //   • every error status the vendor's Error Codes page lists already maps in the shared classifier
  //     (`backends/http/error-classify.ts`); an unknown model answers 400, not 403, so
  //     `forbiddenIsNotCredentialVerdict` stays unset. The cache pages state no minimum, so `cacheMinTokens` is the measured one.
  {
    match: {
      provider: "deepseek",
      ids: DIRECT_IDS,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
    },
    generation: {
      tools: {
        parallel: true,
        requiredChoice: true,
        namedChoice: true,
        noneChoice: true,
        parallelControl: false,
      },
      output: {
        structured: ["schema", "json-object"],
      },
      turns: { ...TURNS, assistantPrefill: true },
      sampling: {
        temperature: OPENAI_TEMPERATURE,
        topP: TOP_P,
        stop: true,
      },
      maxStopSequences: MAX_STOP_SEQUENCES,
    },
    evidence: {
      dated: "2026-12-05",
      cite: 'api-docs.deepseek.com /api/create-chat-completion + /guides/tool_calls + /guides/kv_cache + /quick_start/error_codes and live probes 2026-11-16/17 and 2026-12-05 on deepseek-flash and deepseek-v4-pro: response_format json_schema strict enforced thinking on and off (an off-prompt schema answered {"zeta":1,"qux":true}); tool_choice none answers in prose (both modes); required and a named function force the call with thinking off, and a named function under thinking answers 200 with the model replying in text; two calls in one turn measured, parallel_tool_calls:false answers 200 and is ignored; system rows mid-history and trailing 200 on both models (the basis for roleHandlingFloor merge; a system row directly above a prefix continue row also continued 3/3); prefix continue works on /beta; server range errors state temperature [0, 2] and top_p (0, 1.0] verbatim; stop [\' 3\'] cut the reply at the sequence; assistant tool_calls+tool history answers 200 with a fresh call even in thinking mode with no replayed reasoning_content, and an inserted mid-history call+result pair is accepted and folded (measured 2026-11-17, outranking the two doc claims to the contrary); wrong key 401 on chat and /models, unknown model 400 invalid_request_error; live 2026-12-06: a 17-entry stop answers 400 "Stop string array too long: 17"; a repeat of an identical prompt hit nothing at 256 prompt tokens and below and hit 124 of 258, 128 of 276, 256 of 420 and 384 of 624, so cacheMinTokens is 257 (docs/law/deepseek-api-surface.md, Cache hit sizes)',
    },
  },
  // ROUTE: `/responses`. The vendor's `api_capabilities` declares only `anthropic_messages` and Vercel's catalog names
  // flash + v4-pro only, so neither list bounds the served set: every model on the route carries the cells.
  // `structured` is the `strict-compatible` scrub, which IS the route's grammar (required-all + anyOf-null + closed,
  // `wire-subset.ts`); with `strict` omitted the route enforces nothing, which is why the plan overrides the SDK's
  // default-on strictness (`responses.ts`). `assistantPrefill` is false: the `prefix` flag is a chat body field this
  // protocol has no arm for, and a trailing assistant turn here is unmeasured. `stop` is silently ignored. Replay needs
  // no item-id carry: a function_call + output round trip answers with the reasoning item kept, stripped or omitted.
  // The terminal `response.completed` event carries the usage and there is no `[DONE]` line.
  {
    match: {
      provider: "deepseek",
      ids: DIRECT_IDS,
      wire: WIRE.openaiCompat,
      api: "responses",
    },
    generation: {
      tools: {
        parallel: true,
        requiredChoice: true,
        namedChoice: true,
        noneChoice: true,
        parallelControl: false,
      },
      output: {
        structured: ["schema"],
        structuredLimits: { maxOptionalProps: 0 },
      },
      turns: { ...TURNS, assistantPrefill: false },
      sampling: {
        temperature: OPENAI_TEMPERATURE,
        topP: TOP_P,
        stop: false,
      },
    },
    evidence: {
      dated: "2026-12-05",
      cite: "/api/create-response (text.format json_schema documented; parallel_tool_calls ignored; stateless, no previous_response_id or store) and live probes on https://api.deepseek.com/v1/responses 2026-11-17 and 2026-12-05: all four ids answer 200 (plus the chat/reasoner aliases); json_schema strict:true compiles the projected RPG schema (optional-props and type-array rules measured verbatim) and is enforced at effort none, strict omitted answers the unprojected schema advisory-only; tool strict:true accepted, suggestive at best (n=4); system row mid-input 200; function_call+output replay 200 with the reasoning item kept-id, stripped-id and omitted; effort none + tool_choice required forces the call (required/named under thinking 400 'Thinking mode does not support this tool_choice'); temperature 2.5 and top_p 0 400 with the chat route's range words, stop:[' 3'] silently ignored on a '1 2 3 4 5' count; second identical prompt reports input_tokens_details.cached_tokens 384",
    },
  },
  // ROUTE: `/anthropic/v1/messages`. Thinking and tool_use blocks interleave natively; a forced tool holds with thinking
  // off only, which the route feature handles.
  {
    match: {
      provider: "deepseek",
      ids: DIRECT_IDS,
      wire: WIRE.anthropicMessages,
      api: "anthropic-messages",
    },
    generation: {
      tools: {
        parallel: true,
        requiredChoice: true,
        namedChoice: true,
        noneChoice: true,
        parallelControl: false,
      },
      turns: { ...TURNS, assistantPrefill: true },
      // Samplers the route honours. `top_k` is accepted and ignored, so it stays out of the set. `output_config.format`
      // is accepted and ignored too, so the route states no structured carrier (the empty set, not an absent one) and a
      // schema turn is composed on the chat route. The service takes temperature up to 2, but `@ai-sdk/anthropic` clamps
      // it to 1 (`maxTemperature ?? 1` in `prepareRequest`) and `createAnthropic` offers no option to raise it, so 1 is
      // the most this wire sends.
      sampling: {
        temperature: { min: 0, max: 1 },
        topP: TOP_P,
        stop: true,
      },
      maxStopSequences: MAX_STOP_SEQUENCES,
      output: { structured: [] },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "/guides/anthropic_api + /api/create-message: forced and named tool non-thinking only, disable_parallel_tool_use ignored; live 2026-11-17: thinking+tool_use blocks interleave, omitted thinking blocks tolerated on replay (one sample); live 2026-12-05 (coordinator probe ds-probe4): a trailing assistant row is continued natively (200), deepseek-flash and deepseek-v4-pro answer by their own ids; live 2026-12-06 on deepseek-flash (docs/law/deepseek-api-surface.md, Anthropic-compatible route): tool_choice any with thinking on and a client tool answers 200 and the model replies in text, with thinking off it forces the call; temperature 2 answers 200 and 2.5 answers 400 'valid range of temperature is [0, 2]' with thinking on and off; top_p 0 and 1.5 answer 400 'valid range of top_p is (0, 1.0]'; top_k 5 answers 200; stop_sequences 16 answers 200 and 17 answers 400 'Stop string array too long: 17'; an output_config.format json_schema answers 200 with plain text",
    },
  },
  // ROUTE: token logprobs on the OpenAI-shaped routes, thinking on or off. The Messages route has no such field.
  {
    match: { provider: "deepseek", ids: DIRECT_IDS, wire: WIRE.openaiCompat },
    generation: { logprobs: { maxDepth: 20 } },
    evidence: {
      dated: "2026-12-06",
      cite: "/api/create-chat-completion and /api/create-response: logprobs and top_logprobs 0 to 20; live 2026-12-06: deepseek-flash and deepseek-v4-pro chat 200 with alternatives streamed and not, thinking on and off; deepseek-flash /v1/responses 200 with output_text logprobs; top_logprobs 21 answers 400 'the valid range of top_logprobs is [0, 20]'",
    },
  },
  ...DEEPSEEK_SERVING_MODELS.map(
    (model): ShippedRowInput => ({
      match: { provider: "deepseek", ids: servedBy(model) },
      features: { pricing: { ...DIRECT_PRICES[model].offPeak, windows: PEAK_WINDOWS.map((window) => ({ ...window, ...DIRECT_PRICES[model].peak })) } },
      evidence: {
        dated: "2026-12-05",
        cite: "https://api-docs.deepseek.com/quick_start/pricing per 1M tokens: off-peak is half the peak price, peak 01:00-04:00 and 06:00-10:00 UTC Monday to Friday except Chinese public holidays. The holidays are not computed, so a holiday turn in those hours is estimated at the peak price.",
      },
    }),
  ),
] as const satisfies readonly ShippedRowInput[];
