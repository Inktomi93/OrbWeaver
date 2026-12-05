import type { JSONObject, LanguageModelV4CallOptions } from "@ai-sdk/provider";
import type { GenerationCapability, ImageDetail, ResolvedWarning } from "@orb/contracts/inference";
import type { GoogleChatRequest, Resolved } from "#contract";
import { ProviderError } from "#contract";
import type { ComposedTurn } from "#src/contract/compose.ts";
import type { StructuredAsk } from "#src/contract/structured.ts";
import { plannedOptions, standardSampling } from "../v4/options.ts";
import { GOOGLE_KEY } from "./model.ts";

const GOOGLE_EXTRA_KEYS = new Set(["cachedContent", "safetySettings", "threshold", "audioTimestamp", "mediaResolution", "imageConfig"]);
const CACHED_CONTENT_REFERENCE = /^cachedContents\/[^/\s]+$/u;

function validateCachedContent(req: GoogleChatRequest): void {
  const reference = req.connection.extras?.["cachedContent"];
  if (reference === undefined) {
    return;
  }
  if (typeof reference !== "string" || !CACHED_CONTENT_REFERENCE.test(reference)) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google cachedContent must name an existing cachedContents resource" });
  }
  if (
    req.systemPrompt.static.trim().length > 0 ||
    req.systemPrompt.dynamic.trim().length > 0 ||
    req.history.some((row) => row.role === "system") ||
    (req.tools?.length ?? 0) > 0 ||
    req.toolChoice !== undefined
  ) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: "Google cachedContent owns immutable system instructions and tools; remove the cachedContent reference to send this prompt unchanged",
    });
  }
}

export function googleExtras(connection: Resolved, warnings: ResolvedWarning[]): JSONObject {
  const allowed: JSONObject = {};
  for (const [key, value] of Object.entries(connection.extras ?? {})) {
    if (GOOGLE_EXTRA_KEYS.has(key)) {
      allowed[key] = value;
    } else {
      warnings.push({ code: "custom_parameters_ignored", key, message: `Google extras key "${key}" is unsupported or owned by the task` });
    }
  }
  return allowed;
}

/** The attachment detail level as Gemini's request-wide `generationConfig.mediaResolution`
 *  (https://ai.google.dev/api/generate-content, MediaResolution); `auto` leaves the model's default. */
const MEDIA_RESOLUTION: Readonly<Record<ImageDetail, string | null>> = {
  auto: null,
  low: "MEDIA_RESOLUTION_LOW",
  high: "MEDIA_RESOLUTION_HIGH",
};

/** The detail level rides only on a turn that carries an image; a row's own `mediaResolution` extra outranks it. */
function googleMediaResolution(req: GoogleChatRequest): JSONObject {
  const resolution = req.attachmentQuality === undefined ? null : MEDIA_RESOLUTION[req.attachmentQuality.imageDetail];
  const carriesImage = req.history.some((row) => row.content.some((part) => part.type === "image"));
  return resolution === null || !carriesImage ? {} : { mediaResolution: resolution };
}

/** The turn's tools and tool choice, or neither where the model takes no function tools (said, not dropped). */
export function googleToolAsk(
  req: GoogleChatRequest,
  generation: GenerationCapability,
  warnings: ResolvedWarning[],
): Pick<StructuredAsk, "tools" | "toolChoice"> {
  if (req.tools === undefined) {
    return {};
  }
  if (generation.tools === undefined) {
    warnings.push({ code: "sdk_unsupported_tool", message: "The selected model does not support function tools" });
    return {};
  }
  return { tools: req.tools, toolChoice: req.toolChoice };
}

/** The turn's call options: the composed plan's thinking config, samplers and structured carriers, beside the row's
 *  allowlisted extras. A `cachedContent` reference is checked before anything is spelled. */
export function googleOptions(
  req: GoogleChatRequest,
  turn: ComposedTurn<"google-generative-ai">,
  generation: GenerationCapability,
  warnings: ResolvedWarning[],
): Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal"> {
  validateCachedContent(req);
  const { knobs } = turn;
  const { thinkingConfig } = turn.reasoning.spelling;
  if (knobs.verbosity !== undefined) {
    warnings.push({ code: "verbosity_dropped", message: "Google has no verbosity option" });
  }
  if (req.params.advanced?.parallelToolCalls === false) {
    warnings.push({ code: "sdk_unsupported_tool", message: "Google cannot disable parallel function calls" });
  }
  return {
    ...standardSampling(knobs.sampling, knobs.maxOutputTokens),
    ...plannedOptions(turn.structured),
    providerOptions: {
      [GOOGLE_KEY]: {
        ...googleMediaResolution(req),
        ...googleExtras(req.connection, warnings),
        ...(thinkingConfig === undefined ? {} : { thinkingConfig }),
        ...(generation.output.modalities.includes("image") ? { responseModalities: knobs.replyImages ? ["TEXT", "IMAGE"] : ["TEXT"] } : {}),
      },
    },
  };
}
