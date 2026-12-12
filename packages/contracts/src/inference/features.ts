// `EndpointFeatures`: the chat body and stream quirk schema, so no server-named code path exists on the `openai-compat`
// wire. A provider row ships its servers' defaults, a connection overrides a server field in `declared.server` and a
// route field on that route's entry, and the transport reads the folded block and never a provider id. There is no
// `vllm` dialect: vLLM is a row whose `features` say `prefill: continue-final-message`, `strictJson: default-on`, a
// sleep/wake path pair and a rerank path.
//
// Scope: the chat quirk schema plus the fan-out and deadline knobs the non-chat surfaces read. Those surfaces' measured
// behaviours (the ChatML wrap, the `dimensions` retry, the window clamps, the `<think>` strip) stay code keyed off the
// resolved capability: a feature is a knob a server dials, not a behaviour a wire carries.
//
// It lives in contracts, not the package, because `isBeltOwnedBodyKey` has a client reader (the Extras editor) and
// `@orb/inference` is node-only.

// Strip mode: these schemas also read imported files and stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { Branded } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import type { MemberMap } from "@orb/kit/strings";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import type { GenerationCapability, SamplerKnob, SamplerStage } from "./capability/generation.ts";
import { SAMPLER_KNOBS } from "./capability/generation.ts";
import { tokenPricingSchema } from "./pricing.ts";
import { WIRE_SCHEMA_MODES } from "./wire-subset.ts";
import { CATALOG_READERS, SERVER_DIAGNOSTICS, WIRE_ADDS_THINKING_BUDGET, WIRE_HAS_VERBOSITY_FIELD, WIRE_OF_API, WIRE_REQUIRES_OUTPUT_CAP } from "./wires.ts";

/** The request key each sampler rides under when the row names no other: the OpenAI / vLLM / llama.cpp
 *  vocabulary, which a server reads except where its row says otherwise (`features.samplerKeys`). Which knobs
 *  ride at all is the capability's call, never this table's. */
export const DEFAULT_SAMPLER_KEYS: Readonly<Record<SamplerKnob, string>> = {
  temperature: "temperature",
  topP: "top_p",
  frequencyPenalty: "frequency_penalty",
  presencePenalty: "presence_penalty",
  seed: "seed",
  stop: "stop",
  topK: "top_k",
  minP: "min_p",
  topA: "top_a",
  repetitionPenalty: "repetition_penalty",
  repetitionPenaltyRange: "repeat_last_n",
  typicalP: "typical_p",
  topNSigma: "top_n_sigma",
  xtcProbability: "xtc_probability",
  xtcThreshold: "xtc_threshold",
  dryMultiplier: "dry_multiplier",
  dryBase: "dry_base",
  dryAllowedLength: "dry_allowed_length",
  dryPenaltyLastN: "dry_penalty_last_n",
  drySequenceBreakers: "dry_sequence_breakers",
  mirostatMode: "mirostat",
  mirostatTau: "mirostat_tau",
  mirostatEta: "mirostat_eta",
  dynatempRange: "dynatemp_range",
  dynatempExponent: "dynatemp_exponent",
  smoothingFactor: "smoothing_factor",
  smoothingCurve: "smoothing_curve",
  adaptiveTarget: "adaptive_target",
  adaptiveDecay: "adaptive_decay",
  minKeep: "min_keep",
  bannedStrings: "banned_strings",
  banEos: "ignore_eos",
  logitBias: "logit_bias",
};

/** How a server takes the phrase ban: `list` = the phrases under the row's `bannedStrings` key (KoboldCpp
 *  `banned_strings`); `logit-bias-ban` = each phrase as a `logit_bias` key set to `false`, which
 *  llama.cpp tokenizes and bans token by token for the whole reply, with no sequence context (`server-schema.cpp`
 *  logit_bias handler). On that spelling only a phrase that is one token rides; a longer one would ban each of its
 *  words everywhere, so it is dropped with a warning, and the row needs a `tokenizeApi` to tell them apart.
 *  `vllm-bad-words` = the list under the row's key, where vLLM bans the phrase as a token sequence in its bare form
 *  and adds the space-led form, the one met mid-sentence, only when that form is non-empty, starts on another token
 *  and has the bare form's token count (`SamplingParams.update_from_tokenizer`). A phrase that fails that test is
 *  banned only where no space precedes it, so it is dropped with a warning; the row needs a `tokenizeApi`. */
export const BANNED_STRINGS_SPELLINGS = ["list", "logit-bias-ban", "vllm-bad-words"] as const;

/** A request envelope that carries the extended samplers for a server's own logits processors. `vllm-xargs` = vLLM's
 *  `vllm_xargs` object, which reaches `SamplingParams.extra_args` and holds only strings, numbers and flat lists
 *  (`chat_completion/protocol.py`); stock vLLM reads none of these keys, so only a connection whose server loads
 *  processors that read them declares it. */
export const SAMPLER_ENVELOPES = ["vllm-xargs"] as const;

/** The key a sleep check answers `true` under when the declared pair states none: vLLM's (`/is_sleeping`). */
export const DEFAULT_SLEEPING_KEY = "is_sleeping";
export type SamplerEnvelope = (typeof SAMPLER_ENVELOPES)[number];

/** What one envelope carries. `knobs` ride inside it under {@link DEFAULT_SAMPLER_KEYS} (llama.cpp's names, which the
 *  processors read). `logitBias` names the parallel id and value lists the bias rides as, since an envelope value
 *  cannot be an object. `repetitionWindow`: a set repetition range moves the penalty into the envelope beside the
 *  window, and without a range the penalty stays native, because the server refuses both at once. `closeThinking`:
 *  the key that, set `true` on a thinking turn, keeps the model from ending its turn inside its reasoning. */
export const SAMPLER_ENVELOPE_SPELLINGS: Readonly<
  Record<
    SamplerEnvelope,
    {
      readonly key: string;
      readonly knobs: readonly SamplerKnob[];
      readonly logitBias: { readonly ids: string; readonly values: string };
      readonly repetitionWindow: boolean;
      readonly closeThinking: string;
    }
  >
> = {
  "vllm-xargs": {
    key: "vllm_xargs",
    // min-p rides here too: vLLM refuses a native `min_p` under speculative decoding (`_validate_spec_decode`).
    knobs: [
      "minP",
      "topA",
      "topNSigma",
      "xtcProbability",
      "xtcThreshold",
      "dryMultiplier",
      "dryBase",
      "dryAllowedLength",
      "dryPenaltyLastN",
      "drySequenceBreakers",
      "dynatempRange",
      "dynatempExponent",
      "smoothingFactor",
      "smoothingCurve",
      "adaptiveTarget",
      "adaptiveDecay",
    ],
    logitBias: { ids: "bias_token_ids", values: "bias_logprobs" },
    repetitionWindow: true,
    closeThinking: "close_thinking",
  },
};

/** The top-level fields an antislop proxy reads ({@link EndpointFeatures.antislop}): the phrase ban, the slop list's
 *  name and strength (the preset's `slopList` and `slopStrength`), and the words the list must never push down. */
export const ANTISLOP_FIELDS = {
  bannedStrings: DEFAULT_SAMPLER_KEYS.bannedStrings,
  slopList: "slop_list",
  slopStrength: "slop_strength",
  slopAllow: "slop_allow",
} as const;

/** The features that drive a user's own server's samplers. A metered provider row never takes them: they would send
 *  fields a paid service does not define, so the resolver drops them there with a warning. */
export const OWN_SERVER_FEATURES = ["samplerEnvelope", "antislop", "phraseBan"] as const satisfies readonly (keyof EndpointFeatures)[];
export type OwnServerFeature = (typeof OWN_SERVER_FEATURES)[number];

/** Whether each chat api's runner spells the row's sampler body, the only place a sampler envelope reaches the server:
 *  chat completions and Responses through the compatible packages' body hook, Messages through its fetch wrapper. A
 *  total record, so a new api fails `tsc` until it says. */
const SPELLS_SAMPLER_BODY: Readonly<Record<ChatApi, boolean>> = {
  "chat-completions": true,
  responses: true,
  "agent-sdk": false,
  "anthropic-messages": true,
  "google-generative-ai": false,
};

/** Whether each chat api's runner runs the native phrase ban: it needs a body that ends on the reply so far and a
 *  stream it can hold back, which the chat-completions runner alone wraps. A total record, so a new api fails `tsc`
 *  until it says. */
const CONTINUES_A_REPLY: Readonly<Record<ChatApi, boolean>> = {
  "chat-completions": true,
  responses: false,
  "agent-sdk": false,
  "anthropic-messages": false,
  "google-generative-ai": false,
};

/** The route an own-server feature rides or not: its api and its folded sampler carriage. */
export interface OwnServerRoute {
  readonly api: ChatApi | null;
  readonly features: { readonly samplerCarriage: SamplerCarriage };
}

/** Whether a route carries each own-server feature: the envelope rides wherever the runner writes the sampler body;
 *  the antislop fields ride beside the samplers only on a body carriage, where the plan builds the whole body. A total
 *  record, so a new own-server feature fails `tsc` until it says. */
const CARRIES_OWN_SERVER_FEATURE: Readonly<Record<OwnServerFeature, (route: OwnServerRoute) => boolean>> = {
  samplerEnvelope: ({ api }) => api !== null && SPELLS_SAMPLER_BODY[api],
  antislop: ({ features }) => features.samplerCarriage === "body",
  phraseBan: ({ api }) => api !== null && CONTINUES_A_REPLY[api],
};

/** The one rule for where an own-server feature can ride: the resolver refuses it elsewhere, and the editor offers it
 *  only on a route that carries it. */
export function carriesOwnServerFeature(feature: OwnServerFeature, route: OwnServerRoute): boolean {
  return CARRIES_OWN_SERVER_FEATURE[feature](route);
}

/** The tokenize endpoint a server answers, which turns a word-keyed logit bias into token ids and shows the
 *  editor what a word maps to. */
export const TOKENIZE_APIS = ["llama-cpp", "vllm", "koboldcpp"] as const;
export type TokenizeApi = (typeof TOKENIZE_APIS)[number];

/** How a reasoning token budget is spelled on this server's chat body (llama.cpp and KoboldCpp
 *  `thinking_budget_tokens`, vLLM `thinking_token_budget`). Absent ⇒ the wire has no budget field. */
export const REASONING_BUDGET_FIELDS = ["thinking_budget_tokens", "thinking_token_budget"] as const;

/** The sampler-order vocabularies a server may read. A row names one (`features.samplerOrderSpelling`); the tokens
 *  below spell it, so a server that reads a known vocabulary under another name is a row, not code. */
export const SAMPLER_ORDER_SPELLINGS = ["llama-cpp", "koboldcpp"] as const;
export type SamplerOrderSpelling = (typeof SAMPLER_ORDER_SPELLINGS)[number];

/** Each vocabulary's body key and per-stage token. A stage whose token is `null` is not orderable in it. llama.cpp:
 *  `common_sampler_types_from_names` canonical names; KoboldCpp: `expose.h` `enum samplers` ids, where min-p,
 *  DRY, XTC and top-n-sigma run at fixed places outside the order. */
export const SAMPLER_ORDER_TOKENS: Readonly<
  Record<SamplerOrderSpelling, { readonly key: string; readonly tokens: Readonly<Record<SamplerStage, string | number | null>> }>
> = {
  "llama-cpp": {
    key: "samplers",
    tokens: {
      penalties: "penalties",
      dry: "dry",
      topNSigma: "top_n_sigma",
      topK: "top_k",
      typicalP: "typ_p",
      topP: "top_p",
      minP: "min_p",
      xtc: "xtc",
      temperature: "temperature",
      adaptiveP: "adaptive_p",
      topA: null,
    },
  },
  koboldcpp: {
    key: "sampler_order",
    tokens: { penalties: 6, topK: 0, topA: 1, typicalP: 4, topP: 2, temperature: 5, dry: null, topNSigma: null, minP: null, xtc: null, adaptiveP: null },
  },
};

/** How a delivered trailing-assistant row is continued on this server. `continue-final-message` = vLLM's
 *  `continue_final_message: true` + `add_generation_prompt: false` pair; `prefix-flag` = a `prefix: true` field
 *  stamped on the converted trailing-assistant message (DeepSeek's continue, served only on its `/beta` route: the plain
 *  base answers 400 `prefix is only available when using beta api`, so only the route on that path states it);
 *  `deliver` = send the row and hope; `none` = no stamp,
 *  the row rides as it is; `native` = the protocol continues a trailing assistant row itself (the Messages API's and
 *  Gemini's prefill), and a model that takes no prefill refuses the turn; `uncarried` = the protocol has no way to
 *  continue the row, so it rides as a plain message and the turn says so; `sdk-frames` = the SDK owns the prompt and
 *  delivers each row as its own frame. Honoured only when the capability says `turns.assistantPrefill`. */
export const PREFILL_MODES = ["continue-final-message", "prefix-flag", "deliver", "none", "native", "uncarried", "sdk-frames"] as const;
export type PrefillMode = (typeof PREFILL_MODES)[number];

/** Whether a stamped continuation and the caller's tools ride one turn on this route. `honored` = the model may continue
 *  the row and still call a tool; `refused` = "continue this row" and "stop and emit a call" cannot end one turn, so the
 *  row rides unstamped and the tools win. */
export const PREFILL_WITH_TOOLS = ["honored", "refused"] as const;

/** Which request field carries a turn's reasoning on this route. `effort-word` = the effort word, the row's budget field
 *  and the template switches on an OpenAI-shaped body; `openrouter-block` = OpenRouter's nested `reasoning` block;
 *  `anthropic-thinking` = the Messages API `thinking` block and effort; `google-thinking-config` = Gemini's
 *  `thinkingConfig`; `agent-sdk-thinking` = the Agent SDK's `thinking`, effort and runtime switch. */
export const REASONING_CHANNELS = ["effort-word", "openrouter-block", "anthropic-thinking", "google-thinking-config", "agent-sdk-thinking"] as const;
export type ReasoningChannel = (typeof REASONING_CHANNELS)[number];

/** Where a route carries a turn's samplers. `body` = the SDK's call options for the modelled ones and the body for the
 *  rest, `top_k` included; `options` = the call options alone; `options-with-top-k` = the call options with `top_k`;
 *  `options-temperature-top-p` = `temperature` and `top_p` alone, all a Responses route's SDK sends;
 *  `options-with-top-k-without-penalties` = the call options with `top_k` and without the penalties and the seed, all a
 *  Messages route's SDK sends; `options-with-top-k-without-penalties-exclusive-top-p` = the same set with `top_p`
 *  withheld beside a stated `temperature`, the Messages API's own one-of rule, which the SDK enforces on a Claude id;
 *  `options-with-body-penalties` = `temperature` and `top_p` as options, and `top_k`, both penalties and `stop` in the body, for a Responses route whose server takes them where the SDK drops them; `none` = no
 *  sampler rides.
 *  A sampler a route carries nowhere is dropped with a warning. The sampler envelope rides on every carriage that
 *  states one. */
export const SAMPLER_CARRIAGES = [
  "body",
  "options",
  "options-with-top-k",
  "options-temperature-top-p",
  "options-with-top-k-without-penalties",
  "options-with-top-k-without-penalties-exclusive-top-p",
  "options-with-body-penalties",
  "none",
] as const;
export type SamplerCarriage = (typeof SAMPLER_CARRIAGES)[number];

/** What a route does with a request for one tool call at a time. `field` = it always carries the switch;
 *  `field-where-honoured` = it carries it where the model's server reads it (`tools.parallelControl`); `parallel-only`
 *  = it has no switch and calls in parallel by default; `none` = it has no switch at all. */
export const PARALLEL_TOOL_CONTROLS = ["field", "field-where-honoured", "parallel-only", "none"] as const;
export type ParallelToolControl = (typeof PARALLEL_TOOL_CONTROLS)[number];

/** The forced tool-choice forms a route can carry to the model: `required` = some tool must be called, `named` = one
 *  named tool must be, `none` = no tool may be. A form a route does not carry reaches the model as `auto`, so the
 *  capability states it refused and the turn says so. */
export const TOOL_CHOICE_FORMS = ["required", "named", "none"] as const;
export type ToolChoiceForm = (typeof TOOL_CHOICE_FORMS)[number];

/** Whether a server honours each tool-choice form, one flag per form, so a form added to {@link TOOL_CHOICE_FORMS} fails
 *  `tsc` here until each list reader that states it reads it. */
export const TOOL_CHOICE_FORM_FLAGS = {
  required: z.boolean(),
  named: z.boolean(),
  none: z.boolean(),
} as const satisfies { readonly [Form in ToolChoiceForm]: z.ZodBoolean };

/** The `capability.tools` cell that states each form refused (`false`). Total over {@link TOOL_CHOICE_FORMS}, so a form
 *  added to the tuple fails `tsc` here until it names its cell. */
export const TOOL_CHOICE_CELLS = { required: "requiredChoice", named: "namedChoice", none: "noneChoice" } as const satisfies {
  readonly [Form in ToolChoiceForm]: keyof NonNullable<GenerationCapability["tools"]>;
};

/** The tools cells that state each form `refuses` answers true for refused (`false`). One walk of the forms for every reader
 *  that turns a refusal test into capability cells. */
export function refusedToolCells(refuses: (form: ToolChoiceForm) => boolean): Partial<Record<(typeof TOOL_CHOICE_CELLS)[ToolChoiceForm], false>> {
  return Object.fromEntries(TOOL_CHOICE_FORMS.filter(refuses).map((form) => [TOOL_CHOICE_CELLS[form], false]));
}

/** What of the Messages API's reasoning fields a route hands its model: `budget` = an enabled `thinking` block's
 *  `budget_tokens`, `off` = a disabled block turns thinking off, `effort` = `output_config.effort`. A server that
 *  converts the request to its own chat body may drop any of them. */
export const THINKING_READS = ["budget", "off", "effort"] as const;

/** The route's native schema carrier. `compiled` = the vendor compiles it into a grammar, so its ceilings bind;
 *  `validated` = it rides and is checked against the full schema without a grammar (the agent-sdk `outputFormat`);
 *  `none` = the request has no native carrier. */
export const STRUCTURED_CARRIERS = ["compiled", "validated", "none"] as const;

/** How a route carries the caller's tools: `array` = a `tools[]` array with a choice the caller controls;
 *  `mcp-server` = mounted as a server the runtime drives, which offers the tools but cannot be forced to call one (the
 *  agent-sdk); `none` = no tool rides. */
export const TOOL_CARRIAGES = ["array", "mcp-server", "none"] as const;

/** How a route takes back the reasoning items a prior turn received: `encrypted-content` = the vendor returns each item
 *  encrypted on request and accepts it back in a later input with nothing kept on its side (the Responses
 *  `reasoning.encrypted_content` include); `none` = no item rides back, and a stored one is dropped with a warning. */
export const REASONING_ITEM_REPLAYS = ["none", "encrypted-content"] as const;
export type ReasoningItemReplay = (typeof REASONING_ITEM_REPLAYS)[number];

/** How a route takes back the items of a tool the provider ran itself (a server tool's call and its result):
 *  `verbatim` = the SDK converts the stored call and result back into the protocol's own blocks (Messages
 *  `server_tool_use` and its result, Gemini `executableCode` and server tool calls); `none` = no item rides back,
 *  and a stored one is dropped with a warning. */
export const PROVIDER_ITEM_REPLAYS = ["none", "verbatim"] as const;
export type ProviderItemReplay = (typeof PROVIDER_ITEM_REPLAYS)[number];

/** The vocabulary an image request is spelled in: `openai` = the OpenAI images and chat-modalities bodies; `openrouter`
 *  = OpenRouter's own spelling of both. */
export const IMAGE_SPELLINGS = ["openai", "openrouter"] as const;
export type ImageSpelling = (typeof IMAGE_SPELLINGS)[number];

/** Whether a tool's `strict: true` input mode rides. `default-on` = strict unless the tool says otherwise (vLLM
 *  guided decoding); `declared-only` = only where the tool asks; `never` = the endpoint has no strict tool input.
 *  Response-format strictness is not this field's: it follows the endpoint's `structuredMode`. */
export const STRICT_JSON_MODES = ["default-on", "declared-only", "never"] as const;

/** How a generic effort level is spelled on this server's wire, if at all. */
export const EFFORT_SPELLINGS = ["reasoning_effort", "none"] as const;
/** Each effort spelling by name, the one spelling a site outside this file imports (`orb/vocabulary-literal`). */
export const EFFORT_SPELLING = { reasoningEffort: "reasoning_effort", none: "none" } as const satisfies MemberMap<(typeof EFFORT_SPELLINGS)[number]>;

/** How a turn tells the server's chat template whether to think. `chat_template_kwargs` = `enable_thinking`
 *  in the template kwargs, `false` on a reasoning-off turn and `true` on a reasoning-on one (Qwen3-style
 *  templates on vLLM, llama.cpp and KoboldCpp under `--jinja`); `reasoning_effort` = the effort field is the
 *  switch, so a turn the template must not think on sends `reasoning_effort: "none"` even with the preset unset
 *  (Ollama, which reads it as `think: false`); `none` = no switch beyond the effort field. */
export const THINKING_OFF_SPELLINGS = ["chat_template_kwargs", "reasoning_effort", "none"] as const;
/** Each thinking-switch spelling by name, the one spelling a site outside this file imports (`orb/vocabulary-literal`). */
export const THINKING_OFF_SPELLING = {
  chatTemplateKwargs: "chat_template_kwargs",
  reasoningEffort: "reasoning_effort",
  none: "none",
} as const satisfies MemberMap<(typeof THINKING_OFF_SPELLINGS)[number]>;

/** Every delta key a chat-completions vendor is known to send that either SDK models, or that a route was seen to send:
 *  the raw-chunk tap's verdict tables are keyed by it, and a built-in row's reasoning spellings are drawn from it. */
export const CHAT_DELTA_KEYS = [
  "role",
  "content",
  "reasoning_content",
  "reasoning",
  "tool_calls",
  "refusal",
  "reasoning_details",
  "images",
  "annotations",
  "extra_content",
  "index",
] as const;
export type ChatDeltaKey = (typeof CHAT_DELTA_KEYS)[number];
/** Each delta key by name, the one spelling a site outside this file imports (`orb/vocabulary-literal`). */
export const CHAT_DELTA_KEY = {
  role: "role",
  content: "content",
  reasoningContent: "reasoning_content",
  reasoning: "reasoning",
  toolCalls: "tool_calls",
  refusal: "refusal",
  reasoningDetails: "reasoning_details",
  images: "images",
  annotations: "annotations",
  extraContent: "extra_content",
  index: "index",
} as const satisfies MemberMap<ChatDeltaKey>;

/** A choice's `message` or `delta` of an openai-compatible chat reply, by the delta keys alone, so a misspelled key in a
 *  slot a re-spelling builds fails `tsc`. */
export type ChatReplySlot = Readonly<Partial<Record<ChatDeltaKey, unknown>>>;

/** Which image-generation arm the server exposes: the images API (`imageModel(id)` against
 *  `/v1/images/generations` + `/edits`) or chat-with-image-output (`modalities: ["text","image"]`). */
export const IMAGE_ARMS = ["images-api", "chat-modalities"] as const;

/** How the output cap is spelled on this server's chat-completions body. The SDK writes `max_tokens`;
 *  OpenAI's reasoning models 400 on it (`unsupported_parameter … Use 'max_completion_tokens'`, measured
 *  on gpt-5-mini) and every current OpenAI chat model takes the new word, so the `openai` row
 *  declares it and the body shaper renames. Absent ⇒ the SDK's spelling stands. */
export const OUTPUT_CAP_FIELDS = ["max_tokens", "max_completion_tokens"] as const;
type OutputCapField = (typeof OUTPUT_CAP_FIELDS)[number];
/** Each output-cap spelling by name, the one spelling a site outside this file imports (`orb/vocabulary-literal`). */
export const OUTPUT_CAP_FIELD = { maxTokens: "max_tokens", maxCompletionTokens: "max_completion_tokens" } as const satisfies MemberMap<OutputCapField>;

/** A server's native model-info API, read beside `/v1/models` for facts that list lacks: the window the
 *  server runs, an embedder's width, and what each model takes (tools, image input, its kind). `ollama` =
 *  `GET /api/version` + `GET /api/ps` + `POST /api/show`; `llama-cpp` = `GET /props` + the list's `meta`;
 *  `koboldcpp` = `GET /api/extra/version` + `GET /props`; `lm-studio` = the v0 REST list, whose rows state the
 *  model's own `max_context_length` and `type`; `nanogpt` = the hosted list's own `?detailed=true` mode,
 *  read in place of the bare list; `literouter` = the hosted list's own per-model fields, read from the same list;
 *  `deepseek` = the hosted list's own per-model fields (`context_window`, `max_output_tokens`, `input_modalities`,
 *  `effort.supported_levels`), read from the same list; `openai` = OpenAI's own list, whose rows state `shutdown_date`. The
 *  readers live in `@orb/inference`'s endpoint catalog. */
export const MODEL_INFO_APIS = ["ollama", "llama-cpp", "koboldcpp", "lm-studio", "nanogpt", "literouter", "deepseek", "openai"] as const;
export type ModelInfoApi = (typeof MODEL_INFO_APIS)[number];

/** How a server echoes the body it sent upstream when the request asks: `openrouter-debug` = OpenRouter's
 *  `debug.echo_upstream_body`, whose payload rides the first SSE frame. */
export const UPSTREAM_ECHOES = ["openrouter-debug"] as const;
export type UpstreamEcho = (typeof UPSTREAM_ECHOES)[number];

/** How one server is asked to echo the body it forwarded upstream, and where it answers. */
export interface EchoSpelling {
  /** The body path whose value `true` asks for the echo. */
  readonly ask: readonly [string, ...string[]];
  /** The path, in the stream's first data frame, that holds the forwarded body. */
  readonly answer: readonly [string, ...string[]];
}

/** Each echo's spelling. The wire capture reads a row and never a vendor's field name. */
export const ECHO_SPELLINGS: Readonly<Record<UpstreamEcho, EchoSpelling>> = {
  // The request field, and the same path on the stream's first frame.
  "openrouter-debug": { ask: ["debug", "echo_upstream_body"], answer: ["debug", "echo_upstream_body"] },
};

/** How a server takes a complete-response replay: `openrouter-headers` = OpenRouter's `X-OpenRouter-Cache` request
 *  headers and their status headers on the reply. */
export const RESPONSE_REPLAYS = ["openrouter-headers"] as const;

/** The body a server's credit read answers with: `openrouter` = `{ data: { total_credits, total_usage } }`. A path with no
 *  stated reply is no credit read, because another server's body cannot be read as this one's. */
export const CREDITS_REPLIES = ["openrouter"] as const;
export type CreditsReply = (typeof CREDITS_REPLIES)[number];

/** A server's error spellings the backend reads as a named refusal instead of the server's prose: `llama-cpp-jinja` =
 *  llama.cpp refusing `tools[]` on a server started without `--jinja`; `chat-template-roles` = a chat template that
 *  refuses a role order it was not written for; `literouter-memory-notice` = LiteRouter's chat-memory setup notice,
 *  which it sends as a 200 reply instead of an error; `literouter-reasoning-cap` = LiteRouter's 502 when the model spent
 *  the whole output cap reasoning. */
const ERROR_SPELLINGS = ["llama-cpp-jinja", "chat-template-roles", "literouter-memory-notice", "literouter-reasoning-cap"] as const;
export type ErrorSpelling = (typeof ERROR_SPELLINGS)[number];

/** The rerank body a server takes: `score-params` = vLLM's (a side with an image is a `{ content: [...] }` score param,
 *  and an instruction rides for an instruction-aware model); `text-query-image-documents` = a string query, each document
 *  a string or `{ text, image }`, no instruction field: OpenRouter's, NanoGPT's text-only one and llama.cpp's Jina form.
 *  A server with no stated body is not sent one: rerank on it reads `requirement-unmet`. */
export const RERANK_REQUESTS = ["score-params", "text-query-image-documents"] as const;
export type RerankRequestShape = (typeof RERANK_REQUESTS)[number];
/** Each rerank body by name, the one spelling a site outside this file imports (`orb/vocabulary-literal`). */
export const RERANK_REQUEST = {
  scoreParams: "score-params",
  textQueryImageDocuments: "text-query-image-documents",
} as const satisfies MemberMap<RerankRequestShape>;

/** The route that embeds an image: `vllm-messages` = vLLM's chat-shaped embeddings body, one `messages` array per
 *  input; `embedding-items` = the OpenAI embeddings `input` array, one item per request, in the item form the model's
 *  embedding capability states (`imageItem`). */
export const IMAGE_EMBED_APIS = ["vllm-messages", "embedding-items"] as const;
export type ImageEmbedApi = (typeof IMAGE_EMBED_APIS)[number];

/** How a router takes its routing fields on this route: `openrouter-provider` = OpenRouter's sticky session key
 *  (`session_id`) beside its `provider` block. */
export const UPSTREAM_ROUTINGS = ["openrouter-provider"] as const;
export type UpstreamRouting = (typeof UPSTREAM_ROUTINGS)[number];

/** A server's native chat route, sent instead of `/v1/chat/completions` (D310). `ollama` = `POST /api/chat`,
 *  which takes `options.num_ctx` and the samplers the OpenAI route drops; `none` = `/v1`, the override that
 *  turns a provider row's native route off. Embeddings stay on `/v1`. */
export const NATIVE_CHAT_APIS = ["ollama", "none"] as const;
export type NativeChatApi = (typeof NATIVE_CHAT_APIS)[number];

export interface NativeChatDef {
  /** The route sends the window the model runs (`options.num_ctx`), so the server's own default never cuts it; a route
   *  that sends none runs the window the server reads for the model. */
  readonly sendsWindow: boolean;
  /** The route takes the server's own thinking switch (`think`), a level or an on/off. */
  readonly takesThink: boolean;
}

/** What each native chat route does that the `/v1` route does not. The transport that speaks it is
 *  `NATIVE_CHAT_TRANSPORTS` in `packages/inference/src/backends/openai-compat/model.ts`. */
export const NATIVE_CHAT_DEFS: Readonly<Record<NativeChatApi, NativeChatDef>> = {
  ollama: { sendsWindow: true, takesThink: true },
  none: { sendsWindow: false, takesThink: false },
};

/** The `/responses` route's reasoning-stream spelling. `summary` (absent ⇒ this) = the OpenAI summary events
 *  the SDK folds into reasoning parts; `text` = raw `response.reasoning_text.delta` frames, which the SDK's
 *  chunk union silently DROPS as unknown chunks — the runner then rewrites them onto the summary spelling at
 *  the fetch seam (`responses-dialect.ts`; DeepSeek streams reasoning as
 *  `reasoning_text.delta/done` and no summary events arrive at all). */
export const RESPONSES_REASONING_STREAMS = ["summary", "text"] as const;

/** The most side-generation items a connection runs at once. An agent-sdk item is its own Claude subprocess, so the
 *  bound holds on every wire rather than per backend. */
export const SUMMARIZE_CONCURRENCY_MAX = 32;

/** A declared request path: `/`-led segments of plain path characters, so the URL built from it, joined to the base URL
 *  or resolved against it, stays on the base URL's origin. No empty segment (`//host` is another host), no `.` or `..`
 *  segment, and no backslash, `@`, `%`, query, space or control character (the URL parser reads a backslash as `/` and
 *  drops a tab or newline). */
const DECLARED_PATH_RE = /^(?:\/(?!\.{1,2}(?:\/|$))[\w\-.~!$&'()*+,;=:]+)+\/?$/u;

/** A request path the features parse admitted: only {@link declaredPathSchema} mints one, so a resolved feature set
 *  cannot hold a path no parse has seen. */
export type DeclaredPath = Branded<"DeclaredPath">;

// SECURITY: every declared path rides the row's key, so a path the parse admits never names another host, whether a
// backend joins it to the base URL as a string or resolves it against the base URL. The brand is the guarantee: a
// resolved feature set holds only paths this parse minted, so no backend checks the origin again.
export const declaredPathSchema: z.ZodType<DeclaredPath, string> = z
  .string()
  .regex(DECLARED_PATH_RE, "a declared path is a plain path such as /v1/me, with no host")
  .pipe(brandedId("DeclaredPath"));

/** How a parsing file upload reads a document ({@link documentUploadSchema}): text only, or text with its figures. */
export const DOCUMENT_PARSE_PURPOSES = ["text_recognition", "rich_layout_recognition"] as const;

/** A server's document upload: the multipart `POST` a document is parsed by, the purpose it is sent with, and the price
 *  the server charges per parsed page at upload. The reply is a file object whose `id` a chat part references. */
const documentUploadSchema = z.strictObject({
  /** A plain path from the base URL's ORIGIN; the upload carries the key, so the same origin rule as `keyCheckPath`. */
  path: declaredPathSchema,
  purpose: z.enum(DOCUMENT_PARSE_PURPOSES),
  usdPerPage: z.number().nonnegative(),
});
export type DocumentUpload = z.infer<typeof documentUploadSchema>;

/** The SERVER-level block: what describes the server itself, one copy on the row because every route of one
 *  server shares it. These leaves also set the catalog mirror key, so they cannot differ per route. */
export const serverFeaturesSchema = z
  .object({
    /** The native model-info API this server's facts read beside its list ({@link MODEL_INFO_APIS}). */
    modelInfoApi: z.enum(MODEL_INFO_APIS).optional(),
    /** The model list this server's facts read ({@link CATALOG_READERS}); absent, the one its routes' wires imply
     *  (`catalogReaderOf`). */
    catalogReader: z.enum(CATALOG_READERS).optional(),
    /** The protocol this server's diagnostics speak ({@link SERVER_DIAGNOSTICS}); absent, the one its routes' wires
     *  imply (`diagnosticsOf`). A row whose routes speak two states it, or its diagnostics refuse. */
    diagnostics: z.enum(SERVER_DIAGNOSTICS).optional(),
    /** Probe the connection's server for a known local server (KoboldCpp, llama.cpp, Ollama) and read the
     *  matching built-in row's features and model-info API in place of this row's. A declared `modelInfoApi`
     *  skips the probe; the connection's identity and credential stay this row's. */
    detectServer: z.boolean().optional(),
    /** The server states its own turn rules: a connection's declaration is the only source of its turn cells, and a
     *  shipped row for the model suggests a value without applying it, because a proxy may handle a vendor model's turns
     *  differently from the vendor's own API. Absent ⇒ true for an authored endpoint row (it names no server), false
     *  for a shipped one, whose measured and curated cells describe the server it names. */
    declaredTurns: z.boolean().optional(),
    /** The key check's read, a path from the base URL's ORIGIN, for a service whose models list answers without a key;
     *  absent ⇒ the models list under the base URL. A plain path only ({@link DECLARED_PATH_RE}), because the read
     *  carries the key. Any row may declare one (a server behind a proxy whose list needs no key); this parse and the
     *  read's own origin check keep the key on the row's base URL origin. */
    keyCheckPath: declaredPathSchema.optional(),
    /** The service answers 403 for refusals that say nothing about the key (a model the plan lacks, a cooldown),
     *  so a 403 is a refusal shown in the service's words unless its body's structured `error.code` names the key
     *  (`invalid_api_key`, `missing_api_key`). Absent ⇒ every 403 judges the key. */
    forbiddenIsNotCredentialVerdict: z.boolean().optional(),
    /** A rerank endpoint path relative to `baseUrl` (vLLM `/rerank`); absent ⇒ the wire serves no rerank. */
    rerankPath: declaredPathSchema.optional(),
    /** The rerank body this server takes ({@link RERANK_REQUESTS}); absent on a wire that posts a plain rerank body, the
     *  route cannot rerank ({@link wireRequirementGaps}). */
    rerankRequest: z.enum(RERANK_REQUESTS).optional(),
    /** The sleep/wake pair a server exposes (vLLM `/is_sleeping` + `/wake_up`), at the server root. Set ⇒ a sleeping
     *  server reads AVAILABLE and is woken before the request; unset ⇒ sleeping IS down. */
    sleep: z
      .object({
        isSleepingPath: declaredPathSchema,
        wakePath: declaredPathSchema,
        /** The key of the check's JSON reply that reads `true` while the server sleeps. Absent ⇒ {@link DEFAULT_SLEEPING_KEY},
         *  the key vLLM answers under. */
        sleepingKey: z.string().min(1).optional(),
      })
      .strip()
      .optional(),
    /** Fan-out caps, one per surface that takes a `concurrency` dep; absent ⇒ {@link WIRE_DEFAULT_FEATURES}. NO env key. */
    concurrency: z
      .object({
        embed: z.int().positive().optional(),
        imageEmbed: z.int().positive().optional(),
        summarize: z.int().positive().max(SUMMARIZE_CONCURRENCY_MAX).optional(),
      })
      .strip()
      .optional(),
    /** The per-POST token ceiling + derived deadline on embed: item-count batching alone let a 128-item
     *  POST reach ~1M tokens and head-of-line-block every other caller. Server-specific, so a feature. A vendor that
     *  states a per-request token cap and no throughput states the ceiling alone; the POST then keeps its base deadline. */
    embedBatch: z.object({ maxTokens: z.int().positive(), floorTokensPerSec: z.number().positive().optional() }).strip().optional(),
    /** The row's request deadline: the wall deadline of each task request (the embed POST's deadline base, an image
     *  embed, a rerank, a tokenize and an image generation), and the idle ceiling (the longest a turn may go without a
     *  received chunk) of every HTTP chat turn and of an agent-sdk side-generation turn. A short chat idle window set
     *  here therefore also caps an image generation's whole wait. Absent, each task keeps its own default. */
    requestTimeoutMs: z.int().positive().optional(),
    /** How this server takes a complete-response replay ({@link RESPONSE_REPLAYS}); absent ⇒ it takes none. */
    responseReplay: z.enum(RESPONSE_REPLAYS).optional(),
    /** The account-credit read, a plain path from the base URL's ORIGIN (OpenRouter `/api/v1/credits`); absent ⇒ the
     *  server states no credit read. */
    creditsPath: declaredPathSchema.optional(),
    /** The body shape the credit read answers with ({@link CREDITS_REPLIES}); absent ⇒ the path is not read. */
    creditsReply: z.enum(CREDITS_REPLIES).optional(),
    /** The error spellings this server answers with ({@link ERROR_SPELLINGS}); absent ⇒ none is read. */
    errorSpellings: z.array(z.enum(ERROR_SPELLINGS)).readonly().optional(),
    /** How this server echoes its upstream body on request ({@link ECHO_SPELLINGS}); absent ⇒ it echoes none. */
    upstreamEcho: z.enum(UPSTREAM_ECHOES).optional(),
    /** The route an image embeds through ({@link IMAGE_EMBED_APIS}); absent ⇒ the server embeds no image. */
    imageEmbedApi: z.enum(IMAGE_EMBED_APIS).optional(),
    /** The server reads a document only by the id its file upload returns; absent ⇒ a document rides inline. */
    documentUpload: documentUploadSchema.optional(),
  })
  .strip();
export type ServerFeatures = z.infer<typeof serverFeaturesSchema>;

/** The API-level block: how ONE route spells its request body and stream. A row may carry several routes (a vLLM
 *  server answers `/chat/completions` and `/responses` alike), and these leaves differ between them while the
 *  server does not. */
export const apiFeaturesSchema = z
  .object({
    prefill: z.enum(PREFILL_MODES).optional(),
    strictJson: z.enum(STRICT_JSON_MODES).optional(),
    /** The JSON-Schema vocabulary this endpoint's grammar compiles (`wire-subset.ts`); absent ⇒ the wire's default
     *  ({@link PROTOCOL_DEFAULT_FEATURES}). */
    structuredMode: z.enum(WIRE_SCHEMA_MODES).optional(),
    effort: z.enum(EFFORT_SPELLINGS).optional(),
    outputCapField: z.enum(OUTPUT_CAP_FIELDS).optional(),
    images: z.enum(IMAGE_ARMS).optional(),
    nativeChat: z.enum(NATIVE_CHAT_APIS).optional(),
    /** The tokenize endpoint this route answers, which turns a word-keyed logit bias into token ids and shows the
     *  editor what a word maps to ({@link TOKENIZE_APIS}); absent ⇒ word keys cannot ride on this route. Per route,
     *  not per server: a server that speaks two protocols spells its tokenize endpoint on the one whose body carries
     *  the bias, and a route with none must not inherit another's. */
    tokenizeApi: z.enum(TOKENIZE_APIS).optional(),
    /** The `/responses` reasoning-stream event spelling; absent ⇒ `summary` (the SDK-native fold). See
     *  {@link RESPONSES_REASONING_STREAMS}. */
    responsesReasoningStream: z.enum(RESPONSES_REASONING_STREAMS).optional(),
    /** The measured vLLM interlock: a CONTENT prefill with thinking on ⇒ an empty reply, so
     *  the transport strips the thinking toggle on a prefill turn with `reasoning_dropped_for_prefill`. A row
     *  that leaves it unset gets the raw behaviour — the honest default for an unmeasured server. */
    prefillSuppressesThinking: z.boolean().optional(),
    /** The stream-delta field(s) the server puts reasoning in, read IN ORDER. vLLM ships
     *  `["reasoning", "reasoning_content"]`: a `reasoning_content`-only read silently drops every reasoning
     *  token, so both names are read. Applied by the transport's chunk reshaper. */
    reasoningKeys: z.array(z.string().min(1)).optional(),
    /** A generic effort level rides this server's effort field verbatim, including our `max`: the wire's own
     *  vocabulary spells that word (`reasoning_effort: "max"`; DeepSeek's `/models`
     *  `effort.supported_levels` names `max` and the field accepts it). Absent ⇒ the V4 mapping holds and our
     *  `max` rides as the wire's `xhigh`. */
    effortMaxLiteral: z.boolean().optional(),
    /** The service tier word this server reports when its standard price applies (OpenAI's `default`, Anthropic's and Gemini's `standard`). A curated price
     *  is that tier's, so a turn served on another tier warns that its cost is recorded at the standard rate. Absent ⇒
     *  the server bills the tier it was asked for at a price it reports or prices itself, and no tier warns. */
    serviceTierStandard: z.string().min(1).optional(),
    /** The key a sampler rides under on this server, where it differs from `DEFAULT_SAMPLER_KEYS` (llama.cpp
     *  reads `repeat_penalty`; KoboldCpp reads `typical`, `nsigma`, `rep_pen_range`, and on its OpenAI route
     *  only `mirostat_mode`). Folds key by key. */
    samplerKeys: z.partialRecord(z.enum(SAMPLER_KNOBS), z.string().min(1)).optional(),
    /** Further keys a sampler also rides under, on a server that reads several spellings and keeps the largest:
     *  KoboldCpp's chat route takes the repetition penalty as the maximum of `rep_pen`, `repeat_penalty` and
     *  `repetition_penalty`, each missing one counting as 1, so a value below 1 holds only when all three carry it
     *  (koboldcpp.py transform_genparams). A key the user's own body sets stands alone. */
    samplerAliases: z.partialRecord(z.enum(SAMPLER_KNOBS), z.array(z.string().min(1)).min(1)).optional(),
    /** The sampler-order vocabulary this server reads ({@link SAMPLER_ORDER_TOKENS}). */
    samplerOrderSpelling: z.enum(SAMPLER_ORDER_SPELLINGS).optional(),
    /** How the phrase ban rides ({@link BANNED_STRINGS_SPELLINGS}); absent ⇒ `list`. */
    bannedStringsSpelling: z.enum(BANNED_STRINGS_SPELLINGS).optional(),
    /** The envelope the extended samplers ride in ({@link SAMPLER_ENVELOPE_SPELLINGS}); absent ⇒ they ride the body top level. */
    samplerEnvelope: z.enum(SAMPLER_ENVELOPES).optional(),
    /** The server is an antislop proxy: banned phrases ride whole as its top-level list, which it enforces by rewinding,
     *  and the preset's slop list and strength ride beside them ({@link ANTISLOP_FIELDS}). */
    antislop: z.boolean().optional(),
    /** Orbweaver runs its own phrase ban on this server (D358): it holds the reply back, cuts a listed phrase and asks
     *  again from the prefix with the phrase's first token biased for one step. Absent ⇒ off; the phrases go to the
     *  server's own ban. */
    phraseBan: z.boolean().optional(),
    /** The template-level thinking switch a turn sends, off or on ({@link THINKING_OFF_SPELLINGS}); absent ⇒ none. */
    thinkingOff: z.enum(THINKING_OFF_SPELLINGS).optional(),
    /** The body field a reasoning token budget rides under ({@link REASONING_BUDGET_FIELDS}). */
    reasoningBudgetField: z.enum(REASONING_BUDGET_FIELDS).optional(),
    /** Feeds the `estimated` cost arm when the wire reports no usage cost. */
    pricing: tokenPricingSchema.optional(),
    /** The route's tool schema has a slot for a tool's input examples (Anthropic's `input_examples`); absent ⇒ the
     *  examples ride in the tool's description. */
    toolInputExamples: z.boolean().optional(),
    /** How this route takes an upstream preference ({@link UPSTREAM_ROUTINGS}); absent ⇒ no upstream is chosen. */
    upstreamRouting: z.enum(UPSTREAM_ROUTINGS).optional(),
    /** Whether a stamped continuation rides beside the caller's tools ({@link PREFILL_WITH_TOOLS}). */
    prefillWithTools: z.enum(PREFILL_WITH_TOOLS).optional(),
    /** Which request field carries reasoning ({@link REASONING_CHANNELS}). */
    reasoningChannel: z.enum(REASONING_CHANNELS).optional(),
    /** Where the samplers ride ({@link SAMPLER_CARRIAGES}). */
    samplerCarriage: z.enum(SAMPLER_CARRIAGES).optional(),
    /** What a one-call-at-a-time request does here ({@link PARALLEL_TOOL_CONTROLS}). */
    parallelToolControl: z.enum(PARALLEL_TOOL_CONTROLS).optional(),
    /** The native schema carrier ({@link STRUCTURED_CARRIERS}). */
    structuredCarrier: z.enum(STRUCTURED_CARRIERS).optional(),
    /** How the caller's tools ride ({@link TOOL_CARRIAGES}). */
    toolCarriage: z.enum(TOOL_CARRIAGES).optional(),
    /** How a prior turn's reasoning items ride back ({@link REASONING_ITEM_REPLAYS}). */
    reasoningItemReplay: z.enum(REASONING_ITEM_REPLAYS).optional(),
    /** How a prior turn's provider-executed tool items ride back ({@link PROVIDER_ITEM_REPLAYS}). */
    providerItemReplay: z.enum(PROVIDER_ITEM_REPLAYS).optional(),
    /** The SDK grows the output cap by a manual thinking budget itself, so the funnel must not add it too. */
    thinkingBudgetAddsToCap: z.boolean().optional(),
    /** The body must state an output cap, and the route's stated ceiling is sent when the intent states none. */
    outputCapRequired: z.boolean().optional(),
    /** The request has a verbosity field, so a stated level can ride; a route without one drops it by name. Stating it
     *  `true` on a wire whose request spells no such field states nothing: the fold keeps it off there. */
    verbosityField: z.boolean().optional(),
    /** The connection's `extras` merge over the computed body; off where the transport merges none. */
    mergesExtras: z.boolean().optional(),
    /** The route sends the middle-out context-compression plugin. */
    contextCompression: z.boolean().optional(),
    /** The forced tool-choice forms this route carries ({@link TOOL_CHOICE_FORMS}); absent ⇒ what the server's own
     *  catalog reader states, else every form. */
    toolChoiceForms: z.array(z.enum(TOOL_CHOICE_FORMS)).optional(),
    /** The reasoning fields an `anthropic-thinking` route hands its model ({@link THINKING_READS}); absent ⇒ every one. */
    thinkingReads: z.array(z.enum(THINKING_READS)).optional(),
    /** Manual extended thinking refuses a forced tool choice on this route. */
    forcedToolRefusedByManualThinking: z.boolean().optional(),
    /** A forced tool choice (`required` or a named tool) holds only on a turn that does not reason: under reasoning the
     *  route refuses or ignores it (DeepSeek's chat route answers 200 and the model replies in text). */
    forcedToolNeedsReasoningOff: z.boolean().optional(),
    /** A native prefill refuses a native schema carrier on this route. */
    nativeFormatRefusedByPrefill: z.boolean().optional(),
    /** A native prefill refuses thinking on this route. */
    prefillRefusedWhileThinking: z.boolean().optional(),
    /** The vocabulary image requests are spelled in ({@link IMAGE_SPELLINGS}). */
    imageSpelling: z.enum(IMAGE_SPELLINGS).optional(),
    /** Ollama's native route: how long the model stays loaded after a turn, as Ollama's duration string
     *  (`"30m"`, `"-1m"` = until the server stops). Absent ⇒ the server's default. */
    keepAlive: z.string().min(1).optional(),
    /** Ollama's native route: the prompt batch size (`options.num_batch`); a change reloads the model. */
    numBatch: z.int().positive().optional(),
    /** The route serves only the models the server's list marks served on its api. A model the list does not mark, or
     *  any model while the list is unread, never takes this route: the server answers another model through a lossy
     *  translation, or not at all. */
    listGated: z.boolean().optional(),
  })
  .strip();
export type ApiFeatures = z.infer<typeof apiFeaturesSchema>;

/** The FOLDED block every backend reads: the server-level leaves and the selected route's api-level leaves,
 *  one flat document (`foldFeatures` merges the layers). A row stores the two levels apart; a `Resolved`
 *  carries this shape, so no transport has to know which level a knob came from. */
export const endpointFeaturesSchema = serverFeaturesSchema.extend(apiFeaturesSchema.shape).strip();
export type EndpointFeatures = z.infer<typeof endpointFeaturesSchema>;

/** Features after {@link foldFeatures}: every fan-out cap carries a value, because the fold starts from the wire's. */
export type FoldedFeatures = EndpointFeatures & { readonly concurrency: FoldedConcurrency };
type FoldedConcurrency = {
  readonly [K in keyof NonNullable<EndpointFeatures["concurrency"]>]-?: Exclude<NonNullable<EndpointFeatures["concurrency"]>[K], undefined>;
};

/** The wire's own defaults — what a row that says nothing gets. */
export const WIRE_DEFAULT_FEATURES: FoldedFeatures = {
  concurrency: { embed: 4, imageEmbed: 4, summarize: 8 },
};

/** Fold `wire default ← provider row ← connection.declared` field-wise: the connection's server is the
 *  truth, then the provider's shipped defaults, then the wire's. Field-wise means a row that sets only
 *  `prefill` keeps the provider's `sleep`; `samplerKeys` folds key by key, so overriding one spelling keeps the
 *  row's others. */
export function foldFeatures(...layers: readonly (EndpointFeatures | undefined)[]): FoldedFeatures {
  let folded: FoldedFeatures = { ...WIRE_DEFAULT_FEATURES };
  for (const layer of layers) {
    if (layer !== undefined) {
      // An empty map states nothing, so a fold where no layer names one keeps the key absent.
      const samplerKeys = { ...folded.samplerKeys, ...layer.samplerKeys };
      const stated = layer.concurrency;
      folded = {
        ...folded,
        ...layer,
        concurrency: {
          embed: stated?.embed ?? folded.concurrency.embed,
          imageEmbed: stated?.imageEmbed ?? folded.concurrency.imageEmbed,
          summarize: stated?.summarize ?? folded.concurrency.summarize,
        },
        ...(Object.keys(samplerKeys).length > 0 ? { samplerKeys } : {}),
      };
    }
  }
  return folded;
}

/** The route features a planner reads that always carry a value once folded: the protocol default states each one, so a
 *  row, a detected server or a connection may state none. */
const DEFAULTED_ROUTE_FEATURES = [
  "prefill",
  "prefillWithTools",
  "strictJson",
  "structuredMode",
  "effort",
  "effortMaxLiteral",
  "thinkingOff",
  "nativeChat",
  "prefillSuppressesThinking",
  "bannedStringsSpelling",
  "antislop",
  "reasoningChannel",
  "samplerCarriage",
  "parallelToolControl",
  "structuredCarrier",
  "toolCarriage",
  "reasoningItemReplay",
  "providerItemReplay",
  "thinkingBudgetAddsToCap",
  "outputCapRequired",
  "verbosityField",
  "mergesExtras",
  "contextCompression",
  "forcedToolRefusedByManualThinking",
  "forcedToolNeedsReasoningOff",
  "nativeFormatRefusedByPrefill",
  "prefillRefusedWhileThinking",
  "toolInputExamples",
  "imageSpelling",
] as const satisfies readonly (keyof ApiFeatures)[];
type DefaultedRouteFeature = (typeof DEFAULTED_ROUTE_FEATURES)[number];

/** The route features a planner reads whose vocabulary has no "none" member, so `undefined` is the value that states
 *  none (no budget field, no tokenize endpoint, no envelope), or for the two route limits (`toolChoiceForms`,
 *  `thinkingReads`) that the route narrows nothing. The key is still required, so the protocol default names every one. */
const NONE_STATING_ROUTE_FEATURES = [
  "reasoningBudgetField",
  "tokenizeApi",
  "samplerOrderSpelling",
  "samplerEnvelope",
  "samplerKeys",
  "samplerAliases",
  "upstreamRouting",
  "images",
  "toolChoiceForms",
  "thinkingReads",
] as const satisfies readonly (keyof ApiFeatures)[];
type NoneStatingRouteFeature = (typeof NONE_STATING_ROUTE_FEATURES)[number];

/** What the protocol default states for one route: every feature a planner reads. A new planner-read feature fails
 *  `tsc` in {@link PROTOCOL_DEFAULT_FEATURES} until every api states it. */
export type RouteFeatureDefaults = { readonly [K in DefaultedRouteFeature]-?: Exclude<ApiFeatures[K], undefined> } & {
  readonly [K in NoneStatingRouteFeature]-?: ApiFeatures[K];
};

/** The folded features of one resolved route: what every planner and backend reads. Each planner-read feature is
 *  required, folded `declared > detected > row route > row > protocol default` ({@link foldRouteFeatures}), and so is
 *  each fan-out cap. */
export type ResolvedRouteFeatures = FoldedFeatures & RouteFeatureDefaults;

/** The three facts of a protocol's own wire that its defaults state. */
function wireFactsOf(api: ChatApi): Pick<RouteFeatureDefaults, "thinkingBudgetAddsToCap" | "outputCapRequired" | "verbosityField"> {
  const wire = WIRE_OF_API[api];
  return {
    thinkingBudgetAddsToCap: WIRE_ADDS_THINKING_BUDGET[wire],
    outputCapRequired: WIRE_REQUIRES_OUTPUT_CAP[wire],
    verbosityField: WIRE_HAS_VERBOSITY_FIELD[wire],
  };
}

/** The features shared by every route that sends an OpenAI-shaped body. `prefillWithTools: refused`: a stamped
 *  continuation (vLLM's `continue_final_message`) makes the template continue the assistant message, so the model cannot
 *  open a tool call in it; a server measured to do both states `honored`. */
const OPENAI_SHAPED_DEFAULTS = {
  prefillWithTools: "refused",
  strictJson: "declared-only",
  structuredMode: "hosted-common",
  effort: "none",
  effortMaxLiteral: false,
  thinkingOff: "none",
  nativeChat: "none",
  prefillSuppressesThinking: false,
  bannedStringsSpelling: "list",
  antislop: false,
  reasoningChannel: "effort-word",
  parallelToolControl: "field-where-honoured",
  structuredCarrier: "compiled",
  toolCarriage: "array",
  // The servers that speak these protocols differ: only a vendor that encrypts its items states `encrypted-content`.
  reasoningItemReplay: "none",
  // A Responses input with nothing stored on the vendor's side has no way to name a server tool's item, and a
  // Chat Completions body has no slot for one.
  providerItemReplay: "none",
  ...wireFactsOf("chat-completions"),
  mergesExtras: true,
  contextCompression: false,
  forcedToolRefusedByManualThinking: false,
  forcedToolNeedsReasoningOff: false,
  nativeFormatRefusedByPrefill: false,
  prefillRefusedWhileThinking: false,
  toolInputExamples: false,
  imageSpelling: "openai",
  reasoningBudgetField: undefined,
  tokenizeApi: undefined,
  samplerOrderSpelling: undefined,
  samplerEnvelope: undefined,
  samplerKeys: undefined,
  samplerAliases: undefined,
  upstreamRouting: undefined,
  images: undefined,
  toolChoiceForms: undefined,
  thinkingReads: undefined,
} as const satisfies Omit<RouteFeatureDefaults, "prefill" | "samplerCarriage">;

/** The Messages API's own rules, which hold for the vendor and are the fallback for any server speaking it: manual
 *  thinking refuses a forced tool choice, a prefill refuses JSON outputs and thinking
 *  (https://platform.claude.com/docs/en/build-with-claude/thinking, "Response prefill and forced tool use"), and
 *  `temperature` and `top_p` are one or the other. A server on the protocol that does not enforce them states `false`,
 *  or for the sampler pair the plain `options-with-top-k-without-penalties` carriage. */
const ANTHROPIC_SHAPED_DEFAULTS = {
  ...OPENAI_SHAPED_DEFAULTS,
  prefill: "native",
  prefillWithTools: "honored",
  structuredMode: "anthropic-format",
  reasoningChannel: "anthropic-thinking",
  samplerCarriage: "options-with-top-k-without-penalties-exclusive-top-p",
  parallelToolControl: "field",
  providerItemReplay: "verbatim",
  forcedToolRefusedByManualThinking: true,
  forcedToolNeedsReasoningOff: false,
  nativeFormatRefusedByPrefill: true,
  prefillRefusedWhileThinking: true,
  ...wireFactsOf("anthropic-messages"),
} as const satisfies RouteFeatureDefaults;

/** The fallback each chat protocol gives a route that states nothing: the fold's lowest layer, under every route
 *  feature. A fact that can differ between two servers on one protocol is stated by the route; this table holds only
 *  the protocol's own behaviour. No planner reads it: a planner reads the folded features. */
export const PROTOCOL_DEFAULT_FEATURES: { readonly [A in ChatApi]: RouteFeatureDefaults } = {
  "chat-completions": { ...OPENAI_SHAPED_DEFAULTS, prefill: "none", samplerCarriage: "body" },
  // The Responses body has no field that continues a trailing assistant item (`docs/law/deepseek-api-surface.md`), and
  // `@ai-sdk/openai`'s responses request carries only `temperature` and `top_p` among the samplers. Its effort is the
  // protocol's own `reasoning.effort` member, so a route that states nothing still spells it.
  responses: { ...OPENAI_SHAPED_DEFAULTS, prefill: "uncarried", samplerCarriage: "options-temperature-top-p", effort: "reasoning_effort" },
  "anthropic-messages": ANTHROPIC_SHAPED_DEFAULTS,
  // Gemini continues a trailing model turn and calls functions in parallel with no switch to turn it off.
  "google-generative-ai": {
    ...OPENAI_SHAPED_DEFAULTS,
    prefill: "native",
    prefillWithTools: "honored",
    structuredMode: "gemini-schema",
    reasoningChannel: "google-thinking-config",
    samplerCarriage: "options-with-top-k",
    parallelToolControl: "parallel-only",
    providerItemReplay: "verbatim",
    ...wireFactsOf("google-generative-ai"),
  },
  // The SDK owns the prompt and mounts tools as a server it drives, validates `outputFormat` itself, and exposes no
  // sampler or parallel-tool control.
  "agent-sdk": {
    ...ANTHROPIC_SHAPED_DEFAULTS,
    prefill: "sdk-frames",
    reasoningChannel: "agent-sdk-thinking",
    samplerCarriage: "none",
    parallelToolControl: "none",
    structuredCarrier: "validated",
    toolCarriage: "mcp-server",
    // The SDK owns the prompt, so no stored item is ours to send.
    providerItemReplay: "none",
    forcedToolRefusedByManualThinking: false,
    forcedToolNeedsReasoningOff: false,
    nativeFormatRefusedByPrefill: false,
    prefillRefusedWhileThinking: false,
    ...wireFactsOf("agent-sdk"),
  },
};

/** The fallback for a route with no chat api (an embedding or rerank route): it composes no turn, so it carries
 *  nothing a turn would read. */
const NON_CHAT_ROUTE_DEFAULTS: RouteFeatureDefaults = {
  ...OPENAI_SHAPED_DEFAULTS,
  prefill: "none",
  samplerCarriage: "none",
  parallelToolControl: "none",
  structuredCarrier: "none",
  toolCarriage: "none",
};

function statedOr<T>(stated: T | undefined, fallback: T): T {
  return stated ?? fallback;
}

/** Fold one route's features: the protocol default of `api` under {@link foldFeatures}' layers, so every
 *  planner-read feature carries a value whatever the row, the detected server and the connection stated. */
export function foldRouteFeatures(api: ChatApi | null, ...layers: readonly (EndpointFeatures | undefined)[]): ResolvedRouteFeatures {
  const base = api === null ? NON_CHAT_ROUTE_DEFAULTS : PROTOCOL_DEFAULT_FEATURES[api];
  const folded = foldFeatures(...layers);
  return {
    ...folded,
    prefill: statedOr(folded.prefill, base.prefill),
    prefillWithTools: statedOr(folded.prefillWithTools, base.prefillWithTools),
    strictJson: statedOr(folded.strictJson, base.strictJson),
    structuredMode: statedOr(folded.structuredMode, base.structuredMode),
    effort: statedOr(folded.effort, base.effort),
    effortMaxLiteral: statedOr(folded.effortMaxLiteral, base.effortMaxLiteral),
    thinkingOff: statedOr(folded.thinkingOff, base.thinkingOff),
    nativeChat: statedOr(folded.nativeChat, base.nativeChat),
    prefillSuppressesThinking: statedOr(folded.prefillSuppressesThinking, base.prefillSuppressesThinking),
    bannedStringsSpelling: statedOr(folded.bannedStringsSpelling, base.bannedStringsSpelling),
    antislop: statedOr(folded.antislop, base.antislop),
    reasoningChannel: statedOr(folded.reasoningChannel, base.reasoningChannel),
    samplerCarriage: statedOr(folded.samplerCarriage, base.samplerCarriage),
    parallelToolControl: statedOr(folded.parallelToolControl, base.parallelToolControl),
    structuredCarrier: statedOr(folded.structuredCarrier, base.structuredCarrier),
    toolCarriage: statedOr(folded.toolCarriage, base.toolCarriage),
    reasoningItemReplay: statedOr(folded.reasoningItemReplay, base.reasoningItemReplay),
    providerItemReplay: statedOr(folded.providerItemReplay, base.providerItemReplay),
    thinkingBudgetAddsToCap: statedOr(folded.thinkingBudgetAddsToCap, base.thinkingBudgetAddsToCap),
    outputCapRequired: statedOr(folded.outputCapRequired, base.outputCapRequired),
    // The protocol default is the wire's own channel (`WIRE_HAS_VERBOSITY_FIELD`): a declaration can turn the field off
    // on a wire that spells one, never on where the request has no field to carry the level.
    verbosityField: base.verbosityField && statedOr(folded.verbosityField, base.verbosityField),
    mergesExtras: statedOr(folded.mergesExtras, base.mergesExtras),
    contextCompression: statedOr(folded.contextCompression, base.contextCompression),
    forcedToolRefusedByManualThinking: statedOr(folded.forcedToolRefusedByManualThinking, base.forcedToolRefusedByManualThinking),
    forcedToolNeedsReasoningOff: statedOr(folded.forcedToolNeedsReasoningOff, base.forcedToolNeedsReasoningOff),
    nativeFormatRefusedByPrefill: statedOr(folded.nativeFormatRefusedByPrefill, base.nativeFormatRefusedByPrefill),
    prefillRefusedWhileThinking: statedOr(folded.prefillRefusedWhileThinking, base.prefillRefusedWhileThinking),
    toolInputExamples: statedOr(folded.toolInputExamples, base.toolInputExamples),
    imageSpelling: statedOr(folded.imageSpelling, base.imageSpelling),
    reasoningBudgetField: statedOr(folded.reasoningBudgetField, base.reasoningBudgetField),
    tokenizeApi: statedOr(folded.tokenizeApi, base.tokenizeApi),
    samplerOrderSpelling: statedOr(folded.samplerOrderSpelling, base.samplerOrderSpelling),
    samplerEnvelope: statedOr(folded.samplerEnvelope, base.samplerEnvelope),
    samplerKeys: statedOr(folded.samplerKeys, base.samplerKeys),
    samplerAliases: statedOr(folded.samplerAliases, base.samplerAliases),
    upstreamRouting: statedOr(folded.upstreamRouting, base.upstreamRouting),
    images: statedOr(folded.images, base.images),
    toolChoiceForms: statedOr(folded.toolChoiceForms, base.toolChoiceForms),
    thinkingReads: statedOr(folded.thinkingReads, base.thinkingReads),
  };
}

// The request-body keys the wire owns on every endpoint we build the body for: a key here in a connection's `extras` is
//  dropped with `custom_parameters_ignored{key}`, never merged (D311). Each key has its failure written down:
//    `truncate_prompt_tokens` / `truncation_side` — the engine-side truncation hangs unboundedly, so the app clamps
//      the prompt client-side instead.
//    `stream` / `stream_options` — the stream reducer's contract with the wire.
//    `model` — the resolved connection's identity (window math, cost attribution, the catalog).
//    `messages` — the assembled history.
//    `continue_final_message` / `add_generation_prompt` — the prefill pair: a stray value folds the next turn
//      into the previous message or 400s outright; under `features.prefill` the wire owns them.
const BELT_OWNED_BODY_KEYS = [
  "truncate_prompt_tokens",
  "truncation_side",
  "stream",
  "stream_options",
  "model",
  "messages",
  "continue_final_message",
  "add_generation_prompt",
] as const;
export type BeltOwnedBodyKey = (typeof BELT_OWNED_BODY_KEYS)[number];

const BELT_OWNED_BODY_KEY_SET: ReadonlySet<string> = new Set<string>(BELT_OWNED_BODY_KEYS);

export function isBeltOwnedBodyKey(key: string): key is BeltOwnedBodyKey {
  return BELT_OWNED_BODY_KEY_SET.has(key);
}
