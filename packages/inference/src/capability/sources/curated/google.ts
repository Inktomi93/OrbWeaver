// Curated capability rows — google. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through `capabilityOverrideSchema`, the schema the curated and measured row modules and the serving-tag overlays parse through. File order is
// composition order (a later row refines an earlier one). A closed id set reads the model table (`../models/google.ts`), where a
// new model is one key that states every fact.

import { CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { GoogleModelKey } from "../models/google.ts";
import { GOOGLE_SPELLING, googleIds, googleIdsOf } from "../models/google.ts";
import { OPENAI_TEMPERATURE, PENALTY, PROBABILITY } from "../ranges.ts";
import type { ShippedRowInput } from "../rows.ts";

// The Gemini 4 line after `gemini-`, a family root that takes an unlisted generation: its rows state for an id the table
// does not name what the table states for the ids it does.
const GEMINI_4_LINE = "4-(?!live)[a-z]+";

interface FlatPrice {
  readonly model: GoogleModelKey;
  // The ids the vendor serves with this model, which bill as it.
  readonly aliases?: readonly GoogleModelKey[] | undefined;
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok: number;
}

// The vendor states no rate for an alias id, so an alias bills as the model that serves it.
const ALIAS_PRICE_CITE =
  "Aliases bill as the model that serves them: https://aistudio.google.com/docs/deprecations routes gemini-3.5-flash and gemini-3.7-flash to 3.6 and 3.8 Flash, and docs/law/model-matrix-google-gemini.md (Models in scope, probe) reads modelVersion gemini-3.8-flash for gemini-flash-latest, gemini-3.5-flash-lite for gemini-flash-lite-latest, gemini-3.1-pro-preview for gemini-pro-latest and gemini-3.1-flash-lite for gemini-3.1-flash-lite-preview";

// The models priced at one input, one output and one cache-read rate for every input kind and prompt length, per 1M
// tokens, Standard paid tier. A model whose input price splits by modality or steps on a date is not here: one rate
// would misbill part of its turns.
const FLAT_PRICES: readonly FlatPrice[] = [
  { model: "gemini-4-carbon", inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2 },
  { model: "gemini-4-neon", inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.15 },
  { model: "gemini-4-hydrogen", inputPerMTok: 1.5, outputPerMTok: 7.5, cacheReadPerMTok: 0.075 },
  { model: "gemini-3.5-flash-lite", aliases: ["gemini-flash-lite-latest"], inputPerMTok: 0.3, outputPerMTok: 2.5, cacheReadPerMTok: 0.03 },
];

// The models whose audio input and its cache reads cost more than text, image and video input, per 1M tokens, Standard
// paid tier; output is one rate.
const AUDIO_SPLIT_PRICES: readonly (FlatPrice & { readonly audio: { readonly inputPerMTok: number; readonly cacheReadPerMTok: number } })[] = [
  { model: "gemini-3-flash-preview", inputPerMTok: 0.5, outputPerMTok: 3, cacheReadPerMTok: 0.05, audio: { inputPerMTok: 1, cacheReadPerMTok: 0.1 } },
  {
    model: "gemini-3.1-flash-lite",
    aliases: ["gemini-3.1-flash-lite-preview"],
    inputPerMTok: 0.25,
    outputPerMTok: 1.5,
    cacheReadPerMTok: 0.025,
    audio: { inputPerMTok: 0.5, cacheReadPerMTok: 0.05 },
  },
];

// Google's OpenAI-compatible layer is reached two ways: the built-in row's compat route, and a user's `custom-openai` row
// pointed at it. Each compat fact holds on both. Only the built-in row's catalog stores bare ids (`googleModelId`).
const COMPAT_SCOPES = [
  { match: { provider: "google", api: "chat-completions" }, bareIds: true },
  { match: { provider: CUSTOM_OPENAI_PROVIDER_ID }, bareIds: false },
] as const;

// `row` on both compat scopes. `onGoogle` replaces the row's match on the scope whose catalog stores bare ids: a Gemma
// pattern that needs the `models/` prefix to tell Google's Gemma from a user's own server has no such clash there.
function onCompat(
  row: ShippedRowInput & { readonly match: NonNullable<ShippedRowInput["match"]> },
  onGoogle?: { readonly model: string },
): readonly ShippedRowInput[] {
  return COMPAT_SCOPES.map(
    (scope): ShippedRowInput => ({
      ...row,
      match: scope.bareIds && onGoogle !== undefined ? { ...onGoogle, ...scope.match } : { ...row.match, ...scope.match },
    }),
  );
}

// Any `gemini-` model but an embedder, and a Gemma 4 id.
const GEMINI_ID = "gemini-(?!embedding)";
const GEMMA_4_ID = "gemma-4-[-.0-9a-z]+";
// Withdraws the Gemini ids that are not chat models (image, speech, transcription, live); the second also withdraws
// Computer Use, which the two rows that state it read.
const NOT_CHAT_ONLY = "(?!.*(image|nano-banana|transcribe|tts|live))";
const NOT_CHAT_ONLY_COMPUTER_USE = "(?!.*(image|nano-banana|transcribe|tts|live|computer-use))";

// A Gemma 4 id on the built-in row, bare as its catalog stores it or with the list's `models/` prefix.
const GOOGLE_GEMMA_IDS = `(models/)?${GEMMA_4_ID}`;

export const googleRows = [
  {
    match: { model: `^(google/|models/)?${GEMINI_ID}` },
    generation: { nativeApi: "google-generative-ai" },
    evidence: {
      dated: "2026-12-07",
      cite: "https://aistudio.google.com/docs/openai: a caller not already on the OpenAI libraries is told to call the Gemini API directly; the compatible layer is a translation of it",
    },
  },
  {
    match: { ids: googleIds(({ implicitCacheText }) => implicitCacheText, GOOGLE_SPELLING.any), provider: "google", wire: WIRE.googleGenerativeAi },
    generation: { turns: { providerImplicitPromptCache: true, explicitPromptCache: false, promptCacheDefaultEnabled: false } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/caching?generate-content=true: implicit caching automatically enabled on Gemini 2.5 and newer, no hit/savings guarantee and no request opt-in; Gemini 4 takes no explicit cache; an alias caches as the model serving it. This row covers current native text models only; managed cachedContents resource creation is owner-parked, not an app marker control. docs/law/google-gemini-api-surface.md probe: gemini-4-hydrogen read 14,721 of 16,770 prompt tokens from cache on the second call",
    },
  },
  {
    match: { model: `^(google/|models/)?(gemini-${GEMINI_4_LINE}|${GEMMA_4_ID})$`, provider: "google", wire: WIRE.googleGenerativeAi },
    generation: { turns: { providerImplicitPromptCache: true, explicitPromptCache: false, promptCacheDefaultEnabled: false } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/caching?generate-content=true: implicit caching automatically enabled on Gemini 2.5 and newer, no hit/savings guarantee and no request opt-in; Gemini 4 takes no explicit cache; an alias caches as the model serving it. This row covers current native text models only; managed cachedContents resource creation is owner-parked, not an app marker control. docs/law/google-gemini-api-surface.md probe: gemini-4-hydrogen read 14,721 of 16,770 prompt tokens from cache on the second call",
    },
  },
  // Google's OpenAI-compatible layer lists every id with a `models/` prefix, so the prefix is required on a `custom-openai`
  // row: a bare Gemma id on a user's own server is that server's model, not Google's.
  ...onCompat({
    match: { ids: googleIds(({ implicitCacheText }) => implicitCacheText, GOOGLE_SPELLING.native) },
    generation: { turns: { providerImplicitPromptCache: true, explicitPromptCache: false, promptCacheDefaultEnabled: false } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/caching: implicit caching is on for every request to these models, whichever API surface carries it, with no request opt-in; https://aistudio.google.com/docs/openai serves the same models through the OpenAI-compatible layer",
    },
  }),
  ...onCompat(
    {
      match: { model: `^((models/)?gemini-${GEMINI_4_LINE}|models/${GEMMA_4_ID})$` },
      generation: { turns: { providerImplicitPromptCache: true, explicitPromptCache: false, promptCacheDefaultEnabled: false } },
      evidence: {
        dated: "2026-12-06",
        cite: "https://aistudio.google.com/docs/caching: implicit caching is on for every request to these models, whichever API surface carries it, with no request opt-in; https://aistudio.google.com/docs/openai serves the same models through the OpenAI-compatible layer",
      },
    },
    { model: `^((models/)?gemini-${GEMINI_4_LINE}|${GOOGLE_GEMMA_IDS})$` },
  ),
  {
    match: {
      model: `^(google/|models/)?${GEMINI_ID}`,
    },
    kind: "generation",
    generation: {
      input: ["text", "image", "video"],
      sampling: { temperature: OPENAI_TEMPERATURE, topP: PROBABILITY, topK: { min: 1, max: 64 }, seed: true, stop: true },
      reasoning: { mode: "none", enabled: false, replay: "none" },
      maxStopSequences: 5,
    },
    evidence: {
      dated: "2026-12-06",
      cite: "the Google family states no reasoning: each generation's own row below states its budget or level reasoning, so an id no row names does not think; OR's advertised row supersedes when present. stopSequences accepts 'up to 5' (aistudio.google.com/api-reference/generate-content/generate-content, read 2026-12-03). No tool ceiling: no docs page states a cap on function declarations, and gemini-3.1-flash-lite answered 200 to 129 and to 600 (docs/law/google-gemini-api-surface.md probe)",
    },
  },
  {
    match: { model: `^(models/)?${GEMINI_ID}${NOT_CHAT_ONLY_COMPUTER_USE}`, wire: WIRE.googleGenerativeAi },
    generation: { input: ["text", "image", "video", "audio", "file"] },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/models: the Gemini text models take text, image, video, audio and PDF input. docs/law/google-gemini-api-surface.md probe: inline application/pdf and audio/wav answer 200 on gemini-3.1-flash-lite and gemini-4-hydrogen, and both read the PDF text back",
    },
  },
  ...onCompat({
    match: { model: `^(models/)?${GEMINI_ID}${NOT_CHAT_ONLY_COMPUTER_USE}` },
    generation: { input: ["text", "image", "video", "audio"] },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-google-gemini.md, Modalities (probe): the OpenAI-compatible layer answers 200 to an input_audio WAV part and counts its tokens, and 400 'Invalid content part type: file' to a file part, so a PDF stays native-only",
    },
  }),
  {
    match: { model: `^(google/|models/)?${GEMINI_ID}` },
    // Gemini keeps a system message only as the leading system instruction: no route leaves a later one in place, so
    // a system row that ends or sits inside the history folds, on every route. The message-handling floor is stated
    // per route below, where a history that opens on a model turn was measured.
    generation: { turns: { midConversationSystem: false, historySystemRows: false } },
    evidence: {
      dated: "2026-10-03",
      cite: "@ai-sdk/google@4.0.138 convertToGoogleMessages (re-read 2026-12-12): a system message after the first user or assistant message throws 'system messages are only supported at the beginning of the conversation'; https://aistudio.google.com/docs/text-generation#system-instructions (a request's system instruction is one field beside contents). the hosted-families probe sweep (2026-10-03): the OpenAI-compatible layer accepts a later system message and lifts it into the instruction, OpenRouter hoists it to systemInstruction, and native contents refuse role system on 3.5-flash-lite, 3.6, 3.7 and 3.8-flash (400 'Role 'system' is not supported'); a hoisted trailing row went unobeyed on OpenRouter 3.1-flash-lite and 3.1-pro-preview; user,user and model,model 200 on every route",
    },
  },
  // Native contents hold no system role, so every system row folds; adjacent same-role rows and a history that opens on
  // a model turn are served.
  {
    match: { model: `^(models/)?${GEMINI_ID}`, provider: "google", wire: WIRE.googleGenerativeAi },
    generation: { turns: { roleHandlingFloor: "semi-strict" } },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-google-gemini.md, Probe log gm-native-model-first-*: contents [model, user, user] -> 200 on gemini-3.1-flash-lite and gemini-4-hydrogen; the hosted-families probe sweep: user,user and model,model 200 on every route, native contents refuse role system",
    },
  },
  // The OpenAI-compatible layer lifts a later system row into the instruction, and the model obeys it. It serves
  // adjacent same-role rows and a history that opens on an assistant row, so it takes every row as sent.
  ...onCompat({
    match: { model: `^(models/)?${GEMINI_ID}` },
    generation: { turns: { midConversationSystem: true, historySystemRows: true, roleHandlingFloor: "none" } },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-google-gemini.md, Turns and roles (probe): a system row inside the history on gemini-4-hydrogen through the OpenAI-compatible layer made the reply follow it; the hosted-families probe sweep: the layer accepts a later system message and lifts it into the instruction; Probe log gm-compat-model-first-*: messages [assistant, user, user] -> 200 on gemini-3.1-flash-lite and gemini-4-hydrogen",
    },
  }),
  {
    match: { model: `^(google/|models/)?${GEMINI_ID}${NOT_CHAT_ONLY}` },
    generation: { tools: { parallel: true }, output: { structured: ["schema"] } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/models: general Gemini text models support function calling and structured output; specialized media models do not inherit these tasks",
    },
  },
  ...onCompat({
    match: { model: `^(models/)?${GEMINI_ID}${NOT_CHAT_ONLY}` },
    generation: {
      tools: { parallel: true, parallelControl: false, forcedChoiceWithNativeFormat: false },
      output: { structured: ["schema", "json-object"] },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-google-gemini.md (probe), on the OpenAI-compatible layer: parallel_tool_calls false answers 200 and two calls still come back; tool_choice required beside a json_schema response format answers 400 'Forced function calling (ANY mode) with a response mime type: application/json is unsupported'; response_format json_object answers 200 with valid JSON",
    },
  }),
  // The native wire hides the thought summary with `includeThoughts: false`; the model still thinks and bills it.
  {
    match: { model: "^(google/|models/)?gemini-(2[-.]5|3|4)(?!.*(image|transcribe|tts|live))", wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { displayModes: ["omitted"] } },
    evidence: {
      dated: "2026-12-08",
      cite: "native Gemini includeThoughts false returned no thought part at 239 thought tokens (responseId V0sYa4aJLuTxsNYP1Y_jwAk; control VEsYa9jIEuLAn88PwK21oQc), reports/inference-reasoning-audit/2026-12-08-verified.md, C9; streamed, no thought part on gemini-3-flash-preview, 3.1-pro-preview, 4-neon and 3.5-flash-lite (SogYa_GdKZDbjdoPjvqHgQI, UYgYa-exKL3p2OMPva7K2A8, ZYgYa4XaMo-um9cPlZat0A0, cYgYa-bKHJDbjdoPtPab-QY; each control with thoughts)",
    },
  },
  // Gemini 2.5 thinks on a token budget; Gemini 3 and later take a thinking level, which the route rows spell, so a
  // catalog that says a Gemini 3 id takes a budget cannot turn it back into a budget model.
  {
    match: { model: "^(google/|models/)?gemini-2[-.]5(?!.*(transcribe|tts|live))" },
    generation: { reasoning: { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 24_576 }, replay: "signed" } },
    evidence: {
      dated: "2026-12-08",
      cite: "OpenRouter google/gemini-2.5-flash-lite reasoning.max_tokens 32000 went upstream as thinkingBudget 24576 (gen-1796754075-5bXk3xcVATQYtBEeyaae, reports/inference-reasoning-audit/2026-12-08-verified.md, C3); 2.5 Pro and Flash are retired on the direct API (docs/law/google-gemini-api-surface.md, Models)",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-3(?!.*(transcribe|tts|live))" },
    generation: { reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high"], replay: "signed" } },
    evidence: {
      dated: "2026-12-08",
      cite: "https://aistudio.google.com/docs/thinking: Gemini 3 thinks under a thinking level and returns thought signatures; the per-model table's smallest set is gemini-3-pro-preview's low, high, and later rows refine each id (reports/inference-reasoning-audit/2026-12-08-verified.md, C4)",
    },
  },
  {
    match: { ids: googleIds(({ efforts }) => efforts === "minimal-to-high", GOOGLE_SPELLING.any) },
    generation: { reasoning: { effortLevels: ["minimal", "low", "medium", "high"] } },
    evidence: {
      dated: "2026-12-10",
      cite: "https://ai.google.dev/gemini-api/docs/thinking, Controlling thinking, levels supported by model: gemini-3.6-flash (served for gemini-3.5-flash), gemini-3.5-flash-lite, gemini-3.1-flash-lite and gemini-3-flash-preview take minimal, low, medium and high; the base row's low and high is the smallest set, for a route that lists no levels",
    },
  },
  {
    match: {
      ids: googleIds(({ imageGen }) => imageGen !== "none", GOOGLE_SPELLING.any),
    },
    generation: {
      input: ["text", "image"],
      output: {
        modalities: ["text", "image"],
      },
      image: { edit: true },
    },
    evidence: {
      dated: "2026-09-19",
      cite: "a chat model whose output modalities include image and that edits prior pictures across turns",
    },
  },
  // Google's model list names a speech model and a music model with the same `generateContent` method as a chat model,
  // so what each answers with is stated here.
  {
    match: { model: "^(google/|models/)?gemini-[0-9][-.0-9a-z]*-tts(-preview)?$" },
    generation: { input: ["text"], output: { modalities: ["audio"] } },
    evidence: {
      dated: "2026-12-05",
      cite: "https://aistudio.google.com/docs/speech-generation: 'TTS models accept text-only inputs and produce audio-only outputs'",
    },
  },
  {
    match: { model: "^(google/|models/)?lyria-" },
    generation: { output: { modalities: ["audio", "text"] } },
    evidence: {
      dated: "2026-12-05",
      cite: "https://aistudio.google.com/docs/music-generation: lyria-3-clip-preview and lyria-3.5 return MP3 audio as output_audio and the lyrics as output_text",
    },
  },
  // The list names these families with `generateContent` too. The ones with an `unlisted` row below serve no task this app
  // sends on the Gemini wire, so no list carries them. Gemini Robotics ER (text, image, video and audio in, text out,
  // function calling; aistudio.google.com/docs/robotics-overview) and Gemini 2.5 Computer Use (image and text in, text
  // out; aistudio.google.com/docs/models/gemini-2.5-computer-use-preview-10-2025) are chat models and stay listed.
  {
    match: { model: "^(models/)?deep-research-", wire: WIRE.googleGenerativeAi },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://aistudio.google.com/docs/deep-research: 'The Deep Research agent is exclusively available using the Interactions API. You cannot access it through generate_content.'",
      },
    },
  },
  {
    match: { model: "^(models/)?antigravity-", wire: WIRE.googleGenerativeAi },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://aistudio.google.com/docs/models/antigravity-preview-09-2026: an agent code for the Interactions API, 'a general-purpose managed agent that autonomously plans, reasons, runs code, manages files, and browses the web inside a secure, isolated Linux sandbox'",
      },
    },
  },
  {
    match: { model: "^(models/)?gemini-omni-", wire: WIRE.googleGenerativeAi },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://aistudio.google.com/docs/models/gemini-omni-flash: output 'Video with native Audio, Text'; generated videos are refined and edited 'through natural language conversations using the Interactions API'",
      },
    },
  },
  {
    match: { model: "^(models/)?gemini-[0-9][-.0-9]*-transcribe(-live)?$", wire: WIRE.googleGenerativeAi },
    catalog: {
      unlisted: {
        reason: "input-no-task-sends",
        cite: "https://aistudio.google.com/docs/models/gemini-3.5-transcribe: supported data types 'Inputs Audio (up to 1 hour)', 'Output Text, Word annotations'",
      },
    },
  },
  // The list still names these with `generateContent`, but every call on them answers 404 "no longer available to new
  // users" with the replacement id in the message. Only the direct route: OpenRouter serves its own `google/` ids.
  {
    match: { ids: googleIds(({ retired }) => retired, GOOGLE_SPELLING.native), provider: "google", wire: WIRE.googleGenerativeAi },
    catalog: {
      unlisted: {
        reason: "retired",
        cite: "docs/law/google-gemini-api-surface.md, Models (Probe): gemini-2.5-pro, gemini-2.5-flash, gemini-2.5-flash-lite and gemini-4-argon each answer 404 NOT_FOUND 'This model ... is no longer available to new users. Please update your code to use models/<replacement>' while models.list still lists them; https://aistudio.google.com/docs/deprecations",
      },
    },
  },
  {
    match: { ids: googleIds(({ imageGen }) => imageGen === "standard-ratios", GOOGLE_SPELLING.any) },
    generation: { image: { aspectRatios: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] } },
    evidence: {
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation, the 3 Pro Image and Gemini 2.5 Flash Image resolution tables: ten aspect ratios",
    },
  },
  {
    match: { ids: googleIds(({ imageGen }) => imageGen === "extended-ratios", GOOGLE_SPELLING.any) },
    generation: { image: { aspectRatios: ["1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"] } },
    evidence: {
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation, the Nano Banana 2.1 and 3.1 Flash Image resolution tables: fourteen aspect ratios; https://aistudio.google.com/docs/models/gemini-3.1-flash-lite-image states a discrete set of 14",
    },
  },
  {
    match: { ids: googleIds(({ imageSizes }) => imageSizes === "1k-to-4k" || imageSizes === "512-to-4k", GOOGLE_SPELLING.any) },
    generation: { image: { sizes: ["1K", "2K", "4K"] } },
    evidence: {
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation 'Generate images up to 4K resolution': Gemini 3 image models take image_size 1K, 2K and 4K (uppercase K), default 1K",
    },
  },
  {
    match: { ids: googleIds(({ imageSizes }) => imageSizes === "512-to-4k", GOOGLE_SPELLING.any) },
    generation: { image: { sizes: ["512", "1K", "2K", "4K"] } },
    evidence: {
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation: Gemini 3.1 Flash Image adds the 512px resolution, which Nano Banana 2.1 does not support",
    },
  },
  {
    match: { ids: googleIds(({ imageSizes }) => imageSizes === "1k", GOOGLE_SPELLING.any) },
    generation: { image: { sizes: ["1K"] } },
    evidence: {
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/models/gemini-3.1-flash-lite-image: supported image_size values are 1K; 2K and 4K are unsupported",
    },
  },
  // Google's compatibility catalog omits limits and prefixes ids with `models/`; native discovery advertises limits.
  {
    match: {
      ids: googleIds(({ window }) => window === "1m-input", GOOGLE_SPELLING.any),
    },
    // The vendor states the input limit, not a total, so the reply's room is not taken out of it.
    generation: { context: { window: 1_048_576, maxInputTokens: 1_048_576 }, output: { maxTokens: { min: 1, max: 65_536 } } },
    evidence: {
      dated: "2026-12-06",
      cite: "Input token limit 1,048,576, output token limit 65,536: aistudio.google.com/docs/models/<id> for each listed id; the compatibility list shape per discuss.ai.google.dev/t/openai-comp-get-model-details/66120. docs/law/model-matrix-google-gemini.md, Limits (list): the -latest aliases, gemini-3.1-flash-lite-preview and gemini-3.1-pro-preview-customtools state inputTokenLimit 1048576 and outputTokenLimit 65536",
    },
  },
  {
    match: { ids: googleIds(({ window }) => window === "1m", GOOGLE_SPELLING.any) },
    generation: { context: { window: 1_048_576 }, output: { maxTokens: { min: 1, max: 65_536 } } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/models/gemini-4-carbon, /gemini-4-neon and /gemini-4-hydrogen: a 1,048,576-token window and 65,536 output tokens per request; gemini-4-argon is Carbon's predecessor at the same limits. docs/law/google-gemini-api-surface.md probe: models.list states inputTokenLimit 1048576 for every Gemini 4 id",
    },
  },
  {
    match: { ids: googleIds(({ robotics }) => robotics, GOOGLE_SPELLING.any) },
    generation: { context: { window: 131_072, maxInputTokens: 131_072 }, output: { maxTokens: { min: 1, max: 65_536 } } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-google-gemini.md, Limits (list): gemini-robotics-er-2-preview states inputTokenLimit 131072 and outputTokenLimit 65536",
    },
  },
  ...onCompat(
    {
      match: { model: `^models/${GEMMA_4_ID}$` },
      generation: { context: { window: 262_144, maxInputTokens: 262_144 }, output: { maxTokens: { min: 1, max: 32_768 } } },
      evidence: {
        dated: "2026-12-06",
        cite: "docs/law/model-matrix-google-gemini.md, Limits (list): gemma-4-26b-a4b-it and gemma-4-31b-it state inputTokenLimit 262144 and outputTokenLimit 32768; the OpenAI-compatible list states no limits",
      },
    },
    { model: `^${GOOGLE_GEMMA_IDS}$` },
  ),
  {
    match: {
      ids: googleIds(({ window }) => window === "131k", GOOGLE_SPELLING.any),
    },
    generation: {
      context: {
        window: 131_072,
      },
      output: {
        maxTokens: { min: 1, max: 32_768 },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "Input token limit 131,072, output token limit 32,768: aistudio.google.com/docs/models/{gemini-3.1-flash-image,gemini-nano-banana-2.1}",
    },
  },
  {
    match: {
      ids: googleIds(({ window }) => window === "65k", GOOGLE_SPELLING.any),
    },
    generation: {
      context: {
        window: 65_536,
      },
      output: {
        maxTokens: { min: 1, max: 32_768 },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "Input token limit 65,536, output token limit 32,768: aistudio.google.com/docs/models/{gemini-2.5-flash-image,gemini-3-pro-image}",
    },
  },
  {
    match: {
      ids: googleIds(({ window }) => window === "65k-4k-output", GOOGLE_SPELLING.any),
    },
    generation: {
      context: {
        window: 65_536,
      },
      output: {
        maxTokens: { min: 1, max: 4096 },
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "Input token limit 65,536, output token limit 4,096: aistudio.google.com/docs/models/gemini-3.1-flash-lite-image",
    },
  },
  // The compatibility route (`onCompat`): Google's OpenAI-compatible layer. That layer takes reasoning as
  // `reasoning_effort`; a token budget needs its `extra_body.google.thinking_config`, which the openai-compatible
  // transport never sends, and its thought signatures ride tool calls, not a replayed reasoning part. The image ids
  // are not in its effort table and keep the family cell.
  ...onCompat({
    match: {
      model: "^(models/)?gemini-(2[-.]5|3)(?!.*-image)",
    },
    generation: {
      reasoning: {
        mode: "effort",
        enabled: true,
        effortLevels: ["minimal", "low", "medium", "high"],
        replay: "none",
      },
    },
    evidence: {
      dated: "2026-09-25",
      cite: "aistudio.google.com/docs/openai 'Thinking': reasoning_effort minimal, low, medium and high map to thinking_level on Gemini 3 and thinking_budget 1,024/1,024/8,192/24,576 on Gemini 2.5; thinking_budget only through extra_body.google.thinking_config. Reasoning-part replay remains none; required tool-call thought signatures are preserved separately by backends/language-model/stream.ts and prompt.ts, including when reasoning carry is off.",
    },
  }),
  ...onCompat({
    match: { model: "^(models/)?gemini-4(?!.*(image|transcribe|tts|live))" },
    generation: {
      reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium", replay: "none" },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "aistudio.google.com/docs/openai 'Thinking': reasoning_effort maps to thinking_level on Gemini 4; none disables thinking on 2.5 only. Defaults per model from /docs/models (Carbon medium). docs/law/google-gemini-api-surface.md probe: MINIMAL answers 400 on every Gemini 4",
    },
  }),
  ...onCompat({
    match: { model: "^(models/)?gemini-4-(neon|hydrogen)(?!.*(image|transcribe|tts|live))" },
    generation: { reasoning: { effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "high" } },
    evidence: {
      dated: "2026-12-06",
      cite: "aistudio.google.com/docs/openai 'Thinking': xhigh maps to xhigh on gemini-4-neon and gemini-4-hydrogen only; their default level is high (/docs/models/gemini-4-neon, /gemini-4-hydrogen)",
    },
  }),
  {
    match: { ids: googleIds(({ embedding }) => embedding === "001", GOOGLE_SPELLING.any) },
    kind: "embedding",
    embedding: { dims: 3072, mrl: true, maxInputTokens: 2048, input: ["text"], output: ["vector"], instructionAware: false, retrievalTaskType: true },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/embeddings: Embedding 1 dimensions, token limits, task types and normalization",
    },
  },
  {
    match: { ids: googleIds(({ embedding }) => embedding === "2", GOOGLE_SPELLING.any) },
    kind: "embedding",
    embedding: {
      dims: 3072,
      mrl: true,
      maxInputTokens: 8192,
      input: ["text", "image", "video", "audio", "file"],
      output: ["vector"],
      instructionAware: true,
      promptScaffold: "gemini-retrieval",
    },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/embeddings: Embedding 2 retrieval query/document scaffolds, multimodal inputs, dimensions and normalization",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(3[-.]|2[-.]5-pro)(?!.*-image)" },
    generation: { reasoning: { mandatory: true } },
    evidence: { dated: "2026-09-30", cite: "https://aistudio.google.com/docs/thinking: Gemini 3 and 2.5 Pro cannot disable thinking" },
  },
  {
    match: { model: "^(google/|models/)?gemini-3(?!.*-image)", wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { mode: "effort", effortLevels: ["minimal", "low", "medium", "high"], replay: "signed" } },
    evidence: { dated: "2026-09-30", cite: "https://aistudio.google.com/docs/thinking: native Gemini 3 thinkingLevel" },
  },
  // Gemini 4 thinks on every turn and answers 400 to a level it lacks, so each model's levels are stated here. A turn
  // with no pick still names the default level, so `includeThoughts` rides and the thought summary shows.
  {
    match: { model: "^(google/|models/)?gemini-4(?!.*(image|transcribe|tts|live))", wire: WIRE.googleGenerativeAi },
    generation: {
      reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium", replay: "signed" },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: thinkingLevel is required for Gemini 4, thinking cannot be turned off, minimal is unsupported; gemini-4-carbon levels low, medium, high (default medium). docs/law/google-gemini-api-surface.md probe: MINIMAL and Carbon XHIGH answer 400",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-4-(neon|hydrogen)(?!.*(image|transcribe|tts|live))", wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "high" } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/models/gemini-4-neon and /gemini-4-hydrogen: levels low, medium, high, xhigh (default high). docs/law/google-gemini-api-surface.md probe: both take XHIGH",
    },
  },
  // The `-latest` aliases think as the model serving each: 3.8 Flash, 3.5 Flash-Lite and 3.1 Pro Preview.
  {
    match: { ids: googleIds(({ latestAlias }) => latestAlias !== "none", GOOGLE_SPELLING.any) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["minimal", "low", "medium", "high"], replay: "none" } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: the served models' levels. docs/law/model-matrix-google-gemini.md, Thinking (probe): with no config the flash and pro aliases think and a 16-token cap ends them at MAX_TOKENS; lane probe 2026-12-06: thinkingLevel MINIMAL answers 400 on gemini-flash-latest and gemini-pro-latest and 200 on gemini-flash-lite-latest, LOW answers 200 on both",
    },
  },
  {
    match: { ids: googleIds(({ latestAlias }) => latestAlias === "flash" || latestAlias === "pro", GOOGLE_SPELLING.any) },
    generation: { reasoning: { effortLevels: ["low", "medium", "high"] } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: 3.8 Flash and 3.1 Pro Preview take low, medium and high; lane probe 2026-12-06: MINIMAL answers 400 'Thinking level MINIMAL is not supported for this model' on both aliases",
    },
  },
  {
    match: { ids: googleIds(({ latestAlias }) => latestAlias !== "none", GOOGLE_SPELLING.native), wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { replay: "signed" } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: native Gemini 3 thinkingLevel and signed thought replay, as the served models",
    },
  },
  {
    match: { ids: googleIds(({ robotics }) => robotics, GOOGLE_SPELLING.any) },
    generation: {
      input: ["text", "image", "video", "audio"],
      reasoning: { mode: "effort", enabled: true, effortLevels: ["minimal", "low", "medium", "high"], replay: "none" },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/robotics-overview: text, image, video and audio in, text out; models.list states thinking true. Lane probe 2026-12-06: thinkingLevel MINIMAL, LOW, MEDIUM and HIGH each answer 200 on gemini-robotics-er-2-preview",
    },
  },
  {
    match: { ids: googleIds(({ robotics }) => robotics, GOOGLE_SPELLING.native), wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { replay: "signed" } },
    evidence: { dated: "2026-12-06", cite: "Lane probe 2026-12-06: every gemini-robotics-er-2-preview reply part carries a thoughtSignature" },
  },
  // Gemma 4 thinks by default and takes only two thinking levels; a budget, and so an off turn, answers 400.
  {
    match: { model: `^(models/)?${GEMMA_4_ID}$`, wire: WIRE.googleGenerativeAi },
    generation: {
      input: ["text", "image"],
      tools: { parallel: true, requiredChoice: true, namedChoice: true, noneChoice: true, parallelControl: false },
      output: { structured: ["schema"] },
      reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["minimal", "high"], defaultEffort: "high", replay: "signed" },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/model-matrix-google-gemini.md (probes GM1-GM9): AUTO and ANY tool calls, responseJsonSchema honoured, a PNG read back, thinkingBudget 400 'Thinking budget is not supported for this model'. Lane probe 2026-12-06 on gemma-4-31b-it: thinkingLevel MINIMAL and HIGH answer 200, LOW and MEDIUM 400 'Thinking level is not supported for this model'; with no config it thinks; ANY with allowedFunctionNames returns the named call with a thoughtSignature; NONE answers in text",
    },
  },
  ...onCompat(
    {
      match: { model: `^models/${GEMMA_4_ID}$` },
      generation: {
        input: ["text", "image"],
        tools: { parallel: true, parallelControl: false, forcedChoiceWithNativeFormat: false },
        reasoning: {
          mode: "effort",
          enabled: true,
          mandatory: true,
          effortLevels: ["minimal", "high"],
          defaultEffort: "high",
          replay: "none",
          inlineTags: { prefix: "<thought>", suffix: "</thought>" },
        },
      },
      evidence: {
        dated: "2026-12-07",
        cite: "docs/law/model-matrix-google-gemini.md (probe C22): auto tool calls served on the OpenAI-compatible layer. Lane probe 2026-12-06 on models/gemma-4-31b-it: the reply's content opens with the thought wrapped in <thought>...</thought>, streamed or not; reasoning_effort minimal and high answer 200, low and medium 400 'Thinking level is not supported', none 400 'Thinking budget is not supported'. Probe log gm-compat-forced-schema: tool_choice required beside a json_schema response_format -> 400 'Forced function calling (ANY mode) with a response mime type: application/json is unsupported'; gm-compat-forced: required alone -> 200 with a tool call",
      },
    },
    { model: `^${GOOGLE_GEMMA_IDS}$` },
  ),
  {
    match: { ids: googleIds(({ samplerSet }) => samplerSet === "gemini-3", GOOGLE_SPELLING.any) },
    generation: {
      sampling: {
        temperature: OPENAI_TEMPERATURE,
        topP: PROBABILITY,
        topK: { min: 1, max: 64 },
        seed: true,
        stop: true,
        frequencyPenalty: PENALTY,
        presencePenalty: PENALTY,
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/api-reference/generate-content/generate-content: generationConfig names presencePenalty and frequencyPenalty. The native rows below restate the set without them: the raw API answers 400 to both (docs/law/google-gemini-api-surface.md)",
    },
  },
  // Google's OpenAI-compatible layer refuses `top_k`, `seed` and both penalties, so every Gemini set, Gemini 3's included,
  // loses them on that route: this row replaces the all-route Gemini 3 set above.
  ...onCompat({
    match: { model: `^(models/)?${GEMINI_ID}` },
    generation: { sampling: { temperature: OPENAI_TEMPERATURE, topP: PROBABILITY, stop: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "the hosted-families probe sweep, Gemini OpenAI-compat samplers: top_k, min_p, repetition_penalty and top_a each 400 'Unknown name' on every model (gemini-2.5-* and 3.1-pro-preview included). docs/law/model-matrix-google-gemini.md (probes C9, C10, C23): frequency_penalty and seed answer 400 'Unknown name', presence_penalty 400 'Penalty is not enabled for this model'; lane probe 2026-12-06: seed 400 'Unknown name \"seed\"' on gemini-3.1-flash-lite",
    },
  }),
  {
    match: { ids: googleIds(({ samplerSet }) => samplerSet === "gemini-3", GOOGLE_SPELLING.native), wire: WIRE.googleGenerativeAi },
    generation: { sampling: { temperature: OPENAI_TEMPERATURE, topP: PROBABILITY, topK: { min: 1, max: 64 }, seed: true, stop: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "docs/law/google-gemini-api-surface.md probe: presencePenalty or frequencyPenalty answers 400 INVALID_ARGUMENT 'Penalty is not enabled for this model' on gemini-3.6-flash and gemini-3.1-flash-lite; @ai-sdk/google marks both penalties Vertex-only and drops them on the Gemini API",
    },
  },
  // The ids `@ai-sdk/google` marks Vertex-only for penalties in its model table, and any `gemini-2.5` id its fallback
  // classifies by name. A listed id it marks penalties `true` (the `-latest` aliases, `gemini-3.1-pro-preview-customtools`) and
  // an unlisted one outside 2.5 (`gemini-3.1-flash-lite`, Gemma 4) send them.
  {
    match: {
      ids: googleIds(({ vertexOnlyPenalties }) => vertexOnlyPenalties, GOOGLE_SPELLING.native),
      wire: WIRE.googleGenerativeAi,
    },
    generation: { unsentSamplers: ["frequencyPenalty", "presencePenalty"] },
    evidence: {
      dated: "2026-12-07",
      cite: "@ai-sdk/google@4.0.138 (dist/index.js, read 2026-12-12): prepareRequest warns `unsupported` and sends neither penalty unless `isVertexProvider || sampling.penalties === true`; the listed rows for these ids state `penalties: vertexOnly`, and resolveUnlistedLanguageModelRow states it for `gemini-2.5` ids",
    },
  },
  {
    match: {
      model: "^(models/)?gemini-2[.]5([.-].*)?$",
      wire: WIRE.googleGenerativeAi,
    },
    generation: { unsentSamplers: ["frequencyPenalty", "presencePenalty"] },
    evidence: {
      dated: "2026-12-07",
      cite: "@ai-sdk/google@4.0.138 (dist/index.js, read 2026-12-12): prepareRequest warns `unsupported` and sends neither penalty unless `isVertexProvider || sampling.penalties === true`; the listed rows for these ids state `penalties: vertexOnly`, and resolveUnlistedLanguageModelRow states it for `gemini-2.5` ids",
    },
  },
  // These models ignore temperature, top-p and top-k on every route, so a knob for them would only mislead. The ids
  // 3.5 and 3.7 Flash are served by 3.6 and 3.8 Flash.
  {
    match: { ids: googleIds(({ ignoresSamplers }) => ignoresSamplers, GOOGLE_SPELLING.any) },
    generation: { sampling: { seed: true, stop: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/troubleshooting: Gemini 4 and Gemini 3.6 Flash and newer ignore custom temperature, topP and topK; gemini-flash-latest is served by 3.8 Flash. docs/law/google-gemini-api-surface.md probe: temperature 0 with topK 1 gave four different replies in four calls on gemini-3.6-flash and gemini-4-hydrogen, each 200; penalties answer 400",
    },
  },
  {
    match: { model: `^(google/|models/)?gemini-${GEMINI_4_LINE}$` },
    generation: { sampling: { seed: true, stop: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/troubleshooting: Gemini 4 and Gemini 3.6 Flash and newer ignore custom temperature, topP and topK; gemini-flash-latest is served by 3.8 Flash. docs/law/google-gemini-api-surface.md probe: temperature 0 with topK 1 gave four different replies in four calls on gemini-3.6-flash and gemini-4-hydrogen, each 200; penalties answer 400",
    },
  },
  ...onCompat({
    match: { ids: googleIds(({ ignoresSamplers }) => ignoresSamplers, GOOGLE_SPELLING.native) },
    generation: { sampling: { stop: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "The set above without seed, which the OpenAI-compatible layer answers 400 'Unknown name' (docs/law/model-matrix-google-gemini.md, probe C23)",
    },
  }),
  ...onCompat({
    match: { model: `^(models/)?gemini-${GEMINI_4_LINE}$` },
    generation: { sampling: { stop: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "The set above without seed, which the OpenAI-compatible layer answers 400 'Unknown name' (docs/law/model-matrix-google-gemini.md, probe C23)",
    },
  }),
  // Gemma 4 honours its samplers: temperature 0 with top-k 1 repeats one reply, temperature 2 does not. Neither route
  // takes a penalty, and the compatible layer also refuses seed and top-k. That layer honours a JSON schema too.
  {
    match: { model: `^(models/)?${GEMMA_4_ID}$`, wire: WIRE.googleGenerativeAi },
    generation: { sampling: { temperature: OPENAI_TEMPERATURE, topP: PROBABILITY, topK: { min: 0, max: 1000 }, seed: true, stop: true } },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-google-gemini.md, Probe log gm-native-*: on gemma-4-31b-it temperature 0 and 2, topP 0.9, topK 0, 40, 64 and 1000, seed and stopSequences each 200; temperature 2.5 and topP 1.5 400 with the range; frequencyPenalty 400 'Penalty is not enabled for this model'; three calls at temperature 0 with topK 1 gave one reply, three at temperature 2 gave three",
    },
  },
  ...onCompat(
    {
      match: { model: `^models/${GEMMA_4_ID}$` },
      generation: { sampling: { temperature: OPENAI_TEMPERATURE, topP: PROBABILITY, stop: true }, output: { structured: ["schema"] } },
      evidence: {
        dated: "2026-12-07",
        cite: "docs/law/model-matrix-google-gemini.md, Probe log gm-compat-*: on gemma-4-31b-it temperature 0.5 and 2, top_p and stop each 200, temperature 2.5 400 with the range; seed, top_k and frequency_penalty 400 'Unknown name', presence_penalty 400 'Penalty is not enabled for this model'; three calls at temperature 0 gave one reply, three at temperature 2 gave three; gm-compat-schema: a strict json_schema response_format -> 200 with the schema's keys",
      },
    },
    { model: `^${GOOGLE_GEMMA_IDS}$` },
  ),
  {
    match: { ids: googleIds(({ efforts }) => efforts === "low-to-high", GOOGLE_SPELLING.any) },
    generation: { reasoning: { effortLevels: ["low", "medium", "high"] } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: supported thinking levels by model; the customtools id is 3.1 Pro Preview's. Lane probe 2026-12-06: MINIMAL answers 400 on gemini-3.7-flash",
    },
  },
  // The level a turn with no pick runs at: the vendor's default per model, so the thought summary rides.
  {
    match: { ids: googleIds(({ defaultEffort }) => defaultEffort === "medium", GOOGLE_SPELLING.any) },
    generation: { reasoning: { defaultEffort: "medium" } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: 3.8 and 3.6 Flash default to medium; 3.5 and 3.7 Flash and gemini-flash-latest are served by them",
    },
  },
  {
    match: { ids: googleIds(({ defaultEffort }) => defaultEffort === "minimal", GOOGLE_SPELLING.any) },
    generation: { reasoning: { defaultEffort: "minimal" } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: 3.5 Flash-Lite and 3.1 Flash-Lite default to minimal; the preview and -latest ids are served by them",
    },
  },
  {
    match: { ids: googleIds(({ defaultEffort }) => defaultEffort === "high", GOOGLE_SPELLING.any) },
    generation: { reasoning: { defaultEffort: "high" } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: 3.1 Pro Preview and 3 Flash Preview default to high; gemini-pro-latest is served by 3.1 Pro Preview",
    },
  },
  {
    match: { ids: googleIdsOf(["gemini-2.5-flash-lite"], GOOGLE_SPELLING.any) },
    generation: { reasoning: { defaultEnabled: false } },
    evidence: { dated: "2026-12-06", cite: "https://aistudio.google.com/docs/thinking: Gemini 2.5 Flash-Lite does not think by default" },
  },
  {
    match: { ids: googleIds(({ efforts }) => efforts === "low-high", GOOGLE_SPELLING.any) },
    generation: { reasoning: { effortLevels: ["low", "high"] } },
    evidence: { dated: "2026-09-30", cite: "https://aistudio.google.com/docs/thinking: Gemini 3 Pro supports low and high thinking" },
  },
  {
    match: { ids: googleIds(({ efforts }) => efforts === "image-none", GOOGLE_SPELLING.any) },
    generation: { reasoning: { mode: "none", enabled: false, replay: "none" } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/image-generation: thinking applies to Gemini 3 image models",
    },
  },
  {
    match: { ids: googleIds(({ efforts }) => efforts === "image-minimal-high", GOOGLE_SPELLING.any) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["minimal", "high"] } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/image-generation: Gemini 3.1 image thinking supports minimal and high and cannot be disabled",
    },
  },
  {
    match: { ids: googleIds(({ efforts }) => efforts === "image-minimal-medium-high", GOOGLE_SPELLING.any) },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["minimal", "medium", "high"] } },
    evidence: {
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation 'Controlling thinking levels': Nano Banana 2.1 supports minimal, medium and high, default medium; Gemini 3 image thinking cannot be disabled in the API",
    },
  },
  {
    match: { ids: googleIds(({ efforts }) => efforts === "image-mandatory", GOOGLE_SPELLING.any) },
    generation: { reasoning: { mandatory: true } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/image-generation: Gemini 3 image thinking cannot be disabled; SDK keeps Pro image on the budget mapping",
    },
  },
  // A conversation that ends on a model turn: continued by the older ids, refused by the newer ones, the same split on
  // the native API, Google's OpenAI-compatible layer and OpenRouter. `gemini-3.5-flash` and `gemini-3.7-flash` are
  // served by 3.6 and 3.8 Flash, so they take those models' answer.
  {
    match: { ids: googleIds(({ prefill }) => prefill === "any-route", GOOGLE_SPELLING.any) },
    generation: { turns: { assistantPrefill: true } },
    evidence: {
      dated: "2026-12-06",
      cite: "the hosted-families probe sweep, case c5 (assistant tail 'A B C D E'): CONTINUES on gemini-3-flash-preview and 3.1-flash-lite through native generateContent, the OpenAI-compatible layer and OpenRouter; docs/law/google-gemini-api-surface.md probe: both still continue the model turn with 200 on native generateContent",
    },
  },
  {
    match: { ids: googleIds(({ prefill }) => prefill === "refused", GOOGLE_SPELLING.any) },
    generation: { turns: { assistantPrefill: false } },
    evidence: {
      dated: "2026-12-06",
      cite: "the hosted-families probe sweep, case c5: 400 'Requests ending with a model turn are not supported.' on gemini-3.5-flash-lite, 3.6-flash, 3.7-flash and 3.8-flash through native generateContent, the OpenAI-compatible layer and OpenRouter. docs/law/google-gemini-api-surface.md probe: the same 400 on gemini-4-hydrogen and on gemini-3.5-flash, whose replies report modelVersion gemini-3.6-flash",
    },
  },
  {
    match: { model: `^(google/|models/)?gemini-${GEMINI_4_LINE}$` },
    generation: { turns: { assistantPrefill: false } },
    evidence: {
      dated: "2026-12-06",
      cite: "the hosted-families probe sweep, case c5: 400 'Requests ending with a model turn are not supported.' on gemini-3.5-flash-lite, 3.6-flash, 3.7-flash and 3.8-flash through native generateContent, the OpenAI-compatible layer and OpenRouter. docs/law/google-gemini-api-surface.md probe: the same 400 on gemini-4-hydrogen and on gemini-3.5-flash, whose replies report modelVersion gemini-3.6-flash",
    },
  },
  {
    match: { ids: googleIds(({ embedding }) => embedding === "2", GOOGLE_SPELLING.any), wire: WIRE.openaiCompat },
    embedding: { input: ["text"] },
    evidence: {
      dated: "2026-09-30",
      cite: "The compatibility embedding transport sends scalar input strings; its imageEmbed method uses the vLLM messages dialect. Native Google carries per-value multimodal content. Advertised or declared route evidence may refine the compatibility input set.",
    },
  },
  {
    match: { ids: googleIdsOf(["gemini-2.5-flash"], GOOGLE_SPELLING.any), wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { budgetRange: { min: 1, max: 24_576 } } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/thinking?generate-content=true: model-specific positive thinking budget; zero is the explicit-off sentinel",
    },
  },
  {
    match: { ids: googleIdsOf(["gemini-2.5-flash-lite"], GOOGLE_SPELLING.any), wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { budgetRange: { min: 512, max: 24_576 } } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/thinking?generate-content=true: model-specific positive thinking budget; zero is the explicit-off sentinel",
    },
  },
  {
    match: { ids: googleIdsOf(["gemini-2.5-pro"], GOOGLE_SPELLING.any), wire: WIRE.googleGenerativeAi },
    generation: { reasoning: { budgetRange: { min: 128, max: 32_768 } } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/thinking?generate-content=true: model-specific positive thinking budget; zero is the explicit-off sentinel",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(?!.*(image|tts|live|transcribe))(2[-.]5-(flash|flash-lite|pro)(-|$)|3[-.])", provider: OPENROUTER_PROVIDER_ID },
    generation: {
      turns: { explicitPromptCache: true, promptCacheFormat: "cache-control", cacheMinTokens: 4096, fixedCacheTtl: "5m", promptCacheDefaultEnabled: false },
    },
    evidence: {
      dated: "2026-09-30",
      cite: "https://openrouter.ai/docs/guides/best-practices/prompt-caching: Gemini explicit content markers, fixed five-minute retention and minimum prefix; dynamic system tails cannot stay outside a cached system instruction",
    },
  },
  {
    match: { ids: googleIdsOf(["gemini-2.5-flash"], GOOGLE_SPELLING.any), provider: OPENROUTER_PROVIDER_ID },
    generation: { turns: { cacheMinTokens: 1024 } },
    evidence: {
      dated: "2026-09-30",
      cite: "https://openrouter.ai/docs/guides/best-practices/prompt-caching: OpenRouter Gemini 2.5 Flash explicit-cache minimum is 1024 tokens; native implicit caching has separate thresholds",
    },
  },
  {
    // Only OpenRouter reached these: the direct key got 404 for 2.5 and a quota 429 for 3.1-pro-preview.
    match: {
      ids: googleIds(({ prefill }) => prefill === "router" || prefill === "native-and-router", GOOGLE_SPELLING.routed),
      provider: OPENROUTER_PROVIDER_ID,
    },
    generation: { turns: { assistantPrefill: true } },
    evidence: {
      dated: "2026-10-03",
      cite: "the hosted-families probe sweep, OpenRouter google case c5: CONTINUES on gemini-2.5-flash, 2.5-flash-lite, 2.5-pro and 3.1-pro-preview. Earlier, OpenRouter Gemini 3.1 Pro took the final assistant prefix 'The answer is' and returned only ' ORBIT.' (2026-09-30)",
    },
  },
  {
    match: { ids: googleIds(({ prefill }) => prefill === "native" || prefill === "native-and-router", GOOGLE_SPELLING.native), wire: WIRE.googleGenerativeAi },
    generation: { turns: { assistantPrefill: true } },
    evidence: {
      dated: "2026-12-07",
      cite: "docs/law/model-matrix-google-gemini.md, Probe log gm-31pro-prefill: contents ending on the model turn 'one, two,' -> 200 continuing ' three, four, five' on gemini-3.1-pro-preview; the customtools id is the same model",
    },
  },
  {
    match: { model: `^(models/)?${GEMINI_ID}${NOT_CHAT_ONLY}`, wire: WIRE.googleGenerativeAi },
    generation: { tools: { parallel: true, requiredChoice: true, namedChoice: true, noneChoice: true, parallelControl: false } },
    evidence: {
      dated: "2026-10-05",
      cite: "https://aistudio.google.com/docs/function-calling?generate-content=true: parallel calls and AUTO/ANY/NONE choices; @ai-sdk/google/src/google-prepare-tools.ts maps named choices to ANY with allowedFunctionNames and exposes no parallel-call disable option",
    },
  },
  {
    match: {
      ids: googleIdsOf(["gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools", "gemini-pro-latest"], GOOGLE_SPELLING.native),
      provider: "google",
      wire: WIRE.googleGenerativeAi,
    },
    features: {
      pricing: {
        inputPerMTok: 2,
        outputPerMTok: 12,
        cacheReadPerMTok: 0.2,
        tiers: [{ minPromptTokens: 200_000, inputPerMTok: 4, outputPerMTok: 18, cacheReadPerMTok: 0.4 }],
      },
    },
    evidence: {
      dated: "2026-12-04",
      cite: `https://aistudio.google.com/docs/pricing#gemini-3.1-pro-preview, Standard paid tier per 1M tokens: input $2.00 and output $12.00 (thinking included) for prompts <= 200k tokens, $4.00 and $18.00 above; context caching $0.20 and $0.40 above; the page states the customtools id on the same row. ${ALIAS_PRICE_CITE}`,
    },
  },
  ...FLAT_PRICES.map(
    ({ model, aliases, ...rates }): ShippedRowInput => ({
      match: { ids: googleIdsOf([model, ...(aliases ?? [])], GOOGLE_SPELLING.native), provider: "google", wire: WIRE.googleGenerativeAi },
      features: { pricing: rates },
      evidence: {
        dated: "2026-12-06",
        cite: `https://aistudio.google.com/docs/pricing, Standard paid tier per 1M tokens: input, output (thinking included) and context caching read, one rate each at every prompt length and input kind; the caching storage fee is not a per-token rate and is not carried. ${ALIAS_PRICE_CITE}`,
      },
    }),
  ),
  ...AUDIO_SPLIT_PRICES.map(
    ({ model, aliases, audio, ...rates }): ShippedRowInput => ({
      match: { ids: googleIdsOf([model, ...(aliases ?? [])], GOOGLE_SPELLING.native), provider: "google", wire: WIRE.googleGenerativeAi },
      features: { pricing: { ...rates, inputByModality: { audio } } },
      evidence: {
        dated: "2026-12-05",
        cite: `https://aistudio.google.com/docs/pricing, Standard paid tier per 1M tokens: one input and context-caching rate for text, image and video and a higher one for audio, one output rate (thinking included), each at every prompt length; the caching storage fee is not a per-token rate and is not carried. ${ALIAS_PRICE_CITE}`,
      },
    }),
  ),
  {
    match: { ids: googleIds(({ defaultEffort }) => defaultEffort === "medium", GOOGLE_SPELLING.native), provider: "google", wire: WIRE.googleGenerativeAi },
    features: {
      pricing: {
        inputPerMTok: 0.75,
        outputPerMTok: 3.75,
        cacheReadPerMTok: 0.075,
        datedSteps: [{ from: "2027-01-01", inputPerMTok: 1.5, outputPerMTok: 7.5, cacheReadPerMTok: 0.15 }],
      },
    },
    evidence: {
      dated: "2026-12-05",
      cite: `https://aistudio.google.com/docs/pricing#gemini-3.8-flash and #gemini-3.6-flash, Standard paid tier per 1M tokens: input $0.75, output $3.75 (thinking included) and context caching $0.075 through December 31, 2026; $1.50, $7.50 and $0.15 starting January 1, 2027, one rate each at every prompt length and input kind. ${ALIAS_PRICE_CITE}`,
    },
  },
  // An embedding has no output tokens, so its output rate is zero.
  {
    match: { ids: googleIds(({ embedding }) => embedding === "001", GOOGLE_SPELLING.native), provider: "google", wire: WIRE.googleGenerativeAi },
    features: { pricing: { inputPerMTok: 0.15, outputPerMTok: 0 } },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/pricing, gemini-embedding-001, Standard paid tier: input $0.15 per 1M tokens",
    },
  },
  {
    match: { ids: googleIds(({ embedding }) => embedding === "2", GOOGLE_SPELLING.native), provider: "google", wire: WIRE.googleGenerativeAi },
    features: {
      pricing: {
        inputPerMTok: 0.2,
        outputPerMTok: 0,
        inputByModality: { image: { inputPerMTok: 0.45 }, audio: { inputPerMTok: 6.5 }, video: { inputPerMTok: 12 } },
      },
    },
    evidence: {
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/pricing, gemini-embedding-2, Standard paid tier per 1M input tokens: text $0.20, image $0.45, audio $6.50, video $12.00",
    },
  },
  // The request names `responseLogprobs` and `logprobs`, and every model this key reaches refuses them. A connection
  // whose model returns them states the depth in its own `declared` block.
  {
    match: { model: "^(models/)?gemini-", provider: "google" },
    generation: { logprobs: null },
    evidence: {
      dated: "2026-12-06",
      cite: "https://ai.google.dev/api/generate-content#generationconfig: responseLogprobs, and logprobs 0 to 20 only with it; live 2026-12-06 generateContent and streamGenerateContent with responseLogprobs true and logprobs 2: gemini-4-hydrogen, gemini-4-neon, gemini-3.6-flash, gemini-3.5-flash-lite, gemini-3.1-flash-lite and gemini-3-flash-preview answer 400 'Logprobs is not enabled for this model'; gemini-2.5-flash-lite answers 404, no longer available to new users",
    },
  },
] as const satisfies readonly ShippedRowInput[];
