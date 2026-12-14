// Curated capability rows — openai. Re-parsed at load through `capabilityOverrideSchema`, the schema plugin and admin rows use.
// File order is composition order: a later row refines an earlier one.

import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { OpenAiModelKey } from "../models/openai.ts";
import { OPENAI_SPELLING, openAiIds, openAiIdsOf } from "../models/openai.ts";
import { OPENAI_TEMPERATURE, PENALTY, PROBABILITY } from "../ranges.ts";
import type { ShippedRowInput } from "../rows.ts";

// Every pattern here is tested against the model key (`packages/inference/src/identity/model-key.ts`), so a dated snapshot reads its
// generation's rows and no row spells a date. A closed id set reads the model table (`../models/openai.ts`), where a
// new model is one key that states every fact.
// The OpenAI fact matrix's probe record, which the measured cells below cite.
const MATRIX = "docs/law/model-matrix-openai-2.md";
// OpenAI refuses a turn past this many tool definitions, and the routers that forward its ids enforce the same ceiling.
const OPENAI_MAX_TOOL_DEFINITIONS = 128;
// The long breakpoint lifetime GPT-5.6 and later take on Responses.
const TWELVE_HOURS_SECONDS = 43_200;
const EXPLICIT_CACHE = {
  explicitPromptCache: true,
  promptCacheFormat: "openai-breakpoint",
  cacheMinTokens: 1024,
  cacheRetentionSeconds: 1800,
  promptCacheDefaultEnabled: false,
  providerImplicitPromptCache: true,
  disablesImplicitPromptCache: true,
  cacheRetentionRefresh: true,
} as const;

// The direct API's realtime, live, transcription and speech ids: each is served by its own endpoint, never by a chat
// route (`docs/law/openai-api-surface.md`, Models, and `docs/law/openai-api-surface-replies.md`, Endpoints not modelled).
const REALTIME_IDS = "gpt-(realtime|live)([-.]|$)";
const TRANSCRIBE_IDS = "(whisper-1([-.]|$)|gpt-([-.a-z0-9]*-)?transcribe([-.]|$))";
const SPEECH_IDS = "(tts-1(-hd)?([-.]|$)|gpt-([-.a-z0-9]*-)?tts([-.]|$))";
const NO_CHAT_FAMILIES = `${REALTIME_IDS}|${TRANSCRIBE_IDS}|${SPEECH_IDS}`;
// The o-series generations, as the family rows match their prefix. Every family row reads this one spelling, so a new
// generation cannot join one row and miss another.
const O_SERIES_FAMILY = "o[134]";
// The families the vendor serves on Responses only: the GPT-5 `-pro` and codex lines and the healthcare ids. The o-series
// `-pro` ids are the table's `responsesOnly` models.
const RESPONSES_ONLY_FAMILIES = "^(gpt-5(\\.[0-9]+)?-pro|gpt-5(\\.[0-9]+)?-codex(-max|-mini)?|gpt-[0-9.]+-[a-z]+-healthcare)$";
// The probe that read a `-pro`, realtime and transcription id on Chat.
const NOT_A_CHAT_MODEL_PROBE =
  "docs/law/openai-api-surface-replies.md probe record (2026-12-06): Chat answers 404 'This is not a chat model and thus not supported in the v1/chat/completions endpoint' for gpt-5.5-pro (req_5b2f2d7801f14ecd89a594c42887a4ba), gpt-realtime-2 and gpt-transcribe";

const SWEPT_TURNS = {
  assistantPrefill: false,
  midConversationSystem: true,
  historySystemRows: true,
  roleHandlingFloor: "none",
} as const;

// The output caps the model pages state, one per family. The window rows and the Responses floor rows read the same
// constant, because a row's `maxTokens` replaces the earlier row's whole.
const GPT5_MAX_OUTPUT = 128_000;
const O_SERIES_MAX_OUTPUT = 100_000;
const GPT5_PRO_MAX_OUTPUT = 272_000;
const GPT41_MAX_OUTPUT = 32_768;
const GPT4O_MAX_OUTPUT = 16_384;
// The smallest `max_output_tokens` Responses takes; under it the request answers 400 `integer_below_min_value`.
const RESPONSES_MIN_OUTPUT = 16;
// A request whose prompt is strictly longer than this pays the long-context rates for the whole request.
const LONG_CONTEXT_ABOVE_TOKENS = 272_000;

interface PerMTok {
  readonly input: number;
  readonly output: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  /** The 12h write, which only a Responses turn sends. */
  readonly cacheWrite12h?: number;
}

// The direct models whose Standard price steps up past the long-context threshold, per 1M tokens. `cacheWrite` is the 30m
// write and `cacheWrite12h` the 12h one, which prices as the long-lifetime write. The `-pro` models state no cached-input
// rate.
const OPENAI_LONG_CONTEXT_PRICES: readonly { readonly model: OpenAiModelKey; readonly short: PerMTok; readonly long: PerMTok }[] = [
  {
    model: "gpt-6.2-astra",
    short: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, cacheWrite12h: 20 },
    long: { input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20, cacheWrite12h: 40 },
  },
  {
    model: "gpt-6.2-sol",
    short: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWrite12h: 5 },
    long: { input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5, cacheWrite12h: 10 },
  },
  {
    model: "gpt-6-astra",
    short: { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5, cacheWrite12h: 25 },
    long: { input: 20, output: 75, cacheRead: 2, cacheWrite: 25, cacheWrite12h: 50 },
  },
  {
    model: "gpt-6.1-sol",
    short: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWrite12h: 5 },
    long: { input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5, cacheWrite12h: 10 },
  },
  {
    model: "gpt-6.1-terra",
    short: { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25, cacheWrite12h: 2.5 },
    long: { input: 2, output: 7.5, cacheRead: 0.1, cacheWrite: 2.5, cacheWrite12h: 5 },
  },
  {
    model: "gpt-6-luna",
    short: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, cacheWrite12h: 0.25 },
    long: { input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite: 0.25, cacheWrite12h: 0.5 },
  },
  {
    model: "gpt-6-sol",
    short: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5, cacheWrite12h: 5 },
    long: { input: 4, output: 15, cacheRead: 0.4, cacheWrite: 5, cacheWrite12h: 10 },
  },
  {
    model: "gpt-5.6-sol",
    short: { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25, cacheWrite12h: 12.5 },
    long: { input: 10, output: 45, cacheRead: 1, cacheWrite: 12.5, cacheWrite12h: 25 },
  },
  {
    model: "gpt-5.6-terra",
    short: { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5, cacheWrite12h: 5 },
    long: { input: 4, output: 18, cacheRead: 0.4, cacheWrite: 5, cacheWrite12h: 10 },
  },
  {
    model: "gpt-5.6-luna",
    short: { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25, cacheWrite12h: 0.5 },
    long: { input: 0.4, output: 1.8, cacheRead: 0.04, cacheWrite: 0.5, cacheWrite12h: 1 },
  },
  { model: "gpt-5.5", short: { input: 5, output: 30, cacheRead: 0.5 }, long: { input: 10, output: 45, cacheRead: 1 } },
  { model: "gpt-5.5-pro", short: { input: 30, output: 180 }, long: { input: 60, output: 270 } },
  { model: "gpt-5.4", short: { input: 2.5, output: 15, cacheRead: 0.25 }, long: { input: 5, output: 22.5, cacheRead: 0.5 } },
  { model: "gpt-5.4-pro", short: { input: 30, output: 180 }, long: { input: 60, output: 270 } },
];

// The direct models the vendor prices flat, per 1M tokens, Standard processing. A model with no cached-input rate
// (the `-pro` models) states none.
const OPENAI_FLAT_PRICES: readonly { readonly model: OpenAiModelKey; readonly price: PerMTok }[] = [
  { model: "gpt-5.4-mini", price: { input: 0.75, output: 4.5, cacheRead: 0.075 } },
  { model: "gpt-5.4-nano", price: { input: 0.2, output: 1.25, cacheRead: 0.02 } },
  { model: "gpt-5.2", price: { input: 1.75, output: 14, cacheRead: 0.175 } },
  { model: "gpt-5.2-pro", price: { input: 21, output: 168 } },
  { model: "gpt-5.1", price: { input: 1.25, output: 10, cacheRead: 0.125 } },
  { model: "gpt-5", price: { input: 1.25, output: 10, cacheRead: 0.125 } },
  { model: "gpt-5-mini", price: { input: 0.25, output: 2, cacheRead: 0.025 } },
  { model: "gpt-5-nano", price: { input: 0.05, output: 0.4, cacheRead: 0.005 } },
  { model: "gpt-5-pro", price: { input: 15, output: 120 } },
  { model: "gpt-4.1", price: { input: 2, output: 8, cacheRead: 0.5 } },
  { model: "gpt-4.1-mini", price: { input: 0.4, output: 1.6, cacheRead: 0.1 } },
  { model: "gpt-4o", price: { input: 2.5, output: 10, cacheRead: 1.25 } },
  { model: "gpt-4o-mini", price: { input: 0.15, output: 0.6, cacheRead: 0.075 } },
  { model: "o3-pro", price: { input: 20, output: 80 } },
  { model: "o3", price: { input: 2, output: 8, cacheRead: 0.5 } },
  { model: "chat-latest", price: { input: 5, output: 30, cacheRead: 0.5 } },
];

const LOGPROB_PROBE_DATED = "2026-12-06";
const LOGPROB_PROBE_CITE =
  "live probe 2026-12-06, logprobs + top_logprobs on /v1/chat/completions and top_logprobs + include message.output_text.logprobs on /v1/responses: gpt-4o and gpt-4.1 200 with 20 alternatives on both, gpt-4o-mini and gpt-4.1-mini on chat, 21 answers 400 'must be less than or equal to 20'; gpt-5.1 through gpt-6.1-terra at effort none 200 on both, chat answers 400 'must be less than or equal to 5' at 20 and responses returns up to 20; gpt-5.4-mini at effort low answers 400 'logprobs is not supported with this model' (chat) and 'logprobs are not supported with reasoning models' (responses); gpt-5 and gpt-5-mini answer 403 'You are not allowed to request logprobs from this model'. developers.openai.com/api/docs/guides/latest-model: 'When reasoning effort is not none, remove temperature, top_p, and top_logprobs'";

// How each host of OpenAI's GPT families spells their ids, and the api its cache rows hold on: OpenRouter prefixes the
// vendor and states its cache rows on Chat alone, and its implicit-cache list reaches models OpenAI's own Chat does not.
const GPT_HOSTS = {
  [OPENAI_PROVIDER_ID]: { idPrefix: "", cacheApi: undefined, spelling: OPENAI_SPELLING.direct, implicitCache: ["direct-and-router"] },
  [OPENROUTER_PROVIDER_ID]: {
    idPrefix: "openai/",
    cacheApi: "chat-completions",
    spelling: OPENAI_SPELLING.routed,
    implicitCache: ["direct-and-router", "router"],
  },
  [LITEROUTER_PROVIDER_ID]: { idPrefix: "" },
} as const;

export const openaiRows = [
  // Only the hosts that serve OpenAI's own GPT families under their ids state it: a local engine's `gpt-` id is another
  // model. gpt-oss is open-weight and gpt-image draws pictures, and the audio and search models are Chat only
  // (docs/law/model-matrix-openai.md), so none of those has Responses as its vendor api.
  ...([OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, LITEROUTER_PROVIDER_ID] as const).map(
    (provider) =>
      ({
        match: { provider, model: `^${GPT_HOSTS[provider].idPrefix}gpt-(?!oss|image)(?!.*(audio|search))` },
        generation: { nativeApi: "responses" },
        evidence: {
          dated: "2026-12-07",
          cite: 'https://developers.openai.com/api/docs/guides/migrate-to-responses: "While Chat Completions remains supported, Responses is recommended for all new projects"',
        },
      }) as const satisfies ShippedRowInput,
  ),
  ...([OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID] as const).map(
    (provider) =>
      ({
        match: {
          provider,
          ids: openAiIds(({ implicitCache }) => GPT_HOSTS[provider].implicitCache.some((listed) => listed === implicitCache), GPT_HOSTS[provider].spelling),
          wire: "openai-compat",
          api: GPT_HOSTS[provider].cacheApi,
        },
        generation: {
          turns: {
            providerImplicitPromptCache: true,
            explicitPromptCache: false,
            disablesImplicitPromptCache: false,
            promptCacheDefaultEnabled: false,
            cacheRetentionRefresh: true,
          },
        },
        evidence: {
          dated: "2026-10-05",
          cite: "https://developers.openai.com/api/docs/guides/prompt-caching.md: earlier models support implicit caching only; minimum depends on request settings and retention depends on model/organization. Extended-retention list names GPT-4.1, GPT-5/5-codex/5.1 variants/5.2/5.4/5.5/5.5-pro; https://developers.openai.com/api/docs/models/{gpt-4o,gpt-4o-mini,gpt-4.1-mini,gpt-4.1-nano,gpt-5-mini,gpt-5-nano,o1,o3,o3-mini,o4-mini}.md documents cached-input pricing and Chat Completions support. https://openrouter.ai/docs/guides/best-practices/prompt-caching.md documents automatic OpenAI caching. Exact aliases only, no Custom routes; a dated snapshot reads its alias's row through the model key, as a snapshot is that generation at a fixed version",
        },
      }) as const,
  ),
  {
    match: {
      provider: OPENAI_PROVIDER_ID,
      ids: openAiIds(({ implicitCache }) => implicitCache === "direct-and-router", OPENAI_SPELLING.direct),
      wire: WIRE.openaiCompat,
    },
    generation: { turns: { promptCacheKey: true, promptCacheRetentions: ["in_memory"] } },
    evidence: {
      dated: "2026-10-05",
      cite: "https://developers.openai.com/api/docs/guides/prompt-caching.md: earlier models use prompt_cache_key for routing and prompt_cache_retention; models outside the named extended list use in_memory",
    },
  },
  {
    match: {
      provider: OPENAI_PROVIDER_ID,
      ids: openAiIds(({ cacheRetention }) => cacheRetention === "extended", OPENAI_SPELLING.direct),
      wire: WIRE.openaiCompat,
    },
    generation: { turns: { promptCacheRetentions: ["in_memory", "24h"] } },
    evidence: {
      dated: "2026-10-05",
      cite: "https://developers.openai.com/api/docs/guides/prompt-caching.md#extended-retention-models: exact named extended-retention aliases; organization ZDR policy determines the default, so no default is forced",
    },
  },
  {
    match: {
      provider: OPENAI_PROVIDER_ID,
      ids: openAiIds(({ cacheRetention }) => cacheRetention === "24h-only", OPENAI_SPELLING.direct),
      wire: WIRE.openaiCompat,
    },
    generation: { turns: { promptCacheRetentions: ["24h"] } },
    evidence: {
      dated: "2026-10-05",
      cite: "https://developers.openai.com/api/docs/guides/prompt-caching.md#model-differences-at-a-glance: GPT-5.5 supports 24h only; GPT-5.5 Pro is Responses-only and is not admitted on this native Chat Completions route",
    },
  },
  {
    match: { provider: OPENAI_PROVIDER_ID, ids: openAiIds(({ explicitCache }) => explicitCache, OPENAI_SPELLING.direct), wire: WIRE.openaiCompat },
    generation: { turns: { promptCacheKey: true } },
    evidence: {
      dated: "2026-12-03",
      cite: "https://developers.openai.com/api/docs/guides/prompt-caching.md#prompt-cache-keys: GPT-5.6 and later accept optional prompt_cache_key for separate cache accounting; it is not required for routing; developers.openai.com/api/docs/models/gpt-6.2-sol (read 2026-12-03): 'Cached input' and 'Cache writes' priced at 30-minute retention, so the 6.2 generation caches prompts",
    },
  },
  ...([OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID] as const).map(
    (provider) =>
      ({
        match: {
          provider,
          ids: openAiIds(({ explicitCache }) => explicitCache, GPT_HOSTS[provider].spelling),
          wire: "openai-compat",
          api: GPT_HOSTS[provider].cacheApi,
        },
        generation: { turns: EXPLICIT_CACHE },
        evidence: {
          dated: "2026-12-03",
          cite: "https://developers.openai.com/api/docs/guides/prompt-caching.md: GPT-5.6 and later explicit breakpoints, 1024 visible-input minimum, implicit-disable control and 30m minimum retention refreshed on reuse; https://openrouter.ai/docs/guides/best-practices/prompt-caching.md: OpenAI request controls and translated block markers; developers.openai.com/api/docs/models/gpt-6.2-sol (read 2026-12-03): 'Cached input' and 'Cache writes' priced at 30-minute retention, so the 6.2 generation takes explicit cache markers",
        },
      }) as const,
  ),
  {
    match: {
      provider: OPENAI_PROVIDER_ID,
      ids: openAiIds(({ explicitCache }) => explicitCache, OPENAI_SPELLING.direct),
      wire: WIRE.openaiCompat,
      api: "responses",
    },
    generation: { turns: { longCacheRetentionSeconds: TWELVE_HOURS_SECONDS } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://developers.openai.com/api/docs/guides/prompt-caching.md: prompt_cache_options.ttl takes 30m or 12h on Responses for GPT-5.6 and later, and a 12h write bills 2.5x input; docs/law/openai-api-surface-replies.md probes cache-resp-12h-2 (200, ttl_12h_tokens reported) and cache-chat-ttl12h (Chat answers 400 invalid_value)",
    },
  },
  {
    match: { ids: openAiIds(({ imageDetail }) => imageDetail, OPENAI_SPELLING.either), wire: WIRE.openaiCompat, api: "chat-completions" },
    generation: { image: { detail: true } },
    evidence: {
      dated: "2026-10-02",
      cite: "https://openrouter.ai/blog/insights/image-detail-low-cost/ documents image_url.detail low/auto on gpt-4.1, gpt-5.4-mini, gpt-5.5; other models require their own evidence or declared capability",
    },
  },
  {
    match: {
      // The realtime, live, transcription and speech ids share the prefix and are no generation models (rows below).
      model: `^(openai/)?(?!${NO_CHAT_FAMILIES})(gpt-|${O_SERIES_FAMILY}|chatgpt)`,
    },
    kind: "generation",
    // No reasoning or verbosity here: gpt-4.1 and gpt-4o have neither, and a nested `reasoning` merges one level
    // deep, so a family cell would leak its effort levels into every id a later row turns off.
    generation: {
      tools: {
        parallel: true,
      },
      output: {
        structured: ["schema"],
        structuredLimitsFrom: "strict-compatible",
        modalities: ["text"],
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "the openai family's tools and structured output; OR's advertised row supersedes when present. structuredLimitsFrom: developers.openai.com/api/docs/guides/structured-outputs 'Objects have limitations on nesting depth and size' (5000 object properties, 10 nesting levels, 1000 enum values, 120000 total name characters)",
    },
  },
  // OpenAI refuses a turn past 128 tool definitions on both routes, for every chat model.
  {
    match: { provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, model: `^(?!${NO_CHAT_FAMILIES})(gpt-|${O_SERIES_FAMILY}|chatgpt|chat-latest)` },
    generation: { maxToolDefinitions: OPENAI_MAX_TOOL_DEFINITIONS },
    evidence: {
      dated: "2026-12-06",
      cite: `developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create: \`tools\` \`maxItems: 128\`; ${MATRIX} probes chat-tools-129-gpt-5.4-nano and chat-tools-129-gpt-6-luna answer 400 'array_above_max_length … maximum length 128'`,
    },
  },
  // OpenRouter forwards the non-reasoning GPT ids to OpenAI, whose ceiling is the same. A Custom endpoint proxying them
  // states its own.
  {
    match: { provider: OPENROUTER_PROVIDER_ID, ids: openAiIds(({ gpt4Chat }) => gpt4Chat, OPENAI_SPELLING.routed) },
    generation: { maxToolDefinitions: OPENAI_MAX_TOOL_DEFINITIONS },
    evidence: {
      dated: "2026-12-09",
      cite: "developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create: `tools` `maxItems: 128`; OpenRouter forwards the openai/ ids to that endpoint",
    },
  },
  // NanoGPT enforces the same ceiling on these ids with its own refusal. LiteRouter does not: it served 129 tools on gpt-4o and
  // gpt-4o-mini:payg, so it states none.
  {
    match: { provider: NANOGPT_PROVIDER_ID, ids: openAiIds(({ gpt4Chat }) => gpt4Chat, OPENAI_SPELLING.routed) },
    generation: { maxToolDefinitions: OPENAI_MAX_TOOL_DEFINITIONS },
    evidence: {
      dated: "2026-12-09",
      cite: "Probe 2026-12-09 on NanoGPT chat completions: openai/gpt-4o and openai/gpt-4.1 answer 200 with 128 tools and 400 `too_many_tools` ('The declared tool catalog is too large') with 129; docs/law/nanogpt-api-surface.md: 'some models take fewer' than the 1,024-tool ceiling. LiteRouter probe, same day: gpt-4o and gpt-4o-mini:payg answer 200 with 129 tools, and gpt-4.1 is not served there",
    },
  },
  // The direct list names these families beside the chat models. None serves a turn this app sends on the chat routes,
  // so no list carries them. `gpt-audio*` stays listed: it serves a Chat turn that carries audio.
  {
    match: { provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, model: `^${REALTIME_IDS}` },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: `https://developers.openai.com/api/docs/guides/realtime: realtime sessions are served over /realtime; ${NOT_A_CHAT_MODEL_PROBE}`,
      },
    },
  },
  {
    match: { provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, model: `^${TRANSCRIBE_IDS}` },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: `https://developers.openai.com/api/docs/guides/speech-to-text: transcription with gpt-transcribe is a POST to /audio/transcriptions; ${NOT_A_CHAT_MODEL_PROBE}`,
      },
    },
  },
  {
    match: { provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, model: `^${SPEECH_IDS}` },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://developers.openai.com/api/docs/guides/text-to-speech: speech models are served by /audio/speech; docs/law/openai-api-surface.md: none serves Chat Completions text turns",
      },
    },
  },
  {
    match: { provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, model: "^(omni|text)-moderation(-|$)" },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://developers.openai.com/api/docs/guides/moderation: moderation models are served by /moderations; docs/law/openai-api-surface.md: none serves Chat Completions text turns",
      },
    },
  },
  // A Responses-only id answers nothing on Chat, so that route never carries a chat turn for it and the row's Responses
  // route does. Stated as no output on this api, which the task requirement reads.
  {
    match: {
      provider: OPENAI_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
      ids: openAiIds(({ responsesOnly }) => responsesOnly, OPENAI_SPELLING.direct),
    },
    generation: { output: { modalities: [] } },
    evidence: {
      dated: "2026-12-06",
      cite: `https://developers.openai.com/api/docs/models/gpt-5.5-pro: endpoints table 'Chat Completions … Not supported', 'Responses … Supported'; ${NOT_A_CHAT_MODEL_PROBE}; docs/law/model-matrix-openai-2.md probe chat-effort-bogus-gpt-5.3-codex (404 'Use the v1/responses endpoint instead'); https://developers.openai.com/api/docs/changelog: the healthcare models are served on Responses`,
    },
  },
  {
    match: { provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat, api: "chat-completions", model: RESPONSES_ONLY_FAMILIES },
    generation: { output: { modalities: [] } },
    evidence: {
      dated: "2026-12-06",
      cite: `https://developers.openai.com/api/docs/models/gpt-5.5-pro: endpoints table 'Chat Completions … Not supported', 'Responses … Supported'; ${NOT_A_CHAT_MODEL_PROBE}; docs/law/model-matrix-openai-2.md probe chat-effort-bogus-gpt-5.3-codex (404 'Use the v1/responses endpoint instead'); https://developers.openai.com/api/docs/changelog: the healthcare models are served on Responses`,
    },
  },
  // The non-reasoning chat ids take OpenAI's own sampler set and nothing else: a Custom endpoint proxying them
  // would otherwise be offered vLLM's extras, which OpenAI refuses by name.
  {
    match: { ids: openAiIds(({ gpt4Chat }) => gpt4Chat, OPENAI_SPELLING.either), wire: WIRE.openaiCompat },
    generation: {
      sampling: {
        temperature: OPENAI_TEMPERATURE,
        topP: PROBABILITY,
        frequencyPenalty: PENALTY,
        presencePenalty: PENALTY,
        seed: true,
        stop: true,
        logitBias: true,
      },
      maxStopSequences: 4,
    },
    evidence: {
      dated: "2026-10-04",
      cite: "developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create (fetched 2026-10-04): temperature 0 to 2, top_p, frequency_penalty and presence_penalty -2.0 to 2.0, seed, stop, logit_bias; `stop` `maxItems: 4` on the same page (read 2026-12-03). the hosted-families probe sweep, OpenAI direct samplers (2026-10-03): top_k, min_p, repetition_penalty and top_a each 400 'Unknown parameter' on gpt-4.1, gpt-4.1-mini, gpt-4.1-nano, gpt-4o, gpt-4o-mini",
    },
  },
  // The routes and ids the hosted family sweep reached; a local or Custom server serving an aliased id keeps the floor
  // its own template earns. A trailing assistant row is plain history there: the model restarts or continues from
  // call to call, so a continue keeps its cue. The `none` floor lets a history open on the assistant's greeting with no
  // user row first, measured separately (cite).
  {
    match: { ids: openAiIds(({ swept }) => swept !== "none", OPENAI_SPELLING.direct), provider: OPENAI_PROVIDER_ID },
    generation: { turns: SWEPT_TURNS },
    evidence: {
      dated: "2026-10-03",
      cite: `the hosted-families probe sweep, OpenAI direct and OpenRouter openai: a mid-history system row (c1) and a trailing system row (c2) 200 and obeyed on every id, kept in place upstream on OpenRouter; user,user (c3, first turn kept) and assistant,assistant (c4) 200 everywhere; a trailing assistant row (c5) restarted on most ids and continued on gpt-4o-mini, gpt-5.1, gpt-5.2, gpt-6-sol direct and gpt-4o, gpt-5.1, gpt-5.4 through OpenRouter, so a continue cannot rely on it. Opening on the assistant (measured by the orchestrator 2026-10-04, history [system, assistant greeting, user]): 200 with an in-character reply on direct gpt-4.1, gpt-4o-mini, gpt-5-mini and OpenRouter openai/gpt-4.1, openai/gpt-5-mini. gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra and chat-latest measured 2026-12-06 on direct Chat (${MATRIX} probes chat-turns-*): mid-history system obeyed, user,user and assistant,assistant answered in context, a history opening on the assistant answered in character`,
    },
  },
  {
    match: { ids: openAiIds(({ swept }) => swept === "direct-and-router", OPENAI_SPELLING.routed), provider: OPENROUTER_PROVIDER_ID },
    generation: { turns: SWEPT_TURNS },
    evidence: {
      dated: "2026-10-03",
      cite: "the hosted-families probe sweep, OpenAI direct and OpenRouter openai: a mid-history system row (c1) and a trailing system row (c2) 200 and obeyed on every id, kept in place upstream on OpenRouter; user,user (c3, first turn kept) and assistant,assistant (c4) 200 everywhere; a trailing assistant row (c5) restarted on most ids and continued on gpt-4o-mini, gpt-5.1, gpt-5.2, gpt-6-sol direct and gpt-4o, gpt-5.1, gpt-5.4 through OpenRouter, so a continue cannot rely on it. Opening on the assistant (measured by the orchestrator 2026-10-04, history [system, assistant greeting, user]): 200 with an in-character reply on direct gpt-4.1, gpt-4o-mini, gpt-5-mini and OpenRouter openai/gpt-4.1, openai/gpt-5-mini",
    },
  },
  // Each reasoning row lists the efforts its model page documents. `none` is the off switch (`enabled`), never a level;
  // a page that lists no `none` makes the row `mandatory`, so off clamps to the lowest level instead of a refused word.
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "gpt-5", OPENAI_SPELLING.either),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["minimal", "low", "medium", "high"],
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "developers.openai.com/api/docs/models/gpt-5 'Reasoning.effort supports: minimal, low, medium, and high' (no none); openai.com/index/introducing-gpt-5-for-developers: gpt-5, gpt-5-mini and gpt-5-nano take minimal in addition to low, medium and high",
    },
  },
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "gpt-5.1", OPENAI_SPELLING.either),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high"],
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "developers.openai.com/api/docs/models/gpt-5.1 'Reasoning.effort supports: none (default), low, medium, and high'",
    },
  },
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "xhigh" || reasoning === "xhigh-mandatory", OPENAI_SPELLING.either),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh"],
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "developers.openai.com/api/docs/models/{gpt-5.2,gpt-5.4,gpt-5.4-mini,gpt-5.4-nano,gpt-5.5} 'Reasoning.effort supports: none, low, medium, high and xhigh'; gpt-5.3-codex 'supports low, medium, high, and xhigh'",
    },
  },
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "xhigh-mandatory", OPENAI_SPELLING.either),
    },
    generation: {
      reasoning: {
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "developers.openai.com/api/docs/models/gpt-5.3-codex 'Reasoning.effort supports low, medium, high, and xhigh' (no none)",
    },
  },
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "max" || reasoning === "max-mandatory" || reasoning === "max-sol", OPENAI_SPELLING.eitherWithHealthcare),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
      },
    },
    evidence: {
      dated: "2026-12-03",
      cite: "developers.openai.com/api/docs/models/{gpt-5.6-sol,gpt-5.6-terra,gpt-5.6-luna,gpt-6-sol,gpt-6-luna,gpt-6.1-terra} 'reasoning.effort supports none, low, medium (default), high, xhigh, and max'; gpt-6-astra 'supports low, medium, high, xhigh, and max'; developers.openai.com/api/docs/guides/deployment-checklist (read 2026-12-03): GPT-6.2 Astra and GPT-6.2 Sol support low, medium, high, xhigh, and max, and neither supports none",
    },
  },
  // The Responses-only execution mode. `-pro` ids are served with mode pro already, so they state no choice.
  {
    match: {
      model: "^(?!.*-pro)(openai/)?gpt-(5\\.6|6)([.-]|$)",
      provider: OPENAI_PROVIDER_ID,
      api: "responses",
    },
    generation: {
      reasoning: {
        executionModes: ["standard", "pro"],
      },
    },
    evidence: {
      dated: "2026-12-10",
      cite: "developers.openai.com/api/docs/guides/reasoning (fetched 2026-12-10): 'GPT-5.6 and GPT-6 models support standard and pro reasoning modes in the Responses API. standard is the default. Set reasoning.mode to pro for difficult tasks that need more model work and can tolerate higher latency and token usage', and 'Reasoning mode and reasoning effort are independent'; the same page: 'Chat Completions takes only reasoning_effort; it has no summary, mode, context or encrypted replay'; 'Existing Pro model IDs keep their current behavior and pricing' (docs/law/openai-api-surface.md, Reasoning)",
    },
  },
  // The ids whose model page names `medium` as the default effort: a turn with no preset effort reasons at medium
  // there, so the plan sends it and asks for the summary. The ids whose default is `none` state no default.
  {
    match: {
      ids: openAiIds(({ defaultEffortMedium }) => defaultEffortMedium, OPENAI_SPELLING.either),
    },
    generation: {
      reasoning: {
        defaultEffort: "medium",
      },
    },
    evidence: {
      dated: "2026-12-08",
      cite: "developers.openai.com/api/docs/models/{gpt-5.5,gpt-5.6-sol,gpt-5.6-terra,gpt-5.6-luna,gpt-6-sol,gpt-6-luna,gpt-6.1-terra,gpt-6.1-sol} 'medium (default)'; openai.com/index/introducing-gpt-5-for-developers 'low, medium (default), and high' for gpt-5, -mini and -nano; gpt-5.5 with no reasoning block reported effort medium (req_c10c67f1597c494c84cab256782380e5, reports/inference-reasoning-audit/2026-12-08-verified.md, C9)",
    },
  },
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "max-mandatory", OPENAI_SPELLING.eitherWithHealthcare),
    },
    generation: {
      reasoning: {
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-12-03",
      cite: "developers.openai.com/api/docs/guides/reasoning: 'GPT-6 Astra does not support none reasoning effort. Setting … reasoning_effort (Chat Completions) to none returns HTTP 400'; developers.openai.com/api/docs/models/gpt-6.2-astra (read 2026-12-03): 'The API rejects requests that set reasoning effort to none'",
    },
  },
  {
    match: {
      ids: openAiIds(({ chatToolsNeedReasoningOff }) => chatToolsNeedReasoningOff, OPENAI_SPELLING.direct),
      provider: OPENAI_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
    },
    generation: { tools: { parallel: true, requiresReasoningOff: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "developers.openai.com/api/docs/models/{gpt-6-sol,gpt-6-luna}: Chat Completions supports function calling only with reasoning_effort set to none; this restriction does not describe OpenRouter's upstream Responses route; gpt-6.1-terra measured 2026-12-06 (docs/law/openai-api-surface-replies.md probe record): a Chat tool turn at effort low answers 400 param reasoning_effort, at none it calls the tool, and on Responses it calls the tool at low; GPT-5.4, 5.4-mini, 5.4-nano, 5.5 and 5.6 measured 2026-12-06 (docs/law/model-matrix-openai-2.md probes chat-tools-low-gpt-5.4-nano, -gpt-5.4-mini, -gpt-5.5, -gpt-5.6-luna and chat-tools-default-gpt-5.6-luna answer 400 param reasoning_effort; resp-tools-low-gpt-5.4-nano calls the tool)",
    },
  },
  {
    match: { ids: openAiIds(({ reasoning }) => reasoning === "max-sol", OPENAI_SPELLING.eitherWithHealthcare) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high", "xhigh", "max"] } },
    evidence: {
      dated: "2026-12-03",
      cite: "developers.openai.com/api/docs/models/gpt-6.1-sol: low, medium (default), high, xhigh, max; none and minimal are unsupported; developers.openai.com/api/docs/models/gpt-6.2-sol (read 2026-12-03) states the same set and 'The API rejects requests that set reasoning effort to none'",
    },
  },
  {
    match: {
      ids: openAiIds(({ toolsResponsesOnly }) => toolsResponsesOnly, OPENAI_SPELLING.direct),
      provider: OPENAI_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
    },
    generation: { tools: null },
    evidence: {
      dated: "2026-12-03",
      cite: "developers.openai.com/api/docs/models/gpt-6.1-sol: use Responses for tool calling; Chat Completions is supported without tool calling; developers.openai.com/api/docs/guides/prompt-guidance?model=gpt-6.2 (read 2026-12-03): 'GPT-6.2 Astra and GPT-6.2 Sol support Chat Completions, but tool calling requires Responses'; developers.openai.com/api/docs/changelog (2026-11-30): 'Tool calling requires the Responses API'; gpt-6-astra measured 2026-12-06 (docs/law/model-matrix-openai-2.md probes chat-tools-low-gpt-6-astra and chat-tools-none-gpt-6-astra: Chat tools need effort none, and none answers 400 unsupported_value)",
    },
  },
  {
    // The other half of the strike above, and the reason the row offers `/responses`: the same models DO call tools
    // there. No `requiresReasoningOff` — that restriction is Chat Completions', and the whole point of the route is
    // that it carries tools beside the reasoning the model mandates.
    match: {
      ids: openAiIds(({ toolsResponsesOnly }) => toolsResponsesOnly, OPENAI_SPELLING.direct),
      provider: OPENAI_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "responses",
    },
    generation: { tools: { parallel: true } },
    evidence: {
      dated: "2026-12-04",
      cite: "developers.openai.com/api/docs/models/gpt-6.1-sol: use Responses for tool calling; developers.openai.com/api/docs/guides/prompt-guidance?model=gpt-6.2 (read 2026-12-03): 'tool calling requires Responses'; parallel function calls are the Responses default (developers.openai.com/api/docs/guides/function-calling, `parallel_tool_calls`)",
    },
  },
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "o-series", OPENAI_SPELLING.either),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high"],
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "openai.com/index/introducing-gpt-5-for-developers: 'In addition to the prior values—low, medium (default), and high—GPT‑5 also supports minimal'; the o-series model pages state no wider set and no none",
    },
  },
  {
    match: {
      model: "^(openai/)?gpt-oss[-:](20b|120b)",
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high"],
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "developers.openai.com/api/docs/models/{gpt-oss-120b,gpt-oss-20b} 'Configurable reasoning effort … (low, medium, high)' (no none)",
    },
  },
  {
    match: {
      model: "^(openai/)?gpt-[56]([.-]|$)",
    },
    generation: {
      verbosity: ["low", "medium", "high"],
    },
    evidence: {
      dated: "2026-09-25",
      cite: "openai.com/index/introducing-gpt-5-for-developers: 'GPT‑5 supports a new verbosity parameter (values: low, medium, high)'; Verbosity ✅ for gpt-6-astra/sol/luna at learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning. Curated and never derived from OpenRouter's inverted supported_parameters (H1: OR forwards text.verbosity for openai/gpt-5.4 while not listing it, probe or-echo-gpt5 gen-1789884254-ZJVqE4m5N0aChJ7FY0x7)",
    },
  },
  {
    match: {
      ids: openAiIds(({ reasoning }) => reasoning === "o-mini", OPENAI_SPELLING.either),
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["low", "medium", "high"],
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-09-20",
      cite: "o4-mini-2025-04-16 live request: reasoning effort 'none' → 400 unsupported_value; supported values reported as low, medium, high; o3-mini shares the measured mandatory-reasoning cell",
    },
  },
  // Every id of the GPT-5, GPT-6 and o1/o3/o4 reasoning families, with any variant suffix (-pro, -codex, -image,
  // -high) or OpenRouter's `:batch`. A `-chat` id is the non-reasoning chat snapshot and takes neither cell;
  // gpt-oss is open-weight and served by third-party hosts with no encrypted reasoning, so it stays out.
  {
    match: {
      model: `^(?!.*-chat)(openai/)?(gpt-[56]|${O_SERIES_FAMILY})([.:-]|$)`,
    },
    generation: {
      // The REASONING ids only: via OpenRouter these route to the Responses API with
      // `include: ["reasoning.encrypted_content"]` (measured), which is the same signed-replay contract.
      // The broader non-reasoning GPT row below deliberately does NOT carry it — there is nothing to replay.
      reasoning: {
        replay: "signed",
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "probe openai-h2 — req_4609158162fd4953b00a62cf6f23d82f (temperature 0.7 → 400 unsupported_value); req_f68c8dc2e4a24908a2e5be64132edbc0 (max_tokens → 400 unsupported_parameter, the H2 outputCapField row); req_8eff1a4cbff5461b820f47331f2c26b2 (max_completion_tokens + reasoning_effort low → 200). GPT-6: developers.openai.com/api/docs/guides/latest-model 'When reasoning effort is not none, remove temperature, top_p, and top_logprobs'; developers.openai.com/api/docs/guides/reasoning 'reasoning items … include an encrypted_content property … that you can pass to future calls'. Families: developers.openai.com/api/docs/models/{o1-pro,o3-pro,gpt-5-pro,gpt-5.5-pro,gpt-5.1-codex,gpt-5.1-codex-max,gpt-5.2-codex} each list 'Reasoning token support'; the -pro ids of GPT-5.6 and GPT-6 are 'the same underlying model … served with reasoning.mode set to pro' (openrouter.ai/api/v1/models, per developers.openai.com/api/docs/guides/reasoning 'GPT-5.6 and GPT-6 models support standard and pro reasoning modes'); gpt-5-image and gpt-5.4-image-2 are GPT-5 and GPT-5.4 with image generation (openrouter.ai/api/v1/models). developers.openai.com/api/docs/models/{gpt-5-chat-latest,gpt-5.2-chat-latest,gpt-chat-latest} list no reasoning-token support",
    },
  },
  {
    match: { ids: openAiIds(({ reasoning }) => reasoning === "pro", OPENAI_SPELLING.either) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["medium", "high", "xhigh"] } },
    evidence: {
      dated: "2026-12-06",
      cite: "developers.openai.com/api/docs/models/gpt-5.5-pro 'Reasoning.effort supports: medium, high (default) and xhigh'; gpt-5.4-pro and gpt-5.2-pro medium to xhigh (docs/law/model-matrix-openai.md, Thinking)",
    },
  },
  {
    match: { ids: openAiIds(({ reasoning }) => reasoning === "gpt-5-pro", OPENAI_SPELLING.either) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["high"] } },
    evidence: {
      dated: "2026-12-06",
      cite: "developers.openai.com/api/docs/models/gpt-5-pro: reasoning effort high only (docs/law/model-matrix-openai.md, Thinking)",
    },
  },
  // o1-pro has no row: OpenRouter no longer serves it and the probe key cannot reach it on OpenAI, so no level is evidenced.
  {
    match: { ids: openAiIds(({ reasoning }) => reasoning === "o3-pro", OPENAI_SPELLING.either) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high"] } },
    evidence: {
      dated: "2026-12-08",
      cite: "OpenRouter openai/o3-pro reasoning.effort xhigh: 400 upstream \"Supported values are: 'low', 'medium', and 'high'\" (gen-1796754136-v7oXB6jcGMyfVAOZxfci, reports/inference-reasoning-audit/2026-12-08-verified.md, C5); (docs/law/model-matrix-openai.md, Efforts of o3-pro and the codex ids)",
    },
  },
  {
    match: { ids: openAiIds(({ reasoning }) => reasoning === "codex", OPENAI_SPELLING.either) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium" } },
    evidence: {
      dated: "2026-12-08",
      cite: "OpenRouter models list 2026-12-08, openai/gpt-5.1-codex and -mini: reasoning mandatory, supported_efforts high/medium/low, default_effort medium (reports/inference-reasoning-audit/2026-12-08-verified.md, C5); (docs/law/model-matrix-openai.md, Efforts of o3-pro and the codex ids)",
    },
  },
  {
    match: { ids: openAiIds(({ reasoning }) => reasoning === "codex-max", OPENAI_SPELLING.either) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" } },
    evidence: {
      dated: "2026-12-08",
      cite: "developers.openai.com/api/docs/models/gpt-5.2-codex 'supports low, medium, high, and xhigh reasoning effort settings'; OpenRouter models list 2026-12-08, openai/gpt-5.1-codex-max and gpt-5.2-codex: mandatory, supported_efforts xhigh/high/medium/low, default_effort medium; (docs/law/model-matrix-openai.md, Efforts of o3-pro and the codex ids)",
    },
  },
  // The reasoning models that take temperature at its default only, at every effort, on every route that serves them:
  // a router's list that names temperature cannot grant it. The ids that take it with reasoning off are the next row's.
  {
    match: { ids: openAiIds(({ samplers }) => samplers === "refused", OPENAI_SPELLING.eitherWithHealthcare) },
    generation: { sampling: {} },
    evidence: {
      dated: "2026-12-13",
      cite: "Per id, the ids whose table entry states `samplers: \"refused\"`. gpt-6.2-astra, gpt-6.2-sol, gpt-6.1-sol, gpt-6-astra: PROBE chat-temp-low-gpt-6.2-sol (docs/law/model-matrix-openai.md, Samplers, G1 to G3). gpt-5, gpt-5-mini, gpt-5-nano, o3, gpt-5-pro, gpt-5.2-pro, gpt-5.4-pro, gpt-5.5-pro, gpt-5.3-codex: PROBE chat-temp-gpt-5-nano-minimal (same section, G11 to G14); gpt-5 and gpt-5-mini measured 2026-10-04 on direct chat completions, 400 'Only the default (1) value is supported'. gpt-5-codex, gpt-5.2-codex, o1, o3-mini, o4-mini: @ai-sdk/openai 4.0.133 model table, temperature false and topP false. gpt-5.1-codex, gpt-5.1-codex-mini, gpt-5.1-codex-max: the same table takes them only at effort none, which no route offers (docs/law/model-matrix-openai.md, Efforts of o3-pro and the codex ids). o3-pro, o1-pro: not in the SDK table; reasoning is mandatory with no off effort (same section), and developers.openai.com/api/docs/guides/latest-model 'When reasoning effort is not none, remove temperature, top_p, and top_logprobs'",
    },
  },
  // On OpenAI's own API the ids that take effort `none` take temperature and top_p with it, and only with it. OpenRouter
  // strips both upstream at every effort and advertises neither, so this row is the direct route's alone.
  {
    match: {
      ids: openAiIds(({ samplers }) => samplers === "reasoning-off-only", OPENAI_SPELLING.direct),
      provider: OPENAI_PROVIDER_ID,
    },
    generation: {
      sampling: {
        temperature: OPENAI_TEMPERATURE,
        topP: PROBABILITY,
      },
      reasoning: {
        offOnlySamplers: ["temperature", "topP"],
      },
    },
    evidence: {
      dated: "2026-10-04",
      cite: "Measured by the orchestrator 2026-10-04 on direct chat completions: gpt-5.1, gpt-5.2, gpt-5.4-mini and gpt-5.5 take temperature 0.7 and top_p 0.9 with reasoning_effort none (200) and refuse them at every other effort ('Only the default (1) value is supported'); gpt-5 and gpt-5-mini refuse them at every effort. gpt-6-sol and gpt-6-luna: developers.openai.com/api/docs/guides/latest-model 'When reasoning effort is not none, remove temperature, top_p, and top_logprobs'. gpt-6.1-terra: docs/law/model-matrix-openai-2.md probe chat-temp-low-gpt-6.1-terra; gpt-5.4, gpt-5.4-nano and GPT-5.6: the SDK's reasoning-model table (docs/law/model-matrix-openai.md, Samplers). Ranges: developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create (temperature 0 to 2)",
    },
  },
  // GPT-6 Sol and Luna take a seed at every effort beside the off-only pair. `sampling` is one stated set, so this row
  // restates the pair it extends.
  {
    match: { ids: openAiIds(({ takesSeed }) => takesSeed, OPENAI_SPELLING.direct), provider: OPENAI_PROVIDER_ID },
    generation: { sampling: { temperature: OPENAI_TEMPERATURE, topP: PROBABILITY, seed: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-openai.md, Samplers: gpt-6-luna takes seed at effort low and none on Chat and on Responses (probe record docs/law/model-matrix-openai-2.md)",
    },
  },
  // A window row states the model's TOTAL context, and its output cap the page's max output tokens. `derive`
  // names the GPT-5-class rule: the vendor states only the pair, and the input limit is the window less the output
  // cap. The older ids share one window between input and output and name no rule.
  {
    match: {
      ids: openAiIds(({ window }) => window === "gpt-5-long", OPENAI_SPELLING.eitherWithHealthcare),
    },
    derive: ["input-limit"],
    generation: {
      context: {
        window: 1_050_000,
      },
      output: {
        maxTokens: { min: 1, max: GPT5_MAX_OUTPUT },
      },
    },
    evidence: {
      dated: "2026-12-03",
      cite: "1,050,000 context window, 128,000 max output tokens: developers.openai.com/api/docs/models/{gpt-6-astra,gpt-6-sol,gpt-6-luna,gpt-6.1-sol,gpt-6.2-astra,gpt-6.2-sol,gpt-6.1-terra,gpt-5.6-sol,gpt-5.6-terra,gpt-5.6-luna,gpt-5.5,gpt-5.4}, the 6.1 and 6.2 pages read 2026-12-03 and gpt-6.1-terra 2026-12-06; the -healthcare ids share their base model's limits (developers.openai.com/api/docs/pricing, healthcare rows); input = window − max output per openai.com/index/introducing-gpt-5-for-developers ('a maximum of 272,000 input tokens and … 128,000 reasoning & output tokens, for a total context length of 400,000'), which yields 922,000 here; 922,000 stated as 'Maximum input tokens' for gpt-6-astra/sol/luna at learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning and for gpt-6.1-sol/gpt-6.2-astra/gpt-6.2-sol at their developers.openai.com model pages",
    },
  },
  {
    match: {
      ids: openAiIds(({ window }) => window === "gpt-5", OPENAI_SPELLING.either),
    },
    derive: ["input-limit"],
    generation: {
      context: {
        window: 400_000,
      },
      output: {
        maxTokens: { min: 1, max: GPT5_MAX_OUTPUT },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "400,000 context window, 128,000 max output tokens: developers.openai.com/api/docs/models/{gpt-5,gpt-5-mini,gpt-5-nano,gpt-5.1,gpt-5.2,gpt-5.3-codex,gpt-5.4-mini,gpt-5.4-nano}; openai.com/index/introducing-gpt-5-for-developers: 'all GPT‑5 models can accept a maximum of 272,000 input tokens' — 400,000 − 128,000 = 272,000, the derivation this row's `derive` names",
    },
  },
  {
    match: { ids: openAiIds(({ window }) => window === "pro-long", OPENAI_SPELLING.either) },
    generation: { context: { window: 1_050_000 }, output: { maxTokens: { min: 1, max: GPT5_MAX_OUTPUT } } },
    evidence: {
      dated: "2026-12-06",
      cite: "developers.openai.com/api/docs/models/{gpt-5.4-pro,gpt-5.5-pro}: 1,050,000 context window, 128,000 max output tokens, no input cap stated",
    },
  },
  {
    match: { ids: openAiIds(({ window }) => window === "pro-5.2", OPENAI_SPELLING.either) },
    generation: { context: { window: 400_000 }, output: { maxTokens: { min: 1, max: GPT5_MAX_OUTPUT } } },
    evidence: {
      dated: "2026-12-06",
      cite: "developers.openai.com/api/docs/models/gpt-5.2-pro: 400,000 context window, 128,000 max output tokens, no input cap stated",
    },
  },
  {
    match: { ids: openAiIds(({ window }) => window === "pro-5", OPENAI_SPELLING.either) },
    generation: { context: { window: 400_000 }, output: { maxTokens: { min: 1, max: GPT5_PRO_MAX_OUTPUT } } },
    evidence: {
      dated: "2026-12-06",
      cite: "developers.openai.com/api/docs/models/gpt-5-pro: 400,000 context window, 272,000 max output tokens (docs/law/model-matrix-openai.md, Context and output limits)",
    },
  },
  {
    match: {
      ids: openAiIds(({ window }) => window === "o-series", OPENAI_SPELLING.either),
    },
    generation: {
      context: {
        window: 200_000,
      },
      output: {
        maxTokens: { min: 1, max: O_SERIES_MAX_OUTPUT },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "200,000 context window, 100,000 max output tokens: developers.openai.com/api/docs/models/{o1,o3,o3-mini,o4-mini}; no separate input cap is documented, so the fit's output reserve shares the window",
    },
  },
  {
    match: {
      ids: openAiIds(({ window }) => window === "gpt-4.1", OPENAI_SPELLING.either),
    },
    generation: {
      context: {
        window: 1_047_576,
      },
      output: {
        maxTokens: { min: 1, max: GPT41_MAX_OUTPUT },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "1,047,576 context window, 32,768 max output tokens: developers.openai.com/api/docs/models/{gpt-4.1,gpt-4.1-mini,gpt-4.1-nano}",
    },
  },
  {
    match: {
      ids: openAiIds(({ window }) => window === "gpt-4o", OPENAI_SPELLING.either),
    },
    generation: {
      context: {
        window: 128_000,
      },
      output: {
        maxTokens: { min: 1, max: GPT4O_MAX_OUTPUT },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "128,000 context window, 16,384 max output tokens: developers.openai.com/api/docs/models/{gpt-4o,gpt-4o-mini}",
    },
  },
  // The chat families' input, from each model page's "Input modalities" line. o3-mini is the one swept id that takes
  // text only, so it states that rather than standing on the kind floor's guess.
  {
    match: { ids: openAiIds(({ input }) => input === "text-image", OPENAI_SPELLING.either) },
    generation: {
      input: ["text", "image"],
    },
    evidence: {
      dated: "2026-12-05",
      cite: "developers.openai.com/api/docs/models/{gpt-4.1,gpt-4.1-mini,gpt-4.1-nano,gpt-4o,gpt-4o-mini,gpt-5,gpt-5-mini,gpt-5-nano,gpt-5.1,gpt-5.2,gpt-5.4,gpt-5.4-mini,gpt-5.4-nano,gpt-5.5,gpt-5.6-sol,gpt-5.6-terra,gpt-5.6-luna,gpt-6-astra,gpt-6-sol,gpt-6-luna,gpt-6.1-sol,gpt-6.1-terra,gpt-6.2-astra,gpt-6.2-sol,o1,o3,o4-mini} (read 2026-12-05; gpt-6.1-terra 2026-12-06): 'Input modalities: text, image'",
    },
  },
  // The direct API takes a PDF as a file part on both routes. OpenRouter is not stated: its PDF input runs through its
  // own parser, which no row here has measured.
  {
    match: { ids: openAiIds(({ input }) => input === "text-image", OPENAI_SPELLING.direct), provider: OPENAI_PROVIDER_ID },
    generation: {
      input: ["text", "image", "file"],
    },
    evidence: {
      dated: "2026-12-07",
      cite: "developers.openai.com/api/docs/guides/file-inputs (read 2026-12-07): 'Chat Completions accepts only PDF files as `file` content parts', Responses takes them as `input_file` and sends a PDF's page images to models that accept image inputs; docs/law/model-matrix-openai-2.md probe chat-pdf-file-gpt-6-luna (200, read the PDF text)",
    },
  },
  {
    match: { ids: openAiIds(({ window }) => window === "chat-latest", OPENAI_SPELLING.either) },
    kind: "generation",
    derive: ["input-limit"],
    generation: {
      reasoning: { mode: "none", enabled: false },
      tools: { parallel: true },
      input: ["text", "image"],
      context: { window: 400_000 },
      output: {
        maxTokens: { min: 1, max: GPT5_MAX_OUTPUT },
        modalities: ["text"],
        structured: ["schema"],
        structuredLimitsFrom: "strict-compatible",
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "developers.openai.com/api/docs/models/chat-latest (read 2026-12-06): 'Input modalities: text, image', 'Output modalities: text', '400,000 context window', 'Maximum input tokens: 272,000', '128,000 max output tokens', supported features structured_outputs and function_calling, no reasoning-token support; Chat Completions and Responses supported; docs/law/openai-api-surface.md: chat-latest serves Chat with 200 (Probe)",
    },
  },
  // Responses refuses a `max_output_tokens` under its floor, so on that route each family's cap starts there, and the
  // planner raises a smaller cap to the floor before the request.
  ...(
    [
      ["gpt-5-long", GPT5_MAX_OUTPUT],
      ["gpt-5", GPT5_MAX_OUTPUT],
      ["o-series", O_SERIES_MAX_OUTPUT],
      ["gpt-4.1", GPT41_MAX_OUTPUT],
      ["gpt-4o", GPT4O_MAX_OUTPUT],
      ["chat-latest", GPT5_MAX_OUTPUT],
    ] as const
  ).map(
    ([family, max]): ShippedRowInput => ({
      match: {
        ids: openAiIds(({ window }) => window === family, OPENAI_SPELLING.eitherWithHealthcare),
        provider: OPENAI_PROVIDER_ID,
        wire: WIRE.openaiCompat,
        api: "responses",
      },
      generation: { output: { maxTokens: { min: RESPONSES_MIN_OUTPUT, max } } },
      evidence: {
        dated: "2026-12-06",
        cite: "developers.openai.com/api/reference/resources/responses/methods/create: max_output_tokens; docs/law/openai-api-surface.md, Responses request: minimum 16, below it 400 integer_below_min_value (Probe)",
      },
    }),
  ),
  {
    match: {
      ids: openAiIds(({ input }) => input === "text", OPENAI_SPELLING.either),
    },
    generation: {
      input: ["text"],
    },
    evidence: {
      dated: "2026-12-05",
      cite: "developers.openai.com/api/docs/models/o3-mini (read 2026-12-05): 'Input modalities: text'",
    },
  },
  {
    match: {
      model: "^(openai/)?gpt-image",
    },
    kind: "generation",
    generation: {
      reasoning: {
        mode: "none",
        enabled: false,
      },
      input: ["text", "image"],
      output: {
        modalities: ["image"],
      },
      image: { edit: true },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "the images API arm: generations + edits with reference images",
    },
  },
  ...OPENAI_LONG_CONTEXT_PRICES.map(
    ({ model, short, long }): ShippedRowInput => ({
      match: { ids: openAiIdsOf([model]), provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat },
      features: {
        pricing: {
          inputPerMTok: short.input,
          outputPerMTok: short.output,
          ...(short.cacheRead === undefined ? {} : { cacheReadPerMTok: short.cacheRead }),
          ...(short.cacheWrite === undefined ? {} : { cacheWritePerMTok: short.cacheWrite }),
          ...(short.cacheWrite12h === undefined ? {} : { cacheWrite1hPerMTok: short.cacheWrite12h }),
          tiers: [
            {
              minPromptTokens: LONG_CONTEXT_ABOVE_TOKENS,
              inputPerMTok: long.input,
              outputPerMTok: long.output,
              ...(long.cacheRead === undefined ? {} : { cacheReadPerMTok: long.cacheRead }),
              ...(long.cacheWrite === undefined ? {} : { cacheWritePerMTok: long.cacheWrite }),
              ...(long.cacheWrite12h === undefined ? {} : { cacheWrite1hPerMTok: long.cacheWrite12h }),
            },
          ],
        },
      },
      evidence: {
        dated: "2026-12-04",
        cite: "https://developers.openai.com/api/docs/pricing, Standard table: short context is <=272K input tokens and long context >272K, each with its own input, output, cached-input, 30m-write and 12h-write rates per 1M tokens; a model with no write column states none",
      },
    }),
  ),
  ...OPENAI_FLAT_PRICES.map(
    ({ model, price }): ShippedRowInput => ({
      match: { ids: openAiIdsOf([model]), provider: OPENAI_PROVIDER_ID, wire: WIRE.openaiCompat },
      features: {
        pricing: {
          inputPerMTok: price.input,
          outputPerMTok: price.output,
          ...(price.cacheRead === undefined ? {} : { cacheReadPerMTok: price.cacheRead }),
        },
      },
      evidence: {
        dated: "2026-12-04",
        cite: "https://developers.openai.com/api/docs/pricing, Standard table, the models listed with one input, output and cached-input rate per 1M tokens and no context-length split; Fast, Flex and Batch processing bill other rates and are not the route a turn sends",
      },
    }),
  ),
  // Token logprobs on the direct API. The non-reasoning ids return them on both routes; the reasoning ids that take
  // effort `none` return them only with it, and chat completions caps their depth at 5 where `/responses` takes 20.
  {
    match: {
      ids: openAiIds(({ nonReasoningLogprobs }) => nonReasoningLogprobs, OPENAI_SPELLING.direct),
      provider: OPENAI_PROVIDER_ID,
      wire: WIRE.openaiCompat,
    },
    generation: { logprobs: { maxDepth: 20 } },
    evidence: { dated: LOGPROB_PROBE_DATED, cite: LOGPROB_PROBE_CITE },
  },
  {
    match: {
      ids: openAiIds(({ samplers }) => samplers === "reasoning-off-only", OPENAI_SPELLING.direct),
      provider: OPENAI_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "chat-completions",
    },
    generation: { logprobs: { maxDepth: 5, offOnly: true } },
    evidence: { dated: LOGPROB_PROBE_DATED, cite: LOGPROB_PROBE_CITE },
  },
  {
    match: {
      ids: openAiIds(({ samplers }) => samplers === "reasoning-off-only", OPENAI_SPELLING.direct),
      provider: OPENAI_PROVIDER_ID,
      wire: WIRE.openaiCompat,
      api: "responses",
    },
    generation: { logprobs: { maxDepth: 20, offOnly: true } },
    evidence: { dated: LOGPROB_PROBE_DATED, cite: LOGPROB_PROBE_CITE },
  },
] as const satisfies readonly ShippedRowInput[];
