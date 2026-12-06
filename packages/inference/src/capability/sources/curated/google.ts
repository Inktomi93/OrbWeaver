// Curated capability rows — google. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through the same zod the plugin/admin rows go through. File order is
// composition order (a later row refines an earlier one). Adding a model is a row here + the table test.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";

interface FlatPrice {
  /** The model key as the key fold spells it, after any `models/` prefix. */
  readonly model: string;
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok: number;
}

/** The models priced at one input, one output and one cache-read rate for every input kind and prompt length, per 1M
 *  tokens, Standard paid tier. A model whose input price splits by modality or steps on a date is not here: one rate
 *  would misbill part of its turns. */
const FLAT_PRICES: readonly FlatPrice[] = [
  { model: "gemini-4-carbon", inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2 },
  { model: "gemini-4-neon", inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.15 },
  { model: "gemini-4-hydrogen", inputPerMTok: 1.5, outputPerMTok: 7.5, cacheReadPerMTok: 0.075 },
  { model: "gemini-3.5-flash-lite", inputPerMTok: 0.3, outputPerMTok: 2.5, cacheReadPerMTok: 0.03 },
];

/** The models whose audio input and its cache reads cost more than text, image and video input, per 1M tokens, Standard
 *  paid tier; output is one rate. */
const AUDIO_SPLIT_PRICES: readonly (FlatPrice & { readonly audio: { readonly inputPerMTok: number; readonly cacheReadPerMTok: number } })[] = [
  { model: "gemini-3-flash-preview", inputPerMTok: 0.5, outputPerMTok: 3, cacheReadPerMTok: 0.05, audio: { inputPerMTok: 1, cacheReadPerMTok: 0.1 } },
  { model: "gemini-3.1-flash-lite", inputPerMTok: 0.25, outputPerMTok: 1.5, cacheReadPerMTok: 0.025, audio: { inputPerMTok: 0.5, cacheReadPerMTok: 0.05 } },
];

export const googleRows = [
  {
    match: {
      model:
        "^(google/|models/)?gemini-(2[-.]5-(flash|flash-lite|pro)|3-flash-preview|3[-.]1-(flash-lite|pro-preview)|3[-.]5-flash(-lite)?|3[-.][678]-flash|4-(?!live)[a-z]+)$",
      provider: "google",
      wire: "google-generative-ai",
    },
    generation: { turns: { providerImplicitPromptCache: true, explicitPromptCache: false, promptCacheDefaultEnabled: false } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/caching?generate-content=true: implicit caching automatically enabled on Gemini 2.5 and newer, no hit/savings guarantee and no request opt-in; Gemini 4 takes no explicit cache. This row covers current native text models only; managed cachedContents resource creation is owner-parked, not an app marker control. docs/law/google-gemini-api-surface.md probe: gemini-4-hydrogen read 14,721 of 16,770 prompt tokens from cache on the second call",
    },
  },
  {
    match: {
      model: "^(google/|models/)?gemini-(?!embedding)",
    },
    kind: "generation",
    generation: {
      input: ["text", "image", "video"],
      sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, topK: { min: 1, max: 64 }, seed: true, stop: true },
      reasoning: { mode: "none", enabled: false, replay: "none" },
      maxStopSequences: 5,
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "resolve-model-capability.ts FAMILY_REASONING.google (budget) with ANTHROPIC_BUDGET_RANGE — the tree's existing cell; OR's advertised row supersedes when present. stopSequences accepts 'up to 5' (aistudio.google.com/api-reference/generate-content/generate-content, read 2026-12-03). No tool ceiling: no docs page states a cap on function declarations, and gemini-3.1-flash-lite answered 200 to 129 and to 600 (docs/law/google-gemini-api-surface.md probe)",
    },
  },
  {
    match: { model: "^(models/)?gemini-(?!embedding)(?!.*(image|nano-banana|transcribe|tts|live|computer-use))", wire: "google-generative-ai" },
    generation: { input: ["text", "image", "video", "audio", "file"] },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/models: the Gemini text models take text, image, video, audio and PDF input. docs/law/google-gemini-api-surface.md probe: inline application/pdf and audio/wav answer 200 on gemini-3.1-flash-lite and gemini-4-hydrogen, and both read the PDF text back",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(?!embedding)" },
    // Gemini keeps a system message only as the leading system instruction: no route leaves a later one in place, so
    // a system row that ends or sits inside the history folds, on every route. The message-handling floor is not
    // stated: adjacent same-role rows pass everywhere, but whether a history may open on a model turn is unmeasured.
    generation: { turns: { midConversationSystem: false, historySystemRows: false } },
    evidence: {
      tier: "curated",
      dated: "2026-10-03",
      cite: "@ai-sdk/google@4.0.102 convertToGoogleMessages (re-read 2026-12-05): a system message after the first user or assistant message throws 'system messages are only supported at the beginning of the conversation'; https://aistudio.google.com/docs/text-generation#system-instructions (a request's system instruction is one field beside contents). scripts/probes/hosted-families/RESULTS.md (2026-10-03): the OpenAI-compatible layer accepts a later system message and lifts it into the instruction, OpenRouter hoists it to systemInstruction, and native contents refuse role system on 3.5-flash-lite, 3.6, 3.7 and 3.8-flash (400 'Role 'system' is not supported'); a hoisted trailing row went unobeyed on OpenRouter 3.1-flash-lite and 3.1-pro-preview; user,user and model,model 200 on every route",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(?!embedding)(?!.*(image|nano-banana|transcribe|tts|live))" },
    generation: { tools: { parallel: true }, output: { structured: ["schema"] } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/models: general Gemini text models support function calling and structured output; specialized media models do not inherit these tasks",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(2[-.]5|3)(?!.*(transcribe|tts|live))" },
    generation: { reasoning: { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 32_000 }, replay: "signed" } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/thinking: Gemini 2.5 and 3 support thinking; route rows spell budget versus effort",
    },
  },
  {
    match: {
      model: "^(google/|models/)?gemini-(2[-.]5-flash-image|3-pro-image|3[-.]1-flash-image|3[-.]1-flash-lite-image|nano-banana-2[-.]1)(-preview)?$",
    },
    generation: {
      input: ["text", "image"],
      output: {
        modalities: ["text", "image"],
      },
      image: { edit: true },
    },
    evidence: {
      tier: "curated",
      dated: "2026-09-19",
      cite: "§6.7 'go look at nano banana' — a chat model whose output modalities include image and that edits prior pictures across turns",
    },
  },
  // Google's model list names a speech model and a music model with the same `generateContent` method as a chat model,
  // so what each answers with is stated here. The live list (2026-12-05) carried gemini-2.5-flash-preview-tts,
  // gemini-2.5-pro-preview-tts, gemini-3.1-flash-tts-preview, gemini-3.8-flash-tts and gemini-3.8-flash-lite-tts.
  {
    match: { model: "^(google/|models/)?gemini-[0-9][-.0-9a-z]*-tts(-preview)?$" },
    generation: { input: ["text"], output: { modalities: ["audio"] } },
    evidence: {
      tier: "curated",
      dated: "2026-12-05",
      cite: "https://aistudio.google.com/docs/speech-generation: 'TTS models accept text-only inputs and produce audio-only outputs'",
    },
  },
  {
    match: { model: "^(google/|models/)?lyria-" },
    generation: { output: { modalities: ["audio", "text"] } },
    evidence: {
      tier: "curated",
      dated: "2026-12-05",
      cite: "https://aistudio.google.com/docs/music-generation: lyria-3-clip-preview and lyria-3.5 return MP3 audio as output_audio and the lyrics as output_text",
    },
  },
  // The live list (2026-12-05) names these families with `generateContent` too. Four serve no task this app sends on the
  // Gemini wire, so no list carries them. Two are chat models and stay listed: Gemini Robotics ER (2 and 1.6: text,
  // image, video and audio in, text out, function calling; aistudio.google.com/docs/robotics-overview) and Gemini
  // 2.5 Computer Use (image and text in, text out; aistudio.google.com/docs/models/gemini-2.5-computer-use-preview-10-2025).
  {
    match: { model: "^(models/)?deep-research-", wire: "google-generative-ai" },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://aistudio.google.com/docs/deep-research: 'The Deep Research agent is exclusively available using the Interactions API. You cannot access it through generate_content.'",
      },
    },
  },
  {
    match: { model: "^(models/)?antigravity-", wire: "google-generative-ai" },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://aistudio.google.com/docs/models/antigravity-preview-09-2026: an agent code for the Interactions API, 'a general-purpose managed agent that autonomously plans, reasons, runs code, manages files, and browses the web inside a secure, isolated Linux sandbox'",
      },
    },
  },
  {
    match: { model: "^(models/)?gemini-omni-", wire: "google-generative-ai" },
    catalog: {
      unlisted: {
        reason: "api-not-on-wire",
        cite: "https://aistudio.google.com/docs/models/gemini-omni-flash: output 'Video with native Audio, Text'; generated videos are refined and edited 'through natural language conversations using the Interactions API'",
      },
    },
  },
  {
    match: { model: "^(models/)?gemini-[0-9][-.0-9]*-transcribe(-live)?$", wire: "google-generative-ai" },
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
    match: { model: "^(models/)?gemini-(2[-.]5-(pro|flash|flash-lite)|4-argon)$", provider: "google", wire: "google-generative-ai" },
    catalog: {
      unlisted: {
        reason: "retired",
        cite: "docs/law/google-gemini-api-surface.md, Models (Probe): gemini-2.5-pro, gemini-2.5-flash, gemini-2.5-flash-lite and gemini-4-argon each answer 404 NOT_FOUND 'This model ... is no longer available to new users. Please update your code to use models/<replacement>' while models.list still lists them; https://aistudio.google.com/docs/deprecations",
      },
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(2[-.]5-flash-image|3-pro-image)(-preview)?$" },
    generation: { image: { aspectRatios: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] } },
    evidence: {
      tier: "curated",
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation, the 3 Pro Image and Gemini 2.5 Flash Image resolution tables: ten aspect ratios",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(nano-banana-2[-.]1|3[-.]1-flash-image|3[-.]1-flash-lite-image)(-preview)?$" },
    generation: { image: { aspectRatios: ["1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"] } },
    evidence: {
      tier: "curated",
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation, the Nano Banana 2.1 and 3.1 Flash Image resolution tables: fourteen aspect ratios; https://aistudio.google.com/docs/models/gemini-3.1-flash-lite-image states a discrete set of 14",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(nano-banana-2[-.]1|3[-.]1-flash-image|3-pro-image)(-preview)?$" },
    generation: { image: { sizes: ["1K", "2K", "4K"] } },
    evidence: {
      tier: "curated",
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation 'Generate images up to 4K resolution': Gemini 3 image models take image_size 1K, 2K and 4K (uppercase K), default 1K",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-3[-.]1-flash-image(-preview)?$" },
    generation: { image: { sizes: ["512", "1K", "2K", "4K"] } },
    evidence: {
      tier: "curated",
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation: Gemini 3.1 Flash Image adds the 512px resolution, which Nano Banana 2.1 does not support",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-3[-.]1-flash-lite-image(-preview)?$" },
    generation: { image: { sizes: ["1K"] } },
    evidence: {
      tier: "curated",
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/models/gemini-3.1-flash-lite-image: supported image_size values are 1K; 2K and 4K are unsupported",
    },
  },
  // Google's compatibility catalog omits limits and prefixes ids with `models/`; native discovery advertises limits.
  {
    match: {
      model:
        "^(google/|models/)?gemini-(3[-.]8-flash|3[-.]7-flash|3[-.]6-flash|3[-.]5-flash|3[-.]5-flash-lite|3[-.]1-flash-lite|3[-.]1-pro-preview|3-flash-preview|2[-.]5-flash|2[-.]5-flash-lite|2[-.]5-pro)$",
    },
    generation: {
      context: {
        window: 1_048_576,
      },
      output: {
        maxTokens: { min: 1, max: 65_536 },
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-09-25",
      cite: "Input token limit 1,048,576, output token limit 65,536: aistudio.google.com/docs/models/<id> for each listed id; the compatibility list shape per discuss.ai.google.dev/t/openai-comp-get-model-details/66120",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-4-(carbon|neon|hydrogen)$" },
    generation: { context: { window: 1_048_576 }, output: { maxTokens: { min: 1, max: 65_536 } } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/models/gemini-4-carbon, /gemini-4-neon and /gemini-4-hydrogen: a 1,048,576-token window and 65,536 output tokens per request. docs/law/google-gemini-api-surface.md probe: models.list states inputTokenLimit 1048576 for every Gemini 4 id",
    },
  },
  {
    match: {
      model: "^(google/|models/)?gemini-(3[-.]1-flash-image|nano-banana-2[-.]1)(-preview)?$",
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
      tier: "curated",
      dated: "2026-09-25",
      cite: "Input token limit 131,072, output token limit 32,768: aistudio.google.com/docs/models/{gemini-3.1-flash-image,gemini-nano-banana-2.1}",
    },
  },
  {
    match: {
      model: "^(google/|models/)?gemini-(2[-.]5-flash-image|3-pro-image)(-preview)?$",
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
      tier: "curated",
      dated: "2026-09-25",
      cite: "Input token limit 65,536, output token limit 32,768: aistudio.google.com/docs/models/{gemini-2.5-flash-image,gemini-3-pro-image}",
    },
  },
  {
    match: {
      model: "^(google/|models/)?gemini-3[-.]1-flash-lite-image(-preview)?$",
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
      tier: "curated",
      dated: "2026-09-25",
      cite: "Input token limit 65,536, output token limit 4,096: aistudio.google.com/docs/models/gemini-3.1-flash-lite-image",
    },
  },
  // The compatibility route: a `custom-openai` row against Google's OpenAI-compatible layer. That layer takes reasoning as
  // `reasoning_effort`; a token budget needs its `extra_body.google.thinking_config`, which the openai-compatible
  // transport never sends, and its thought signatures ride tool calls, not a replayed reasoning part. The image ids
  // are not in its effort table and keep the family cell.
  {
    match: {
      model: "^(models/)?gemini-(2[-.]5|3)(?!.*-image)",
      provider: "custom-openai",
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
      tier: "curated",
      dated: "2026-09-25",
      cite: "aistudio.google.com/docs/openai 'Thinking': reasoning_effort minimal, low, medium and high map to thinking_level on Gemini 3 and thinking_budget 1,024/1,024/8,192/24,576 on Gemini 2.5; thinking_budget only through extra_body.google.thinking_config. Reasoning-part replay remains none; required tool-call thought signatures are preserved separately by backends/v4/stream.ts and prompt.ts, including when reasoning carry is off.",
    },
  },
  {
    match: {
      model: "^(models/)?gemini-(3[-.]|2[-.]5-pro)(?!.*-image)",
      provider: "custom-openai",
    },
    generation: {
      reasoning: {
        mandatory: true,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-09-25",
      cite: "aistudio.google.com/docs/openai: 'you can set reasoning_effort to \"none\" for 2.5 models. Reasoning cannot be turned off for Gemini 2.5 Pro or 3 models.'",
    },
  },
  {
    match: { model: "^(models/)?gemini-4(?!.*(image|transcribe|tts|live))", provider: "custom-openai" },
    generation: {
      reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium", replay: "none" },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "aistudio.google.com/docs/openai 'Thinking': reasoning_effort maps to thinking_level on Gemini 4; none disables thinking on 2.5 only. Defaults per model from /docs/models (Carbon medium). docs/law/google-gemini-api-surface.md probe: MINIMAL answers 400 on every Gemini 4",
    },
  },
  {
    match: { model: "^(models/)?gemini-4-(neon|hydrogen)(?!.*(image|transcribe|tts|live))", provider: "custom-openai" },
    generation: { reasoning: { effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "high" } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "aistudio.google.com/docs/openai 'Thinking': xhigh maps to xhigh on gemini-4-neon and gemini-4-hydrogen only; their default level is high (/docs/models/gemini-4-neon, /gemini-4-hydrogen)",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-embedding-001$" },
    kind: "embedding",
    embedding: { dims: 3072, mrl: true, maxInputTokens: 2048, input: ["text"], output: ["vector"], instructionAware: false, retrievalTaskType: true },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/embeddings: Embedding 1 dimensions, token limits, task types and normalization",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-embedding-2(-preview)?$" },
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
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/embeddings: Embedding 2 retrieval query/document scaffolds, multimodal inputs, dimensions and normalization",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(3[-.]|2[-.]5-pro)(?!.*-image)" },
    generation: { reasoning: { mandatory: true } },
    evidence: { tier: "curated", dated: "2026-09-30", cite: "https://aistudio.google.com/docs/thinking: Gemini 3 and 2.5 Pro cannot disable thinking" },
  },
  {
    match: { model: "^(google/|models/)?gemini-3(?!.*-image)", wire: "google-generative-ai" },
    generation: { reasoning: { mode: "effort", effortLevels: ["minimal", "low", "medium", "high"], replay: "signed" } },
    evidence: { tier: "curated", dated: "2026-09-30", cite: "https://aistudio.google.com/docs/thinking: native Gemini 3 thinkingLevel" },
  },
  // Gemini 4 thinks on every turn and answers 400 to a level it lacks, so each model's levels are stated here. A turn
  // with no pick still names the default level, so `includeThoughts` rides and the thought summary shows.
  {
    match: { model: "^(google/|models/)?gemini-4(?!.*(image|transcribe|tts|live))", wire: "google-generative-ai" },
    generation: {
      reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium", replay: "signed" },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/thinking: thinkingLevel is required for Gemini 4, thinking cannot be turned off, minimal is unsupported; gemini-4-carbon levels low, medium, high (default medium). docs/law/google-gemini-api-surface.md probe: MINIMAL and Carbon XHIGH answer 400",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-4-(neon|hydrogen)(?!.*(image|transcribe|tts|live))", wire: "google-generative-ai" },
    generation: { reasoning: { effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "high" } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/models/gemini-4-neon and /gemini-4-hydrogen: levels low, medium, high, xhigh (default high). docs/law/google-gemini-api-surface.md probe: both take XHIGH",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-3(?!.*-image)" },
    generation: {
      sampling: {
        temperature: { min: 0, max: 2 },
        topP: { min: 0, max: 1 },
        topK: { min: 1, max: 64 },
        seed: true,
        stop: true,
        frequencyPenalty: { min: -2, max: 2 },
        presencePenalty: { min: -2, max: 2 },
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/api-reference/generate-content/generate-content: generationConfig names presencePenalty and frequencyPenalty. The native rows below restate the set without them: the raw API answers 400 to both (docs/law/google-gemini-api-surface.md)",
    },
  },
  // Google's OpenAI-compatible layer refuses `top_k` by name, so the two sets above lose it on that route.
  {
    match: { model: "^(models/)?gemini-(?!embedding)", provider: "custom-openai" },
    generation: { sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, seed: true, stop: true } },
    evidence: {
      tier: "curated",
      dated: "2026-10-03",
      cite: "scripts/probes/hosted-families/RESULTS.md, Gemini OpenAI-compat samplers: top_k, min_p, repetition_penalty and top_a each 400 'Unknown name' on every model (gemini-2.5-* and 3.1-pro-preview included); the rest of the family set is unchanged",
    },
  },
  {
    match: { model: "^(models/)?gemini-3(?!.*-image)", provider: "custom-openai" },
    generation: {
      sampling: {
        temperature: { min: 0, max: 2 },
        topP: { min: 0, max: 1 },
        seed: true,
        stop: true,
        frequencyPenalty: { min: -2, max: 2 },
        presencePenalty: { min: -2, max: 2 },
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-10-03",
      cite: "scripts/probes/hosted-families/RESULTS.md, Gemini OpenAI-compat samplers: top_k 400 'Unknown name' on gemini-3-flash-preview, 3.1-flash-lite, 3.1-pro-preview, 3.5-flash, 3.5-flash-lite, 3.6-flash, 3.7-flash, 3.8-flash; the Gemini 3 set above otherwise",
    },
  },
  {
    match: { model: "^(models/)?gemini-3(?!.*-image)", wire: "google-generative-ai" },
    generation: { sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, topK: { min: 1, max: 64 }, seed: true, stop: true } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "docs/law/google-gemini-api-surface.md probe: presencePenalty or frequencyPenalty answers 400 INVALID_ARGUMENT 'Penalty is not enabled for this model' on gemini-3.6-flash and gemini-3.1-flash-lite; @ai-sdk/google marks both penalties Vertex-only and drops them on the Gemini API",
    },
  },
  // These models ignore temperature, top-p and top-k on every route, so a knob for them would only mislead. The ids
  // 3.5 and 3.7 Flash are served by 3.6 and 3.8 Flash.
  {
    match: { model: "^(google/|models/)?gemini-(4-(?!live)[a-z]+|3[-.][5-8]-flash)$" },
    generation: { sampling: { seed: true, stop: true } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/troubleshooting: Gemini 4 and Gemini 3.6 Flash and newer ignore custom temperature, topP and topK. docs/law/google-gemini-api-surface.md probe: temperature 0 with topK 1 gave four different replies in four calls on gemini-3.6-flash and gemini-4-hydrogen, each 200; penalties answer 400",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(3[-.]7-flash|3[-.]8-flash|3[-.]1-pro-preview)$" },
    generation: { reasoning: { effortLevels: ["low", "medium", "high"] } },
    evidence: { tier: "curated", dated: "2026-09-30", cite: "https://aistudio.google.com/docs/thinking: supported thinking levels by model" },
  },
  {
    match: { model: "^(google/|models/)?gemini-3-pro-preview$" },
    generation: { reasoning: { effortLevels: ["low", "high"] } },
    evidence: { tier: "curated", dated: "2026-09-30", cite: "https://aistudio.google.com/docs/thinking: Gemini 3 Pro supports low and high thinking" },
  },
  {
    match: { model: "^(google/|models/)?gemini-2[-.]5-flash-image(-preview)?$" },
    generation: { reasoning: { mode: "none", enabled: false, replay: "none" } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/image-generation: thinking applies to Gemini 3 image models",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-3[-.]1-flash(-lite)?-image(-preview)?$" },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["minimal", "high"] } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/image-generation: Gemini 3.1 image thinking supports minimal and high and cannot be disabled",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-nano-banana-2[-.]1(-preview)?$" },
    generation: { reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["minimal", "medium", "high"] } },
    evidence: {
      tier: "curated",
      dated: "2026-11-30",
      cite: "https://aistudio.google.com/docs/image-generation 'Controlling thinking levels': Nano Banana 2.1 supports minimal, medium and high, default medium; Gemini 3 image thinking cannot be disabled in the API",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-3-pro-image(-preview)?$" },
    generation: { reasoning: { mandatory: true } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/image-generation: Gemini 3 image thinking cannot be disabled; SDK keeps Pro image on the budget mapping",
    },
  },
  // A conversation that ends on a model turn: continued by the older ids, refused by the newer ones, the same split on
  // the native API, Google's OpenAI-compatible layer and OpenRouter. `gemini-3.5-flash` and `gemini-3.7-flash` are
  // served by 3.6 and 3.8 Flash, so they take those models' answer.
  {
    match: { model: "^(google/|models/)?gemini-(3-flash-preview|3[-.]1-flash-lite)$" },
    generation: { turns: { assistantPrefill: true } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "scripts/probes/hosted-families/RESULTS.md, case c5 (assistant tail 'A B C D E'): CONTINUES on gemini-3-flash-preview and 3.1-flash-lite through native generateContent, the OpenAI-compatible layer and OpenRouter; docs/law/google-gemini-api-surface.md probe: both still continue the model turn with 200 on native generateContent",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-(3[-.]5-flash-lite|3[-.][5-8]-flash|4-(?!live)[a-z]+)$" },
    generation: { turns: { assistantPrefill: false } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "scripts/probes/hosted-families/RESULTS.md, case c5: 400 'Requests ending with a model turn are not supported.' on gemini-3.5-flash-lite, 3.6-flash, 3.7-flash and 3.8-flash through native generateContent, the OpenAI-compatible layer and OpenRouter. docs/law/google-gemini-api-surface.md probe: the same 400 on gemini-4-hydrogen and on gemini-3.5-flash, whose replies report modelVersion gemini-3.6-flash",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-embedding-2(-preview)?$", wire: "openai-compat" },
    embedding: { input: ["text"] },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "The compatibility embedding transport sends scalar input strings; its imageEmbed method uses the vLLM messages dialect. Native Google carries per-value multimodal content. Advertised or declared route evidence may refine the compatibility input set.",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-2[-.]5-flash$", wire: "google-generative-ai" },
    generation: { reasoning: { budgetRange: { min: 1, max: 24_576 } } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/thinking?generate-content=true: model-specific positive thinking budget; zero is the explicit-off sentinel",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-2[-.]5-flash-lite$", wire: "google-generative-ai" },
    generation: { reasoning: { budgetRange: { min: 512, max: 24_576 } } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://aistudio.google.com/docs/thinking?generate-content=true: model-specific positive thinking budget; zero is the explicit-off sentinel",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-2[-.]5-pro$", wire: "google-generative-ai" },
    generation: { reasoning: { budgetRange: { min: 128, max: 32_768 } } },
    evidence: {
      tier: "curated",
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
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://openrouter.ai/docs/guides/best-practices/prompt-caching: Gemini explicit content markers, fixed five-minute retention and minimum prefix; dynamic system tails cannot stay outside a cached system instruction",
    },
  },
  {
    match: { model: "^(google/|models/)?gemini-2[-.]5-flash$", provider: OPENROUTER_PROVIDER_ID },
    generation: { turns: { cacheMinTokens: 1024 } },
    evidence: {
      tier: "curated",
      dated: "2026-09-30",
      cite: "https://openrouter.ai/docs/guides/best-practices/prompt-caching: OpenRouter Gemini 2.5 Flash explicit-cache minimum is 1024 tokens; native implicit caching has separate thresholds",
    },
  },
  {
    // Only OpenRouter reached these: the direct key got 404 for 2.5 and a quota 429 for 3.1-pro-preview.
    match: { model: "^google/gemini-(2[-.]5-(flash|flash-lite|pro)|3[-.]1-pro-preview)$", provider: OPENROUTER_PROVIDER_ID },
    generation: { turns: { assistantPrefill: true } },
    evidence: {
      tier: "curated",
      dated: "2026-10-03",
      cite: "scripts/probes/hosted-families/RESULTS.md, OpenRouter google case c5: CONTINUES on gemini-2.5-flash, 2.5-flash-lite, 2.5-pro and 3.1-pro-preview. Earlier, OpenRouter Gemini 3.1 Pro took the final assistant prefix 'The answer is' and returned only ' ORBIT.' (2026-09-30)",
    },
  },
  {
    match: { model: "^(models/)?gemini-(?!embedding)(?!.*(image|nano-banana|transcribe|tts|live))", wire: "google-generative-ai" },
    generation: { tools: { parallel: true, requiredChoice: true, namedChoice: true, noneChoice: true, parallelControl: false } },
    evidence: {
      tier: "curated",
      dated: "2026-10-05",
      cite: "https://aistudio.google.com/docs/function-calling?generate-content=true: parallel calls and AUTO/ANY/NONE choices; @ai-sdk/google/src/google-prepare-tools.ts maps named choices to ANY with allowedFunctionNames and exposes no parallel-call disable option",
    },
  },
  {
    match: { ids: ["google/gemini-3.8-flash", "google/gemini-3.1-pro-preview"], provider: OPENROUTER_PROVIDER_ID },
    generation: { tools: { parallel: true, parallelControl: false } },
    evidence: {
      tier: "curated",
      dated: "2026-10-05",
      cite: "scripts/probes/gemini-capabilities/RESULTS.md: current OpenRouter endpoint rows advertise no parallel_tool_calls; default routing emitted two calls with the field false on both model ids. Strict parameter routing returned 404; the precise refusal wording is unclassified.",
    },
  },
  {
    match: { model: "^(models/)?gemini-3[-.]1-pro-preview(-customtools)?$", provider: "google", wire: "google-generative-ai" },
    features: {
      pricing: {
        inputPerMTok: 2,
        outputPerMTok: 12,
        cacheReadPerMTok: 0.2,
        tiers: [{ minPromptTokens: 200_000, inputPerMTok: 4, outputPerMTok: 18, cacheReadPerMTok: 0.4 }],
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-04",
      cite: "https://aistudio.google.com/docs/pricing#gemini-3.1-pro-preview, Standard paid tier per 1M tokens: input $2.00 and output $12.00 (thinking included) for prompts <= 200k tokens, $4.00 and $18.00 above; context caching $0.20 and $0.40 above; the page states the customtools id on the same row",
    },
  },
  ...FLAT_PRICES.map(
    ({ model, ...rates }): CapabilityOverrideInput => ({
      match: { model: `^(models/)?${model.replaceAll(".", "[-.]")}$`, provider: "google", wire: "google-generative-ai" },
      features: { pricing: rates },
      evidence: {
        tier: "curated",
        dated: "2026-12-04",
        cite: "https://aistudio.google.com/docs/pricing, Standard paid tier per 1M tokens: input, output (thinking included) and context caching read, one rate each at every prompt length and input kind; the caching storage fee is not a per-token rate and is not carried",
      },
    }),
  ),
  ...AUDIO_SPLIT_PRICES.map(
    ({ model, audio, ...rates }): CapabilityOverrideInput => ({
      match: { model: `^(models/)?${model.replaceAll(".", "[-.]")}$`, provider: "google", wire: "google-generative-ai" },
      features: { pricing: { ...rates, inputByModality: { audio } } },
      evidence: {
        tier: "curated",
        dated: "2026-12-05",
        cite: "https://aistudio.google.com/docs/pricing, Standard paid tier per 1M tokens: one input and context-caching rate for text, image and video and a higher one for audio, one output rate (thinking included), each at every prompt length; the caching storage fee is not a per-token rate and is not carried",
      },
    }),
  ),
  {
    match: { model: "^(models/)?gemini-3[-.][68]-flash$", provider: "google", wire: "google-generative-ai" },
    features: {
      pricing: {
        inputPerMTok: 0.75,
        outputPerMTok: 3.75,
        cacheReadPerMTok: 0.075,
        datedSteps: [{ from: "2027-01-01", inputPerMTok: 1.5, outputPerMTok: 7.5, cacheReadPerMTok: 0.15 }],
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-05",
      cite: "https://aistudio.google.com/docs/pricing#gemini-3.8-flash and #gemini-3.6-flash, Standard paid tier per 1M tokens: input $0.75, output $3.75 (thinking included) and context caching $0.075 through December 31, 2026; $1.50, $7.50 and $0.15 starting January 1, 2027, one rate each at every prompt length and input kind",
    },
  },
  // An embedding has no output tokens, so its output rate is zero.
  {
    match: { model: "^(models/)?gemini-embedding-001$", provider: "google", wire: "google-generative-ai" },
    features: { pricing: { inputPerMTok: 0.15, outputPerMTok: 0 } },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/pricing, gemini-embedding-001, Standard paid tier: input $0.15 per 1M tokens",
    },
  },
  {
    match: { model: "^(models/)?gemini-embedding-2(-preview)?$", provider: "google", wire: "google-generative-ai" },
    features: {
      pricing: {
        inputPerMTok: 0.2,
        outputPerMTok: 0,
        inputByModality: { image: { inputPerMTok: 0.45 }, audio: { inputPerMTok: 6.5 }, video: { inputPerMTok: 12 } },
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "https://aistudio.google.com/docs/pricing, gemini-embedding-2, Standard paid tier per 1M input tokens: text $0.20, image $0.45, audio $6.50, video $12.00",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
