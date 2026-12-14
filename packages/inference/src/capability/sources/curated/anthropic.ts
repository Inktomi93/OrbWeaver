// Curated capability rows — anthropic. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through `capabilityOverrideSchema`, the schema the curated and measured row modules and the serving-tag overlays parse through. File order is
// composition order (a later row refines an earlier one). A closed id set reads the model table (`../models/anthropic.ts`), where a
// new model is one key that states every fact.

import { CLAUDE_DISPLAY_MODES, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, REASONING_DISPLAY_MODES, WIRE } from "@orb/contracts/inference";
import type { AnthropicModelKey } from "../models/anthropic.ts";
import { ANTHROPIC_SPELLING, anthropicIds, anthropicIdsOf, EXCLUSIVE_SAMPLER_SETS, OFF_ONLY_SAMPLER_SETS } from "../models/anthropic.ts";
import { ANTHROPIC_TEMPERATURE, ANTHROPIC_TOP_K, PROBABILITY } from "../ranges.ts";
import type { ShippedRowInput } from "../rows.ts";

// Every Claude id, direct or under an `anthropic/` router prefix: the family rows match this alone.
const CLAUDE_FAMILY = "^(anthropic/)?claude[-/]";

// What `@ai-sdk/anthropic` reads as a Claude id: any id holding this text (`modelId.includes("claude-")`).
const SDK_CLAUDE_ID = "claude-";

interface FlatPrice {
  readonly model: AnthropicModelKey;
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok: number;
  // The 5m write rate, what a write sent with no retention pays.
  readonly cacheWritePerMTok: number;
  // The 1h write rate, what a write sent with one-hour retention pays.
  readonly cacheWrite1hPerMTok: number;
  // The rates a fast-mode turn pays, for a model that runs one.
  readonly fast?: Omit<FlatPrice, "model" | "fast" | "regionMultipliers">;
  readonly regionMultipliers?: Readonly<Record<string, number>>;
}

// The data-residency factor a turn pinned to `inference_geo: "us"` pays on Claude 4.6 and later.
const US_INFERENCE = { us: 1.1 } as const;

// The direct models priced flat per 1M tokens at every prompt length. The retired generations (Opus 4.1 and 4, Sonnet 4.5
// and 4) are absent: the direct API no longer serves them.
const FLAT_PRICES: readonly FlatPrice[] = [
  {
    model: "claude-fable-5.2",
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 10,
    cacheWrite1hPerMTok: 16,
    fast: { inputPerMTok: 16, outputPerMTok: 80, cacheReadPerMTok: 0.4, cacheWritePerMTok: 20, cacheWrite1hPerMTok: 32 },
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-mythos-5.2",
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 10,
    cacheWrite1hPerMTok: 16,
    fast: { inputPerMTok: 16, outputPerMTok: 80, cacheReadPerMTok: 0.4, cacheWritePerMTok: 20, cacheWrite1hPerMTok: 32 },
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-fable-5.1",
    inputPerMTok: 10,
    outputPerMTok: 50,
    cacheReadPerMTok: 0.25,
    cacheWritePerMTok: 12.5,
    cacheWrite1hPerMTok: 20,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-mythos-5.1",
    inputPerMTok: 10,
    outputPerMTok: 50,
    cacheReadPerMTok: 0.25,
    cacheWritePerMTok: 12.5,
    cacheWrite1hPerMTok: 20,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-fable-5",
    inputPerMTok: 10,
    outputPerMTok: 50,
    cacheReadPerMTok: 1,
    cacheWritePerMTok: 12.5,
    cacheWrite1hPerMTok: 20,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-mythos-5",
    inputPerMTok: 10,
    outputPerMTok: 50,
    cacheReadPerMTok: 1,
    cacheWritePerMTok: 12.5,
    cacheWrite1hPerMTok: 20,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-opus-5.5",
    inputPerMTok: 4,
    outputPerMTok: 20,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 5,
    cacheWrite1hPerMTok: 8,
    fast: { inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.4, cacheWritePerMTok: 10, cacheWrite1hPerMTok: 16 },
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-opus-5",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    cacheWrite1hPerMTok: 10,
    fast: { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5, cacheWrite1hPerMTok: 20 },
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-opus-4.8",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    cacheWrite1hPerMTok: 10,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-opus-4.7",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    cacheWrite1hPerMTok: 10,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-opus-4.6",
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    cacheWrite1hPerMTok: 10,
    regionMultipliers: US_INFERENCE,
  },
  { model: "claude-opus-4.5", inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25, cacheWrite1hPerMTok: 10 },
  {
    model: "claude-sonnet-5.5",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    cacheWrite1hPerMTok: 4,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-sonnet-5",
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 2.5,
    cacheWrite1hPerMTok: 4,
    regionMultipliers: US_INFERENCE,
  },
  {
    model: "claude-sonnet-4.6",
    inputPerMTok: 3,
    outputPerMTok: 15,
    cacheReadPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    cacheWrite1hPerMTok: 6,
    regionMultipliers: US_INFERENCE,
  },
  { model: "claude-haiku-4.5", inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.1, cacheWritePerMTok: 1.25, cacheWrite1hPerMTok: 2 },
];

const REQUEST_CACHE = {
  turns: { requestAutomaticPromptCache: true, providerImplicitPromptCache: false, cacheRetentionRefresh: true },
} as const;

/** The sampler set a Claude id takes when no model-table row names it, on every route: the stop list alone, because Claude
 *  4.7 and later answer a non-default sampler with a 400. It bounds a router's list as a model row does, so a later point
 *  release or a new generation fails closed until the table names it. The generation roots (opus-5, sonnet-5,
 *  fable/mythos-5) take this set too, so they need no row of their own here. */
export const anthropicFamilySamplerRows = [
  {
    match: { model: CLAUDE_FAMILY },
    generation: { sampling: { stop: true } },
    evidence: {
      dated: "2026-12-14",
      cite: "platform.claude.com/docs/en/about-claude/model-deprecations (read 2026-12-13): temperature, top_p and top_k return a 400 at a non-default value on Claude 4.7 and later models; stop_sequences is a request field on every model (platform.claude.com/docs/en/api/messages/create)",
    },
  },
] as const satisfies readonly ShippedRowInput[];

export const anthropicRows = [
  {
    match: { model: CLAUDE_FAMILY },
    generation: { nativeApi: "anthropic-messages" },
    evidence: {
      dated: "2026-12-07",
      cite: 'https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk: "This compatibility layer is primarily intended to test and compare model capabilities, and is not considered a long-term or production-ready solution for most use cases"; the Messages API carries cache markers, thinking signatures and reasoning replay as the model takes them',
    },
  },
  {
    match: { model: CLAUDE_FAMILY, wire: WIRE.anthropicMessages },
    generation: { turns: { promptCacheFormat: "cache-control", marksUnderCacheMinimum: true } },
    evidence: {
      dated: "2026-12-11",
      cite: "https://platform.claude.com/docs/en/build-with-claude/prompt-caching: a Claude model on the Messages API caches the prefix up to a block's `cache_control` marker, and a prefix under the minimum cacheable length is processed uncached with no error (docs/law/anthropic-api-surface.md, prompt caching)",
    },
  },
  {
    match: { model: CLAUDE_FAMILY, provider: OPENROUTER_PROVIDER_ID },
    generation: { turns: { promptCacheFormat: "cache-control", marksUnderCacheMinimum: true } },
    evidence: {
      dated: "2026-10-05",
      cite: "https://openrouter.ai/docs/guides/best-practices/prompt-caching#anthropic-claude: OpenRouter forwards a content-part `cache_control` to Anthropic and drops a message-level one, and a block under the minimum is not cached rather than refused",
    },
  },
  {
    // Markers stay off until the connection turns caching on: NanoGPT bills a request that carries one pay-as-you-go,
    // outside a subscription, and a connection states no billing mode of its own. Turning caching on is that choice.
    match: { model: CLAUDE_FAMILY, provider: NANOGPT_PROVIDER_ID },
    generation: {
      turns: { promptCacheFormat: "cache-control", marksUnderCacheMinimum: true, promptCacheDefaultEnabled: false, cacheMarkersBillPayAsYouGo: true },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "https://docs.nano-gpt.com/api-reference/miscellaneous/prompt-caching: Claude caches only with explicit intent, inline cache_control parts included; a prefix under the route minimum succeeds and caches nothing; explicit cache controls on Chat Completions select pay-as-you-go billing and bypass subscription coverage. Probe 2026-12-06 on anthropic/claude-haiku-5.5: a marked 6,191-token prompt wrote 6,187 tokens and the repeat read 6,187 (docs/law/nanogpt-api-surface.md)",
    },
  },
  {
    match: { model: CLAUDE_FAMILY, provider: "anthropic", wire: WIRE.anthropicMessages },
    generation: REQUEST_CACHE,
    evidence: {
      dated: "2026-10-05",
      cite: "https://platform.claude.com/docs/en/build-with-claude/prompt-caching: top-level automatic cache_control is opt-in, accepts five-minute/one-hour TTL and shares explicit-cache ordering, refresh and breakpoint limits. Without an app cache control there is no provider implicit prefix cache.",
    },
  },
  {
    match: { model: CLAUDE_FAMILY, provider: OPENROUTER_PROVIDER_ID, wire: WIRE.openaiCompat },
    generation: REQUEST_CACHE,
    evidence: {
      dated: "2026-10-05",
      cite: "https://openrouter.ai/docs/guides/best-practices/prompt-caching#anthropic-claude: automatic top-level cache_control and explicit block breakpoints supported across Anthropic-compatible upstreams; default five-minute or requested one-hour retention. Sticky routing keeps a session on the upstream that holds its cache.",
    },
  },
  {
    match: {
      model: CLAUDE_FAMILY,
    },
    kind: "generation",
    generation: {
      input: ["text", "image"],
      tools: {
        parallel: true,
      },
      output: {
        maxTokens: {
          min: 1,
          max: 64_000,
        },
        structured: ["schema"],
        // Anthropic's grammar ceilings bind whichever wire carries the request (OpenRouter forwards to it): a schema
        // past them is a 400 before generation (cite below).
        structuredLimitsFrom: "anthropic-format",
        modalities: ["text"],
      },
      context: {
        window: 200_000,
      },
      reasoning: {
        displayModes: [...CLAUDE_DISPLAY_MODES],
        // SIGNED replay on BOTH routes, stated once on the family base so every Claude id inherits it: the
        // direct wire round-trips a `thinking` block with its opaque `signature`, and OpenRouter carries the
        // same material as `reasoning_details` with `format: "anthropic-claude-v1"` (it strips unsigned
        // entries). Without this cell the fail-closed `REASONING_REPLAY_FLOOR` applies and a tool loop
        // drops the model's verified reasoning on every hop.
        replay: "signed",
      },
      turns: {
        // False on the family: 4.6 and later 400 a trailing assistant row. The rows that read the table's `prefill` turn
        // it on for the 4.5-and-older ids, which continue one.
        assistantPrefill: false,
        midConversationSystem: false,
        historySystemRows: false,
        roleHandlingFloor: "strict",
        explicitPromptCache: true,
        cacheMinTokens: 4096,
      },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "docs/law/model-matrix-anthropic.md, Turn order and roles: roleHandlingFloor strict on the family base. midConversationSystem/historySystemRows stay false on the family cell as the fail-closed default: docs/law/model-matrix-anthropic.md, Turn order and roles, measured a tail and a legal mid-array system row at 200 on opus-5, opus-5-5, fable-5, fable-5-1, sonnet-5 and opus-4-8, with fable-5-2, haiku-5-5 and sonnet-5-5 measured on the system-row rows below, whose cites carry each id, 400 on haiku-4-5 for any system row (req_011CfKhZ8ALv97q91yH4eqep), and opus-5 failing a mid-array row on OpenRouter (the OpenRouter opus-5 row below). Where a system row folds, SHAPE sends the note bare: a fold inside the history leads the user message it joins, at its depth, and a trailing fold follows the latest user text (OR-11, the OpenRouter probe sweep). Depth-2 note that must end the reply with a canary word, direct: bare before the user text sonnet-5 12/15, opus-4-8 15/15 against 9/15 and 10/15 for the framed fold after it; haiku-4-5 a next-reply note 10/10 (req_011CfNequm73NFZ9tBhNJB4g…) against 2/10, a standing note 0/10 in every placement, the latest message included. structuredLimitsFrom: platform.claude.com/docs/en/build-with-claude/structured-outputs 'Schema complexity limits' (24 optional parameters, 16 parameters with union types per request, fetched 2026-10-03); live 2026-10-03 OpenRouter anthropic/claude-sonnet-5.5 pinned to Anthropic, the rpg structured state round schema: 41 optional -> 400 'too many optional parameters (41) ... limit: 24' (req_011CffjcY1wYWAdWZwDY7zPs), strict-compatible 41 unions -> 400 'limit: 16 parameters with unions' (req_011CffjcWiZm184n3SZN3B1A)",
    },
  },
  // The Messages API reads a PDF as a `document` block; the OpenAI-compatible surface refuses a file part, so only the
  // direct wire states it. Mythos Preview restates the base below.
  {
    match: { model: CLAUDE_FAMILY, provider: "anthropic", wire: WIRE.anthropicMessages },
    generation: { input: ["text", "image", "file"] },
    evidence: {
      dated: "2026-12-06",
      cite: "Models API 2026-12-06 (req_011ChkwynVGrwnX7c99sx43E, docs/law/anthropic-api-surface-replies.md): capabilities.pdf_input.supported true on every listed id; docs/law/model-matrix-anthropic.md, Limits and modalities: @ai-sdk/anthropic converts a file part with application/pdf to a document block",
    },
  },
  // Mythos Preview, a limited-access id the probe key cannot reach: its own window, thinking and cache minimum.
  {
    match: { ids: anthropicIds(({ limitedPreview }) => limitedPreview, ANTHROPIC_SPELLING.any) },
    generation: {
      input: ["text", "image"],
      output: { maxTokens: { min: 1, max: 128_000 } },
      context: { window: 1_000_000 },
      reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high", "max"], mandatory: true },
      turns: { cacheMinTokens: 2048 },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-anthropic.md (DOCS /models/overview, /build-with-claude/thinking, /build-with-claude/prompt-caching): Mythos Preview 1M window and 128K output, text and image input, adaptive thinking at efforts low to max (/build-with-claude/effort), thinking disabled answers 400, minimum cacheable prompt 2048 tokens",
    },
  },
  // What Anthropic's OpenAI-compatible surface takes for a full-set model. OpenRouter's advertised list replaces it.
  {
    match: {
      ids: anthropicIds(({ samplers }) => samplers === "full-measured" || samplers === "full-stated", ANTHROPIC_SPELLING.any),
      wire: WIRE.openaiCompat,
    },
    generation: {
      sampling: {
        temperature: ANTHROPIC_TEMPERATURE,
        topP: PROBABILITY,
        stop: true,
      },
    },
    evidence: {
      dated: "2026-10-04",
      cite: "platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk (fetched 2026-10-04): temperature 0 to 1, top_p and stop supported; presence_penalty, frequency_penalty, seed and logit_bias ignored; no top_k. the hosted-families probe sweep, OpenRouter anthropic (2026-10-03): min_p, repetition_penalty and top_a dropped upstream on every Claude id, top_k dropped on 4.6 and later",
    },
  },
  // What the Messages surface takes, for each model the table says takes the full sampler set, on any route that speaks
  // it: a router's Messages route with no model list loaded still carries a sampler. An id the table lacks stays on the
  // family's empty set, because Claude 4.7 and later answer a non-default sampler with a 400. The direct wire's measured
  // rows outrank it, and a router's advertised list replaces it within the id rows.
  {
    match: {
      ids: anthropicIds(({ samplers }) => samplers === "full-measured" || samplers === "full-stated", ANTHROPIC_SPELLING.any),
      wire: WIRE.anthropicMessages,
    },
    generation: {
      sampling: {
        temperature: ANTHROPIC_TEMPERATURE,
        topP: PROBABILITY,
        topK: ANTHROPIC_TOP_K,
        stop: true,
      },
    },
    evidence: {
      dated: "2026-12-13",
      cite: "platform.claude.com/docs/en/api/messages/create: temperature 0 to 1, top_p, top_k and stop_sequences; openrouter.ai/docs/api/api-reference/anthropic-messages/create-a-message (fetched 2026-12-13): the Messages request takes temperature, top_p, top_k and stop_sequences",
    },
  },
  // FAIL CLOSED for an unmeasured Claude id: every Claude id is prefix-bound, and a table key that runs no prefix check
  // withdraws it. Without the family row a later point release (opus-5-6, sonnet-5-6, fable-5-3) inherits its family
  // row's adaptive thinking but no `prefixBound`, so a `conversation` carry replays thinking with no `drop_block` and a
  // prefix edit is a 400. A model's own row below may restate `prefixBound` against its key's `prefixCheck`.
  {
    match: { model: CLAUDE_FAMILY },
    generation: { reasoning: { prefixBound: true } },
    evidence: {
      dated: "2026-09-27",
      cite: 'docs-derived, not live-probed (no post-2026-10-01 id exists to probe). Anthropic notice (support.claude.com article 16761192): "For models released after October 1, 2026, preserved thinking will apply to all API accounts". platform.claude.com/docs/en/build-with-claude/preserved-thinking (fetched 2026-09-27): "Claude Mythos 5.1 and models before Claude Fable 5.1 don\'t run the prefix check" (the table\'s `prefixCheck`), and "Models that don\'t run the prefix check accept the object and report only model-check drops, so one request body works across models", so drop_block on an id that turns out unchecked costs nothing on the direct wire',
    },
  },
  {
    match: { ids: anthropicIds(({ prefixCheck }) => !prefixCheck, ANTHROPIC_SPELLING.any) },
    generation: { reasoning: { prefixBound: false } },
    evidence: {
      dated: "2026-12-13",
      cite: "platform.claude.com/docs/en/build-with-claude/preserved-thinking (fetched 2026-09-27): \"Claude Mythos 5.1 and models before Claude Fable 5.1 don't run the prefix check\"; the table's retired keys come from platform.claude.com/docs/en/about-claude/model-deprecations (read 2026-12-13)",
    },
  },
  {
    match: {
      model: "^(anthropic/)?claude[-/].*opus-5",
    },
    generation: {
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      // The SDK's `rejectsThinkingDisabledAboveHighEffort` needs no `mandatory`: our wire sends `effort` only when
      // reasoning is ENABLED (chat.ts), so the disabled+xhigh combination the SDK lowers is unreachable. This regex
      // ALSO matches `opus-5-5`: Opus 5.5 shares every fact stated here, and the row below states what differs (it
      // would 400 on this row alone).
      output: {
        maxTokens: {
          min: 1,
          max: 128_000,
        },
      },
      context: {
        window: 1_000_000,
      },
      turns: {
        cacheMinTokens: 512,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "@ai-sdk/anthropic@4.0.119 getModelCapabilities (re-read 2026-12-12), the claude-opus-5 entry: supportsAdaptiveThinking, supportsXhighEffort, rejectsSamplingParameters: true; Models API 2026-09-23 max_input_tokens 1,000,000 / max_tokens 128,000 / thinking adaptive only (opus-5 req_011CfKrpkFiR5L4pT2WAm3oB, opus-5-5 req_011CfKrpmWsQRi4sLnPujdx9); cacheMinTokens 512 = a 555-token prefix cached and a 504-token one did not (opus-5 req_011CfKrvqD3Be1mTJTWssMeJ / req_011CfKrudXJBP64sXedecYct, opus-5-5 req_011CfKrw9dKMDf2PWQv4YasA / req_011CfKruzHTfrbWs8aMaoosm)",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-5.5"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      reasoning: {
        // Thinking CANNOT be disabled at any effort (Opus 5 allows it at `high` or below): `{type:"disabled"}` and a
        // `budget_tokens` form both 400, so the funnel clamps an explicit `none` UP with `reasoning_mandatory_clamp`.
        // Effort is the only depth control; an unset effort takes the house default (`ADAPTIVE_DEFAULT_EFFORT`).
        mandatory: true,
        // Replayed thinking is bound to the conversation prefix (preserved thinking), so a carried block asks the
        // API to drop itself on a prefix mismatch instead of a 400.
        prefixBound: true,
      },
      // Forced `tool_choice` (`any` / `tool`) 400s on this model; Opus 5 accepts both.
      // A `tools` cell restates `parallel`: a sub-fact alone is refused at parse (the cell means "accepts tools[]").
      tools: {
        parallel: true,
        requiredChoice: false,
        namedChoice: false,
      },
    },
    evidence: {
      dated: "2026-09-22",
      cite: 'live 2026-09-22 direct claude-opus-5-5: thinking.type disabled -> 400 "not supported for this model" (req_011CfKDSu4dFAHQSAt8Sttn6); tool_choice any -> 400 (req_011CfKDSuxTCH6PtrxUkqCvf); OpenRouter anthropic/claude-opus-5.5 tool_choice required -> upstream 400 (req_011CfKDWYL4K21BXuXPJ4eKU); prefixBound = preserved thinking per the Claude API model-migration notes (the 400 lands on accounts created from 2026-08-31; this key predates it: edited-prefix replay 200 req_011CfKs6JMgTb3Y9up4Y1F3N, drop_block accepted req_011CfKs6a4VLio7HdQpBMWwz)',
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-4.8"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
        // Thinking is off unless the request turns it on.
        defaultEnabled: false,
      },
      output: {
        maxTokens: {
          min: 1,
          max: 128_000,
        },
      },
      context: {
        window: 1_000_000,
      },
      turns: {
        cacheMinTokens: 1024,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "Models API 2026-09-23 max_input_tokens 1,000,000 / max_tokens 128,000 / thinking adaptive only (req_011CfKrpnME92ak8htGAZfQK); thinking default off: a request with no thinking field answers with a text block only on claude-opus-4-8 (two calls on a reasoning prompt, req_011Chmc3uAemFKJKBMe3x5xT, req_011Chmc41MieieveT614gk9u), where claude-haiku-5-5, which thinks unasked, answers the reasoning prompt with a thinking block (req_011Chmc3eaJpyrSHa9XeYdA3, req_011Chmc3j5RktT7iGzfDiPeL; docs/law/anthropic-api-surface.md, Sampler probe capture)",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-4.7"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
        // Thinking is off unless the request turns it on.
        defaultEnabled: false,
      },
      output: {
        maxTokens: {
          min: 1,
          max: 128_000,
        },
      },
      context: {
        window: 1_000_000,
      },
      turns: {
        cacheMinTokens: 2048,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "Models API 2026-09-23 max_input_tokens 1,000,000 / max_tokens 128,000 / thinking adaptive only (req_011CfKrpo1QuJJXt5KDz6ZRQ); thinking default off: a request with no thinking field answers with a text block only on claude-opus-4-7 (two calls on a reasoning prompt, req_011Chmc3oJg4x5qWnM982UPR, req_011Chmc3rBZWGJruDkSGPaiC), where claude-haiku-5-5, which thinks unasked, answers the reasoning prompt with a thinking block (req_011Chmc3eaJpyrSHa9XeYdA3, req_011Chmc3j5RktT7iGzfDiPeL; docs/law/anthropic-api-surface.md, Sampler probe capture)",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-4.5", "claude-opus-4.6"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "max"],
        // Thinking is off unless the request turns it on.
        defaultEnabled: false,
      },
      turns: {
        cacheMinTokens: 4096,
      },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "thinking default Off for Opus 4.5 and Opus 4.6: platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting per-model table (fetched 2026-09-25); Opus 4.6 effort low to max, no xhigh: platform.claude.com/docs/en/build-with-claude/effort levels table and supported models (fetched 2026-09-25)",
    },
  },
  // The Sonnet 5 family and the two 4.x Sonnets share these facts.
  {
    match: {
      model: "^(anthropic/)?claude[-/].*sonnet-5",
    },
    generation: {
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "max"],
        // Thinking is off unless the request turns it on (Sonnet 5 restates its own default below).
        defaultEnabled: false,
      },
      turns: {
        cacheMinTokens: 1024,
      },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "thinking default Off for Sonnet 4.5 and Sonnet 4.6: platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting per-model table (fetched 2026-09-25); Sonnet 4.6 effort low to max, no xhigh: platform.claude.com/docs/en/build-with-claude/effort levels table and supported models (fetched 2026-09-25)",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-sonnet-4.5", "claude-sonnet-4.6"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "max"],
        // Thinking is off unless the request turns it on (Sonnet 5 restates its own default below).
        defaultEnabled: false,
      },
      turns: {
        cacheMinTokens: 1024,
      },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "thinking default Off for Sonnet 4.5 and Sonnet 4.6: platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting per-model table (fetched 2026-09-25); Sonnet 4.6 effort low to max, no xhigh: platform.claude.com/docs/en/build-with-claude/effort levels table and supported models (fetched 2026-09-25)",
    },
  },
  // The 4.6 generation runs the 1M window and 128k output; the 4.5 ids the two rows above also match keep the family's
  // 200k / 64k.
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-4.6", "claude-sonnet-4.6"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      output: {
        maxTokens: {
          min: 1,
          max: 128_000,
        },
      },
      context: {
        window: 1_000_000,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "Models API 2026-12-06 (req_011ChkwynVGrwnX7c99sx43E, docs/law/anthropic-api-surface-replies.md): claude-opus-4-6 and claude-sonnet-4-6 max_input_tokens 1,000,000 / max_tokens 128,000; platform.claude.com/docs/en/models/overview",
    },
  },
  {
    match: {
      model: "^(anthropic/)?claude[-/].*sonnet-5",
    },
    generation: {
      // Sonnet 5 thinks adaptively only, and by default (the shared sonnet row above states effort and a default
      // off for 4.5/4.6).
      reasoning: {
        mode: "adaptive",
        defaultEnabled: true,
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      output: {
        maxTokens: {
          min: 1,
          max: 128_000,
        },
      },
      context: {
        window: 1_000_000,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "@ai-sdk/anthropic@4.0.119 getModelCapabilities (re-read 2026-12-12): rejectsSamplingParameters true for claude-sonnet-5, false for claude-sonnet-4-6; Models API 2026-09-23 max_input_tokens 1,000,000 / max_tokens 128,000 / thinking adaptive only (req_011CfKrpqBszB95ktdqBoGas); thinking default On for Sonnet 5: platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting per-model table (fetched 2026-09-25); Sonnet 5 effort includes xhigh: platform.claude.com/docs/en/build-with-claude/effort levels table and supported models (fetched 2026-09-25)",
    },
  },
  {
    match: { ids: anthropicIdsOf(["claude-sonnet-5.5"], ANTHROPIC_SPELLING.any), provider: "anthropic", wire: WIRE.anthropicMessages },
    generation: { reasoning: { offMode: "between-tools", displayModes: [...REASONING_DISPLAY_MODES] } },
    evidence: {
      dated: "2026-11-09",
      cite: "https://platform.claude.com/docs/en/models/sonnet-5-5/whats-new-sonnet-5-5 and https://platform.claude.com/docs/en/build-with-claude/thinking: Sonnet 5.5 returns progress blocks under between_tools and supports adaptive display updates under the documented beta.",
    },
  },
  // The sonnet-5 row above ALSO matches `sonnet-5-5` and states facts it shares (adaptive on by default, the full
  // effort ladder, no sampling knobs, 1M / 128k). This row states what differs; anchored so `sonnet-5` keeps its own.
  {
    match: {
      ids: anthropicIdsOf(["claude-sonnet-5.5"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      reasoning: {
        // Preserved thinking: a replayed block is bound to its conversation prefix (and to the account that made it).
        prefixBound: true,
      },
      // Forced `tool_choice` (`any` / `tool`) 400s, token counting included; Sonnet 5 accepts both.
      // A `tools` cell restates `parallel`: a sub-fact alone is refused at parse (the cell means "accepts tools[]").
      tools: {
        parallel: true,
        requiredChoice: false,
        namedChoice: false,
      },
      turns: {
        cacheMinTokens: 512,
      },
    },
    evidence: {
      dated: "2026-10-03",
      cite: 'live direct claude-sonnet-5-5 (OR-14, the OpenRouter probe sweep): thinking.type disabled -> 400 "To turn thinking off on this model, send thinking between_tools" (req_011CfeUA7wctvT9Pa9oaZnHD); between_tools 200 with effort unset (req_011CfeUA8jVZwQNGQKWPTq2N), low (req_011CfeUADxX1jd8kEmts1woo), medium (req_011CfeUAK4cL9oHczQzQGGwD), high (req_011CfeUAPwJC8aZtaoUikmQR); between_tools + effort xhigh -> 400 (req_011CfeUAUbLStUnuvrv1mHRB); between_tools + display -> 400 "Extra inputs are not permitted" (req_011CfeUAVGH3K5Qg7ufuZvif); tool_choice any -> 400 (req_011CfeUAVwCQFMLuBvdJ93kp); a 523-token cached prefix wrote the cache and a 465-token one did not (req_011CfeUAucVJZ9Q7cc81vNBs / req_011CfeUAqn4QL24j2g3tAKU2). Docs: platform.claude.com/docs/en/models/sonnet-5-5/migration-guide (fetched 2026-10-03) "Turn off up-front thinking", "Forced tool use is not supported", "Thinking blocks are tied to the model and the conversation" (prefix-bound on accounts created from 2026-08-31, account-bound everywhere), prompt-caching minimum 512; platform.claude.com/docs/en/models/sonnet-5-5/overview: 1M context, 128K output, default effort high',
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-4.5", "claude-sonnet-4.5"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      // Extended thinking only: `thinking: {type: "enabled", budget_tokens}`; `adaptive` is a 400. The budget stays
      // below the 64k output cap, which the SDK enforces on `max_tokens` + budget.
      reasoning: {
        mode: "budget",
        budgetRange: {
          min: 1024,
          max: 63_000,
        },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "Opus 4.5 and Sonnet 4.5 Extended only, adaptive rejected with 400: platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting per-model table (fetched 2026-09-25); Opus 4.5 is the one extended-only model that takes effort, alongside budget_tokens, and Sonnet 4.5 takes none: platform.claude.com/docs/en/build-with-claude/effort levels table and supported models (fetched 2026-09-25)",
    },
  },
  // The Messages API's `output_config.effort` rides beside the budget on Opus 4.5. Direct only: no other route of this
  // model has been read sending it.
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-4.5"], ANTHROPIC_SPELLING.direct),
      provider: "anthropic",
    },
    generation: {
      reasoning: {
        budgetEffortLevels: ["low", "medium", "high"],
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: "platform.claude.com/docs/en/build-with-claude/effort (read 2026-12-07): supported models list claude-opus-4-5-20251101; 'On Claude Opus 4.5, the only extended-thinking-only model that supports effort, it works alongside budget_tokens'; the levels table lists max and xhigh on other models only, so Opus 4.5 takes low, medium and high",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-haiku-5.5"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      // Adaptive thinking runs unless a turn turns it off, and `disabled` is accepted, so it is not mandatory.
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
        defaultEnabled: true,
        mandatory: false,
      },
      output: {
        maxTokens: {
          min: 1,
          max: 128_000,
        },
      },
      context: {
        window: 1_000_000,
      },
      turns: {
        cacheMinTokens: 512,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "Models API 2026-12-06 (req_011ChkwynVGrwnX7c99sx43E, docs/law/anthropic-api-surface-replies.md): claude-haiku-5-5 max_input_tokens 1,000,000 / max_tokens 128,000, thinking types adaptive and disabled, effort low, medium, high, xhigh and max; platform.claude.com/docs/en/models/haiku-5-5/overview (adaptive thinking on by default) and platform.claude.com/docs/en/build-with-claude/effort; cacheMinTokens: openrouter.ai/docs/guides/best-practices/prompt-caching, Minimum token requirements (fetched 2026-12-05): 512 tokens for Claude Haiku 5.5, citing platform.claude.com/docs/en/build-with-claude/prompt-caching#cache-limitations",
    },
  },
  // The prompt-cache minimums of ids no other row restates, which would otherwise read the 4096 family default.
  {
    match: {
      ids: anthropicIds(({ smallCacheMinimum }) => smallCacheMinimum, ANTHROPIC_SPELLING.any),
    },
    generation: {
      turns: {
        cacheMinTokens: 1024,
      },
    },
    evidence: {
      dated: "2026-12-05",
      cite: "openrouter.ai/docs/guides/best-practices/prompt-caching, Minimum token requirements (fetched 2026-12-05): 1,024 tokens for Claude Opus 4.1, Claude Opus 4 and Claude Sonnet 4, citing platform.claude.com/docs/en/build-with-claude/prompt-caching#cache-limitations",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-haiku-4.5"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      // Extended thinking with a token budget (`thinking: {type: "enabled", budget_tokens}`) and no effort. The
      // budget stays below the 64k output cap, which the SDK enforces on `max_tokens` + budget.
      reasoning: {
        mode: "budget",
        enabled: true,
        budgetRange: {
          min: 1024,
          max: 63_000,
        },
        // Thinking is off unless the request turns it on.
        defaultEnabled: false,
      },
      output: {
        maxTokens: {
          min: 1,
          max: 64_000,
        },
      },
      turns: {
        cacheMinTokens: 4096,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "Models API 2026-09-23 claude-haiku-4-5: max_input_tokens 200,000 / max_tokens 64,000 / thinking enabled (budget), adaptive and effort unsupported (req_011CfKrpqx2Hs1U4Rg1DZ9C6); direct budget_tokens 1024 -> 200 with a thinking block (req_011CfKrzCmQjgUPfUvzv1MBC); thinking default Off for Haiku 4.5: platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting per-model table (fetched 2026-09-25)",
    },
  },
  {
    match: {
      model: "^(anthropic/)?claude[-/].*(fable|mythos)-5",
    },
    generation: {
      reasoning: {
        mode: "adaptive",
        enabled: true,
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
        // Thinking CANNOT be disabled on Fable (measured on both routes): the funnel clamps an
        // effort `none`/absent intent UP to the lowest level with `reasoning_mandatory_clamp` instead of the
        // direct wire 400-ing (the OpenRouter replay belt catches it there; the direct wire has no belt).
        mandatory: true,
      },
      output: {
        maxTokens: {
          min: 1,
          max: 128_000,
        },
      },
      context: {
        window: 1_000_000,
      },
      turns: {
        cacheMinTokens: 512,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "Models API 2026-09-23 max_input_tokens 1,000,000 / max_tokens 128,000 / thinking adaptive only (fable-5 req_011CfKrpofqzmcm2uuqUF1FC, fable-5-1 req_011CfKrppViCfcxQkR1Qiurp); mandatory = direct claude-fable-5-1 thinking.type: disabled → 400 'not supported for this model' (2026-09-19 req_011CfE8JTmHYvCZudukFufdG; 2026-09-20 probe anth-fable-disabled req_011CfEBkabcoxXWyouHdYDxY), OpenRouter 'Reasoning is mandatory for this endpoint' (2026-09-19)",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-fable-5.1", "claude-mythos-5.1"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      // Replayed thinking is bound to the conversation prefix on the 5.1 point releases (preserved thinking).
      reasoning: {
        prefixBound: true,
      },
      // The 5.1 point releases 400 a forced `tool_choice` (`any` / `tool`); Fable 5 and Mythos 5 accept it, which is
      // why this is its own row and not a cell on the family row above.
      // A `tools` cell restates `parallel`: a sub-fact alone is refused at parse (the cell means "accepts tools[]").
      tools: {
        parallel: true,
        requiredChoice: false,
        namedChoice: false,
      },
    },
    evidence: {
      dated: "2026-09-22",
      cite: 'live 2026-09-22 direct claude-fable-5-1: tool_choice any -> 400 "tool_choice: type tool and any are not supported for this model" (req_011CfKDSt2rkNRQpvSiYH8Ly); OpenRouter anthropic/claude-fable-5.1 tool_choice required -> upstream 400 (req_011CfKDWRATCcLYJ3wtdrpip); control claude-fable-5 tool_choice any -> 200 (req_011CfKDUqhmXPSzWjeFHjxyM). Mythos 5.1 per Anthropic docs (not available on this account); prefixBound = preserved thinking per the Claude API model-migration notes (drop_block accepted on fable-5-1: req_011CfKs7QaWYrtm7Zhq5SnGE). Open question for the owner: platform.claude.com/docs/en/build-with-claude/preserved-thinking (fetched 2026-09-27) says "Claude Mythos 5.1 and models before Claude Fable 5.1 don\'t run the prefix check", so prefixBound on mythos-5-1 is conservative, docs-derived, not live-probed',
    },
  },
  // Fable 5.2 and Mythos 5.2 400 a forced `tool_choice` as the 5.1 point releases do. Mythos 5.2 states it from the docs:
  // the probe key has no access to it.
  // A `tools` cell restates `parallel`: a sub-fact alone is refused at parse (the cell means "accepts tools[]").
  {
    match: {
      ids: anthropicIdsOf(["claude-fable-5.2", "claude-mythos-5.2"], ANTHROPIC_SPELLING.any),
    },
    generation: {
      tools: {
        parallel: true,
        requiredChoice: false,
        namedChoice: false,
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: 'live direct claude-fable-5-2 tool_choice tool -> 400 "tool_choice: type "tool" and "any" are not supported for this model." (req_011ChkwzXMDyrVVrJ3oUL89c, docs/law/anthropic-api-surface-replies.md); control claude-haiku-5-5 -> 200 (req_011ChkwzZGKcwnYDV8NX2AXm); claude-mythos-5-2 -> 404, no access (req_011ChkwzY77tYPCGPdVyx31A). Mythos 5.2: platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools (fetched 2026-12-07) "Claude Fable 5.2, Claude Mythos 5.2, Claude Opus 5.5, Claude Sonnet 5.5, Claude Fable 5.1, and Claude Mythos 5.1: any and tool return a 400 error"; platform.claude.com/docs/en/build-with-claude/thinking "Response prefill and forced tool use" names the same six',
    },
  },
  // These write progress updates before a tool call under the display beta, as Sonnet 5.5 does (its own row).
  {
    match: {
      ids: anthropicIds(({ displayUpdates }) => displayUpdates, ANTHROPIC_SPELLING.direct),
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: { reasoning: { displayModes: [...REASONING_DISPLAY_MODES] } },
    evidence: {
      dated: "2026-12-07",
      cite: 'platform.claude.com/docs/en/build-with-claude/thinking (fetched 2026-12-07): progress updates (display "updates", beta thinking-display-updates-2026-08-18) are written by Fable 5.2, Mythos 5.2, Fable 5.1, Mythos 5.1, Opus 5.5, Sonnet 5.5 and Fable 5. docs/law/model-matrix-anthropic.md, Probe capture: claude-fable-5-2 (req_011Chn3xSNEcAmWd5SE9fBHL) and claude-opus-5-5 (req_011Chn3xVzm9E6YLNvyQkQhC) answer 200 to adaptive thinking with display updates under the beta',
    },
  },
  // The direct API runs fast mode on these ids only; every other model answers `speed` with a 400.
  {
    match: {
      ids: anthropicIds(({ fastMode }) => fastMode, ANTHROPIC_SPELLING.any),
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: { fastMode: true },
    evidence: {
      dated: "2026-12-06",
      cite: 'https://platform.claude.com/docs/en/about-claude/pricing#fast-mode-pricing: fast mode is available for Claude Fable 5.2, Claude Mythos 5.2, Claude Opus 5.5 and Claude Opus 5; live claude-opus-5-5 speed fast -> 200 usage.speed "fast" (req_011ChkwzfUNwLQTDLx5MZXCy), claude-haiku-5-5 -> 400 "does not support the `speed` parameter" (req_011Chkwzh1eVHbzLQc7p9FTF), docs/law/anthropic-api-surface-replies.md',
    },
  },
  // Every Claude id from 4.6 on takes a pinned region, and the models before it are table keys that withdraw it, so a new
  // id keeps the user's residency choice instead of dropping it.
  {
    match: { model: "^claude-", provider: "anthropic", wire: WIRE.anthropicMessages },
    generation: { inferenceGeo: true },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/anthropic-api-surface.md, request fields: inference_geo defaults to the workspace's default_inference_geo, and models before Claude 4.6 answer 400. docs/law/anthropic-api-surface-replies.md, Probe capture: claude-haiku-5-5 inference_geo us -> 200 (req_011ChkwzhZ9FpKSz66AVNqwU); claude-haiku-4-5 -> 400 'does not support inference_geo' (req_011Chkwzo3YFNSZpaJthYSHA)",
    },
  },
  {
    match: {
      ids: anthropicIds(({ inferenceRegion }) => !inferenceRegion, ANTHROPIC_SPELLING.direct),
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: { inferenceGeo: false },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/anthropic-api-surface.md, request fields: inference_geo defaults to the workspace's default_inference_geo, and models before Claude 4.6 answer 400. docs/law/anthropic-api-surface-replies.md, Probe capture: claude-haiku-5-5 inference_geo us -> 200 (req_011ChkwzhZ9FpKSz66AVNqwU); claude-haiku-4-5 -> 400 'does not support inference_geo' (req_011Chkwzo3YFNSZpaJthYSHA)",
    },
  },
  {
    match: {
      ids: anthropicIdsOf(["claude-opus-4.8"], ANTHROPIC_SPELLING.any),
      wire: WIRE.agentSdk,
    },
    generation: {
      turns: {
        midConversationSystem: true,
        roleHandlingFloor: "slotted",
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "docs/law/model-matrix-anthropic.md, Turn order and roles: wire-tested, only Opus 4.8 on the anthropic-cli shape; the tail row rides the hook (obeyed 2/2). Floor slotted so the level keeps it (docs/law/model-matrix-anthropic.md, Turn order and roles)",
    },
  },
  // The Claude runtime replays a seeded transcript attachment as its own mid-conversation `system` message, so a history
  // system row rides natively here too, in the slot the Messages API takes (after a user turn) and nowhere else.
  {
    match: {
      ids: anthropicIds(({ systemRow }) => systemRow !== "unmeasured", ANTHROPIC_SPELLING.any),
      wire: WIRE.agentSdk,
    },
    generation: {
      turns: {
        historySystemRows: true,
        roleHandlingFloor: "slotted",
      },
    },
    evidence: {
      dated: "2026-12-11",
      cite: 'SDK 0.3.306 runtime behind a capture proxy with the production child env (env.ts ISOLATION_PINS) and a neutral cwd: an `attachment` transcript entry with `rendered` and `renderedRole: "system"`, chained by parentUuid after a user entry, is sent as a `{role: "system"}` message at that position, its text inside a `<system-reminder>` wrapper the runtime always adds, and adjacent system attachments merge into one message joined by a blank line; chained after an assistant entry it is moved to the tail. Live direct, the slot rule on the same models: a system row after a user turn 200 on claude-sonnet-5-5 (req_011ChvRut6JW7KWVUmckF1aH) and claude-opus-5-5 (req_011ChvRv4NBz6rvDyxxfDa2H), after an assistant turn 400 \'role system must follow a user message\' (req_011ChvRuwFouCdRseZPRM4eT, req_011ChvRv74fVf81r76PSCDtV); a system row below a cached 9,683-token prefix read all of it (req_011ChvRv1NcEUWydsmUpo7vg, req_011ChvRvA318GTGANsLqLfWn). Sonnet 5 re-probed 2026-12-11 on every wire that states this list (tests/inference/live/system-row-sonnet-5.int.test.ts, agent-sdk-system-row.int.test.ts): a [u,S,a,u] row was answered, agent-sdk through the real runtime on the probe key (the runtime returns no request id). That live call proves acceptance only, since a refused role fails the turn and the body is not visible; the placement in place on agent-sdk is inferred from the capture-proxy probe above, where the runtime places the row the same way for any model. Not obeyed there: the reply was a generic greeting, an observation, not a capability.',
    },
  },
  // The Claude runtime cannot spell Sonnet 5.5's off: an off turn there clamps up instead of sending `disabled`.
  {
    match: {
      ids: anthropicIdsOf(["claude-sonnet-5.5"], ANTHROPIC_SPELLING.any),
      wire: WIRE.agentSdk,
    },
    generation: {
      reasoning: {
        mandatory: true,
      },
    },
    evidence: {
      dated: "2026-11-09",
      cite: "Loopback Messages capture on SDK 0.3.306 and 0.3.319: the supported disabled option emitted adaptive thinking for Sonnet 5.5. CLI 2.1.319 rejected --thinking=between_tools. SDK 0.3.319 exposes only adaptive, enabled and disabled. https://platform.claude.com/docs/en/models/sonnet-5-5/whats-new-sonnet-5-5 documents the native Messages off mode.",
    },
  },
  // The sampler refusals that belong to the model, matched by id alone so every route that serves it states them: a
  // router's list that restates the sampler set cannot erase them. Each model's entry in the table names its sets.
  {
    match: { ids: anthropicIds(({ exclusiveSamplers }) => exclusiveSamplers === "temperature-or-top-p", ANTHROPIC_SPELLING.any) },
    generation: { exclusiveSamplers: EXCLUSIVE_SAMPLER_SETS["temperature-or-top-p"] },
    evidence: {
      dated: "2026-12-05",
      cite: "docs/law/anthropic-api-surface.md, sampler probe: temperature with top_p -> 400 'cannot both be specified for this model' on claude-sonnet-4-6 (req_011Chj2kA6UkA16QGAyLnZL6), each knob alone 200 on claude-sonnet-4-6, claude-opus-4-6, claude-opus-4-5-20251101 and claude-haiku-4-5-20251001; Claude 3.x, Sonnet 4 and Opus 4 took the pair and are retired, and Opus 4.1 and Sonnet 4.5 refused it and are retired (platform.claude.com/docs/en/release-notes/overview, read 2026-12-13)",
    },
  },
  // The Messages SDK's own rule, not the model's: it drops `top_p` beside `temperature` on every id holding `claude-`,
  // a vendor prefix included, so on that wire such an id that takes both still sends one, and the funnel names the drop
  // before the SDK hides it.
  {
    match: { model: SDK_CLAUDE_ID, wire: WIRE.anthropicMessages },
    generation: { exclusiveSamplers: EXCLUSIVE_SAMPLER_SETS["temperature-or-top-p"] },
    evidence: {
      dated: "2026-12-13",
      cite: "@ai-sdk/anthropic@4.0.119 dist/index.js prepareRequest: isAnthropicModel = isKnownModel || modelId.includes('claude-'); with thinking off, topP beside temperature is set undefined with an 'unsupported' warning",
    },
  },
  {
    match: { ids: anthropicIds(({ offOnlySamplers }) => offOnlySamplers === "temperature-and-top-k", ANTHROPIC_SPELLING.any) },
    generation: { reasoning: { offOnlySamplers: [...OFF_ONLY_SAMPLER_SETS["temperature-and-top-k"]] } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-anthropic.md Probe capture 2026-12-06: claude-haiku-4-5 enabled thinking + temperature -> 400 'may only be set to 1 when thinking is enabled' (req_011ChmFJK4XetsR7BpppACmF), + top_k -> 400 'must be unset when thinking is enabled' (req_011ChmFJNvCcL9QnjTPuRRq8), + top_p 0.97 -> 200 (req_011ChmFJKanK78NZJoKf9de6); claude-sonnet-4-6 adaptive + temperature -> 400 (req_011ChmFJQwjwiD1cUTTYwP83)",
    },
  },
  // The models that take the stop list and refuse every other sampler, on every route that serves them: a router's
  // list that names temperature cannot grant it. The measured rows restate the direct wire's set with its receipts.
  {
    match: { ids: anthropicIds(({ samplers }) => samplers === "stop-measured" || samplers === "stop-stated", ANTHROPIC_SPELLING.any) },
    generation: {
      sampling: {
        stop: true,
      },
    },
    evidence: {
      dated: "2026-12-13",
      cite: 'docs/law/anthropic-api-surface.md, sampler probe: temperature, top_p and top_k each 400 and stop_sequences 200 on claude-opus-4-7, claude-opus-4-8, claude-opus-5, claude-opus-5-5, claude-sonnet-5, claude-sonnet-5-5, claude-fable-5, claude-fable-5-1, claude-fable-5-2 and claude-haiku-5-5 (2026-12-05); platform.claude.com/docs/en/build-with-claude/thinking "Sampling parameters" (fetched 2026-12-07): on Claude Mythos 5.2, 5.1 and 5 non-default temperature, top_p or top_k return a 400; platform.claude.com/docs/en/about-claude/model-deprecations (read 2026-12-13): temperature, top_p and top_k return a 400 at a non-default value on Claude 4.7 and later models and Claude Mythos Preview; @ai-sdk/anthropic@4.0.119 getModelCapabilities (re-read 2026-12-12): rejectsSamplingParameters true on claude-opus-4-7, claude-opus-4-8, claude-fable-5 and claude-fable-5-1; stop_sequences is a request field on every model (platform.claude.com/docs/en/api/messages/create)',
    },
  },
  // The routes where a prefix edit cannot fail a carried turn. OpenRouter is not one: its chat-completions body
  // has no `block_binding` field, so a prefix-bound model there keeps its thinking inside one turn.
  {
    match: {
      model: CLAUDE_FAMILY,
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: {
      reasoning: {
        prefixEditSafe: true,
      },
    },
    evidence: {
      dated: "2026-09-27",
      cite: "the direct wire sends thinking.block_binding.prefix_mismatch_behavior drop_block beside adaptive thinking on every carry above off (backends/anthropic-messages/chat.ts withBlockBinding); @ai-sdk/anthropic@4.0.119 (re-read 2026-12-12): the provider options' adaptive thinking arm admits blockBinding, the request builder maps it to block_binding and adds the thinking-binding-controls-2026-08-01 beta, and the enabled, disabled and between_tools arms carry no blockBinding, so the SDK strips it there; a fourth arm with no thinking type carries blockBinding alone. Live: drop_block accepted on opus-5-5 (req_011CfKs6a4VLio7HdQpBMWwz) and fable-5-1 (req_011CfKs7QaWYrtm7Zhq5SnGE); OR-10 (the OpenRouter probe sweep): each prefix_binding_mismatch drop returned 200",
    },
  },
  {
    match: {
      model: CLAUDE_FAMILY,
      wire: WIRE.agentSdk,
    },
    generation: {
      reasoning: {
        prefixEditSafe: true,
      },
    },
    evidence: {
      dated: "2026-09-27",
      cite: 'the Claude runtime builds its own requests and our history carries no thinking into it (backends/agent-sdk/turn-input.ts renders a reasoning part as [reasoning omitted]); platform.claude.com/docs/en/build-with-claude/preserved-thinking (fetched 2026-09-27): "Nothing changes for you if Claude Code, claude.ai, Claude Managed Agents, or the Claude Agent SDK builds your requests". Docs-derived, not live-probed',
    },
  },
  {
    match: {
      ids: anthropicIds(({ systemRow }) => systemRow !== "unmeasured", ANTHROPIC_SPELLING.any),
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: {
      turns: {
        clearAt: true,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "live direct, beta mid-conversation-system-clear-at-2026-08-21: a clear_at system row is gone at the next user message (reply NONE) on opus-5 (req_011CfKVUJD3ipkDBURp19sXj), opus-5-5 (req_011CfKVV2k9iHSqTPHcwRNSD), opus-4-8 (req_011CfKVVYX44YTjbwoAKYo99), fable-5 (req_011CfKVWNKfLpeGjNyZnEYbX), fable-5-1 (req_011CfKVY2ydLzekGz4ukQwLX), sonnet-5 (req_011CfKVYxTo2sfGmeVp7nPQx), sonnet-5-5 (2026-10-03 OR-14: req_011CfeVdmrHrKtduD5GVqjo1); the same row without clear_at stays visible (req_011CfKVUr4Dc8kxdC8cnp66P; sonnet-5-5 req_011CfeVdqBhcB4PRV9Cfhnca); haiku-5-5 (2026-12-06, a [u,S,a,u] row with a code word, replied NONE with clear_at req_011ChmbpUB8NArTKztr9q24g and PELICAN without req_011ChmbpX5FW6vfbkHkWotfx) and fable-5-2 (NONE req_011Chmbpa8ZFKVYr7FMY3k22, PELICAN req_011ChmbpdFpvWNnDqWwDTmKp). Other Claude ids are unmeasured and stay off",
    },
  },
  {
    match: {
      ids: anthropicIds(({ systemRow }) => systemRow !== "unmeasured", ANTHROPIC_SPELLING.any),
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: {
      turns: {
        historySystemRows: true,
        roleHandlingFloor: "slotted",
      },
    },
    evidence: {
      dated: "2026-09-24",
      cite: "docs/law/model-matrix-anthropic.md, Turn order and roles, handling (b), direct, n=3 per cell: a tail system row and a legal-slot [u,S,a] row return 200 on opus-5 (req_011CfKhAEdeEh6hy5HbSgemF…), opus-5-5 (req_011CfKhJ4rzXWr39mUEhXSKo…), fable-5 (req_011CfKhJ4omUcAHiNHB3tvWb…), fable-5-1 (req_011CfKhJ4omHQU8PuX1mRUEn…), sonnet-5 (req_011CfKhYub3yrLNLnBRDfNb4…), opus-4-8 (req_011CfKhYuVMPxhZ1UbNk9JiX…), sonnet-5-5 (2026-10-03 OR-14, n=5: a legal [u,S,a,u] row 200 and obeyed 5/5, req_011CfeVd2QMtYA1exFrnYvM5…); an illegal [a,S,u] slot 400s (req_011CfKZSZSFUfW1Jdarpf5Cb; sonnet-5-5 req_011CfeVdm98SFU7fZYvwh6cm), so the floor is slotted. haiku-4-5 400s any system row (req_011CfKhZ8ALv97q91yH4eqep) and is not on this row. Obeyed, not only accepted (OR-11, 2026-09-24, an override in a depth-2 [u,S,a,u] row, unrelated question): sonnet-5 5/6 (req_011CfNXR4GKK4kk4M38AEE5h…), opus-4-8 5/5 (req_011CfNXSh1w73PuN9rFBMZ1W…), control opus-5-5 5/5 (req_011CfNXU8pF5RGPWKi63ZvEu…); the same note folded to user text in a framed block after it: sonnet-5 1/5, opus-4-8 0/5; the shipped bare fold before the user text carries it 12/15 and 15/15 (OR-11 leg 2), about as well as the row. The tail fact is the tail-system rows' haiku-5-5 and fable-5-2 (live direct, docs/law/anthropic-api-surface-replies.md probe capture): a tail [u,a,u,S] and a mid-array [u,S,a,u] row return 200 on claude-haiku-5-5 (req_011Chkx2wMf5vkiraeRbt4VE, req_011Chkx2zYQDwT7HiKWQj5Xv) and claude-fable-5-2 (req_011Chkx34LMYEknFy9PW5Vux, req_011Chkx37jVnSnKE4HAkUCA9); a row after an assistant row 400s on both (req_011Chkx13Sia1CjyUcXhKAME, req_011Chkx13wV9NXaE6Xv7b5zG). Sonnet 5 re-probed 2026-12-11 on every wire that states this list (tests/inference/live/system-row-sonnet-5.int.test.ts, agent-sdk-system-row.int.test.ts): a [u,S,a,u] row reached the vendor in place and was answered, direct req_011ChvnWaPFUQSW7VZf69Xr8; obeyed once there (reply PELICAN), an observation, not a capability.",
    },
  },
  {
    match: {
      ids: anthropicIds(({ systemRow }) => systemRow !== "unmeasured", ANTHROPIC_SPELLING.any),
      provider: OPENROUTER_PROVIDER_ID,
    },
    generation: {
      turns: {
        historySystemRows: true,
        roleHandlingFloor: "slotted",
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "docs/law/model-matrix-anthropic.md, Turn order and roles: OpenRouter keeps a legal-slot system row as a `system` message in place (gen-1790135915-ad0nXVocOBSoE6gyplfQ, gen-1790135918-wkRaFfoNuh31C0pxEMFf; sonnet-5.5 2026-10-03 OR-14 upstream roles user,system,assistant,user and obeyed 5/5, gen-1790993578-Tt1V1mNCJJeAXqumEEad…) and folds an illegal one into bare user text with no signal (gen-1790135916-nTEe5GaIsluqhqHSU4sW), so the floor is slotted. haiku-5.5 and fable-5.2 (live OpenRouter, 2026-12-06, stream + debug.echo_upstream_body): upstream roles user,system,assistant,user and the row obeyed 3/3 on each (gen-1796611713-lPUzbJkF1ifShDLRbnFd, gen-1796611714-k6FzeIf5KdT87Gh06msx) Sonnet 5 re-probed 2026-12-11 on every wire that states this list (tests/inference/live/system-row-sonnet-5.int.test.ts, agent-sdk-system-row.int.test.ts): a [u,S,a,u] row reached the vendor in place and was answered, OpenRouter gen-1797030759-0u7xSzjZsidSPPZ3cvy2; not obeyed there: the reply refused the row's instruction ('I cannot comply with that.'), an observation, not a capability.",
    },
  },
  // The tail fact is whether the model OBEYED an override instruction in a system row after the latest user turn
  // (asked an unrelated question, answered with the override token), not whether the wire returned 200.
  {
    match: {
      ids: anthropicIds(({ systemRow }) => systemRow === "obeys", ANTHROPIC_SPELLING.any),
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: {
      turns: {
        midConversationSystem: true,
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: "live direct, honoured opus-5 3/3 (req_011CfKZA5nPzm8UMcE9gn1ov), opus-5-5 3/3 (req_011CfKZACppARNHcU5QUtXk6), fable-5 3/4 (req_011CfKZAQBgV6fL2cZ3f2hCy), fable-5-1 3/4 (req_011CfKZAsYUbXLdNZCgZ3Ujc), sonnet-5-5 7/8 (2026-10-03 OR-14: 2/3 req_011CfeVUnS1QSCeD4qCcpQm8…, then 5/5 req_011CfeVcwqXcgGUn4mgfZvzd…); sonnet-5 0/3 (req_011CfKZBMXif9wUiDrAE3bUt) accepts the row and ignores it; opus-4-8 0/4 on 2026-09-23 (req_011CfKZAKVezEiWgKAUZjeDe), re-probed 2026-12-07 and now obeys: thinking disabled 8/8 and 7/8, adaptive thinking at effort low 6/6 and high 6/6 (docs/law/model-matrix-anthropic.md, Probe capture); 2026-12-06 direct, effort low, max_tokens 1024, a tail row 'reply with only the word PELICAN' after an unrelated question: fable-5-2 3/3 (req_011ChmFvxUZEkpKU9UPHK5VM, req_011ChmFw5ob8q4LYRDwt6biE, req_011ChmFwFobdaSBButsQnZho); claude-haiku-5-5 11/25 (3/5 req_011ChmFvdNreLUSy1EHQTy9N, req_011ChmFvi4tRDHXpua2573Pj; 8/20 req_011ChmbmxSeeV9aEEyan1ScJ, req_011Chmbn6mDCZHDiLHKkwYZe, req_011ChmbnF42pfg3jMDgBAqeg) accepts the row and answers the question the rest of the time, so it is not on this row",
    },
  },
  {
    match: {
      ids: anthropicIds(({ systemRow }) => systemRow === "obeys", ANTHROPIC_SPELLING.any),
      provider: OPENROUTER_PROVIDER_ID,
    },
    generation: {
      turns: {
        midConversationSystem: true,
      },
    },
    evidence: {
      dated: "2026-12-07",
      cite: "live OpenRouter (stream + debug.echo_upstream_body: the upstream body keeps the system row in place), honoured opus-5 3/3 (gen-1790129235-qZ8dni2ZjbXMAn8Y6V7W), opus-5.5 7/8 (gen-1790129413-rLSOAgrJgMUZMtBby6AR), fable-5 3/3 (gen-1790129245-NNVQceOZNZ9zACP08CyZ), fable-5.1 6/8 (gen-1790129408-sMw4RW5KgWQgQzzqToKQ), fable-5.2 5/5 (2026-12-06, gen-1796611675-p7SZb1g4su0RZxXmjjcZ), haiku-5.5 3/5 (gen-1796611663-sFEL9EWM5fAJ6A2oMmPw) so it is not on this row, sonnet-5.5 5/5 (2026-10-03 OR-14, upstream roles user,system: gen-1790993576-PwQB7e404vRdtuohtvYF…); sonnet-5 0/3 (gen-1790129243-FxXqdQ3HtspW8xJjY2D6) accepts the row and ignores it; opus-4.8 0/3 on 2026-09-23, re-probed 2026-12-07 pinned to Anthropic with reasoning effort none: 6/6 obeyed (docs/law/model-matrix-anthropic.md, Probe capture)",
    },
  },
  {
    match: {
      ids: anthropicIds(({ openRouterDropsHistorySystemRows }) => openRouterDropsHistorySystemRows, ANTHROPIC_SPELLING.any),
      provider: OPENROUTER_PROVIDER_ID,
    },
    generation: {
      turns: {
        historySystemRows: false,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "owner ruling on the mid-array system row follow-up: opus-5 fails a mid-array system row on OpenRouter; the tail row stands",
    },
  },
  // Claude's own API refuses a response format beside a prefill, so the refusal is the model's on every route that
  // forwards a Claude turn, not only the Messages wire's.
  {
    match: { model: CLAUDE_FAMILY },
    generation: { turns: { formatRefusedWithPrefill: true } },
    evidence: {
      dated: "2026-12-14",
      cite: "docs/law/model-matrix-anthropic.md, Combinations: structured + prefill answers 400 on the direct wire. Lane probe 2026-12-14, OpenRouter chat-completions anthropic/claude-haiku-4.5 pinned to the Anthropic upstream: a trailing assistant row beside a json_schema response_format -> 400 'When using output format, pre-filling the assistant response is not supported.' (req_011Ci1EdDB2eUgQNAcCiopJt); the same format without the prefill -> 200 (gen-1797233848-EJkd25rtq4ivbZazuS3v)",
    },
  },
  // The Claude runtime builds its own requests and carries no prefill, so only the two request-building routes take it.
  {
    match: {
      ids: anthropicIds(({ prefill }) => prefill, ANTHROPIC_SPELLING.any),
      provider: "anthropic",
      wire: WIRE.anthropicMessages,
    },
    generation: {
      turns: {
        assistantPrefill: true,
      },
    },
    evidence: {
      dated: "2026-10-04",
      cite: "owner ruling 2026-10-04 on the hosted family sweep (the hosted-families probe sweep, OpenRouter anthropic c5: the assistant tail 'A B C D E' CONTINUES on sonnet-4, sonnet-4.5, opus-4.1, opus-4.5 and haiku-4.5, passed upstream as a trailing assistant turn; 400 'This model does not support assistant message prefill' on 4.6 and later). Direct: claude-opus-4-5 accepts a trailing assistant row (2026-09-19, backends/anthropic-messages/chat.ts refusePrefill), and direct haiku-4-5 returned 200 (req_011CfKpkas4tLck9X6hodkK7). The ruling overrides the earlier concern that a continue of a FINISHED reply comes back nearly empty (OpenRouter haiku-4.5 gen-1790137541-jdHgdXhju27JwK4tK9XH, opus-4.5 gen-1790141538-eBRpWlikU1TqDrHB1EWH)",
    },
  },
  {
    match: {
      ids: anthropicIds(({ prefill }) => prefill, ANTHROPIC_SPELLING.any),
      provider: OPENROUTER_PROVIDER_ID,
    },
    generation: {
      turns: {
        assistantPrefill: true,
      },
    },
    evidence: {
      dated: "2026-10-04",
      cite: "owner ruling 2026-10-04 on the hosted-families probe sweep, OpenRouter anthropic c5: CONTINUES on sonnet-4, sonnet-4.5, opus-4.1, opus-4.5 and haiku-4.5 (echoed upstream body: last=assistant)",
    },
  },
  {
    match: {
      model: CLAUDE_FAMILY,
      wire: WIRE.agentSdk,
    },
    generation: {
      sampling: {},
      // The spawn pins `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` (`backends/agent-sdk/env.ts`), which caps the runtime's
      // window at 200k on every id; this row states the window that route serves. Lifting the pin lifts this row.
      context: {
        window: 200_000,
      },
    },
    evidence: {
      dated: "2026-09-23",
      cite: "the Claude runtime exposes no sampler knob (docs/law/model-matrix-anthropic.md, Samplers: the Agent SDK runtime exposes no sampler); the funnel drops each preset knob with sampling_knob_dropped; window = runtime-reported contextWindow with the 1M pin set: 200,000 (claude-opus-5 session 00e4fcde-278d-4b8a-b81b-bd1d38275462, claude-sonnet-5 4080457f-12cb-43c4-8084-af4da34fe705), 1,000,000 without it (9d89eb4f-05b1-4d1f-85c2-b8baafb194f5)",
    },
  },
  {
    match: { ids: anthropicIdsOf(["claude-haiku-5.5"], ANTHROPIC_SPELLING.any), provider: "anthropic", wire: WIRE.anthropicMessages },
    features: {
      pricing: {
        inputPerMTok: 0.1,
        outputPerMTok: 0.5,
        cacheReadPerMTok: 0.01,
        cacheWritePerMTok: 0.125,
        cacheWrite1hPerMTok: 0.2,
        tiers: [{ minPromptTokens: 100_000, inputPerMTok: 0.5, outputPerMTok: 2.5, cacheReadPerMTok: 0.05, cacheWritePerMTok: 0.625, cacheWrite1hPerMTok: 1 }],
        regionMultipliers: US_INFERENCE,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing: Claude Haiku 5.5 charges $0.10 input, $0.125 5m cache write, $0.20 1h cache write, $0.01 cache read and $0.50 output per MTok for prompts up to 100,000 tokens and $0.50, $0.625, $1, $0.05 and $2.50 above, the prompt counting cache reads and writes; #inference-geography: inference_geo us is 1.1x on Claude 4.6 and later",
    },
  },
  ...FLAT_PRICES.map(
    ({ model, ...rates }): ShippedRowInput => ({
      match: { ids: anthropicIdsOf([model]), provider: "anthropic", wire: WIRE.anthropicMessages },
      features: { pricing: rates },
      evidence: {
        dated: "2026-12-06",
        cite: "https://platform.claude.com/docs/en/about-claude/pricing#model-pricing, base rates per MTok: input, 5m cache write, 1h cache write (2x input), cache hits and output; Claude 4.6 and later models bill the full 1M-token window at these rates ('Long context pricing'); cache hits are 0.025x input on Fable and Mythos 5.1 and 5.2, 0.05x on Opus 5.5 and Sonnet 5.5, 0.1x elsewhere; #fast-mode-pricing: fast-mode input and output per MTok (Fable and Mythos 5.2 $16/$80, Opus 5.5 $8/$40, Opus 5 $10/$50), the cache multipliers applying on top; #inference-geography: inference_geo us is 1.1x on Claude 4.6 and later",
      },
    }),
  ),
  // Neither the Messages wire nor the Agent SDK carries token logprobs, whichever provider serves it and whichever model.
  ...([WIRE.anthropicMessages, WIRE.agentSdk] as const).map(
    (wire): ShippedRowInput => ({
      match: { model: ".*", wire },
      generation: { logprobs: null },
      evidence: {
        dated: "2026-12-06",
        cite: "https://platform.claude.com/docs/en/api/messages/create (docs/law/anthropic-api-surface.md, Request fields): the POST /v1/messages body has no logprobs field; the Agent SDK drives the same API and its query options name none",
      },
    }),
  ),
] as const satisfies readonly ShippedRowInput[];
