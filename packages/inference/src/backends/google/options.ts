import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { JSONObject, LanguageModelV4CallOptions } from "@ai-sdk/provider";
import type { GenerationCapability, ImageDetail, ResolvedWarning, Wire } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import { plannedOptions, standardSampling, unsentVerbosity } from "#backends/language-model";
import { effortWordOf } from "#backends/wire";
import type { GoogleChatRequest } from "#contract";
import { historyCarriesImage, ProviderError } from "#contract";
import type { ComposedTurn } from "#src/contract/compose.ts";
import { EFFORT_OFF } from "#src/contract/compose.ts";
import { isJsonObject } from "#src/contract/wire.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { spellSampling } from "#src/plan/sampling.ts";
import { googleExtras } from "./extras.ts";

/** The wire id this backend serves; the chat api it speaks is the same string. */
export const GOOGLE_WIRE = "google-generative-ai" satisfies Wire;

/** The SDK option names this wire reads from the connection's `extras` or back off the options it built. */
export const GOOGLE_OPTION_KEY = {
  cachedContent: "cachedContent",
  imageConfig: "imageConfig",
  serviceTier: "serviceTier",
  thinkingConfig: "thinkingConfig",
} as const satisfies Record<string, keyof GoogleLanguageModelOptions>;

// The members of the SDK's `thinkingConfig` the applied-effort read takes.
const GOOGLE_THINKING_KEY = { budget: "thinkingBudget", level: "thinkingLevel" } as const satisfies Record<
  string,
  keyof NonNullable<GoogleLanguageModelOptions["thinkingConfig"]>
>;

type GoogleModalities = NonNullable<GoogleLanguageModelOptions["responseModalities"]>;
/** The reply modalities a turn asks for: prose only, or prose beside pictures. */
const GOOGLE_TEXT_MODALITIES: Readonly<GoogleModalities> = ["TEXT"];
export const GOOGLE_TEXT_AND_IMAGE_MODALITIES: Readonly<GoogleModalities> = ["TEXT", "IMAGE"];

// A `cachedContent` reference is refused rather than dropped: the cache owns the turn's system instructions and tools,
// so a turn that silently went out without it would run a different prompt than the row states.
function validateCachedContent(req: GoogleChatRequest, extras: JSONObject): void {
  if (req.connection.extras?.[GOOGLE_OPTION_KEY.cachedContent] === undefined) {
    return;
  }
  if (extras[GOOGLE_OPTION_KEY.cachedContent] === undefined) {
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

/** The effort the turn's options carried, read off the `thinkingConfig` the builder produced (never recomputed from the
 *  knobs): a zero budget is off, a level is that word, and anything else ran at the model's own default, unrecorded. */
export function googleAppliedEffort(options: Pick<LanguageModelV4CallOptions, "providerOptions">): IntentEffortLevel | null {
  const thinking = options.providerOptions?.[PROVIDER_OPTIONS_KEY.google]?.[GOOGLE_OPTION_KEY.thinkingConfig];
  if (!isJsonObject(thinking)) {
    return null;
  }
  return thinking[GOOGLE_THINKING_KEY.budget] === 0 ? EFFORT_OFF : effortWordOf(thinking[GOOGLE_THINKING_KEY.level]);
}

// The attachment detail level as Gemini's request-wide `generationConfig.mediaResolution`
// (https://aistudio.google.com/api-reference/generate-content/generate-content, MediaResolution); `auto` leaves the model's default.
const MEDIA_RESOLUTION: Readonly<Record<ImageDetail, GoogleLanguageModelOptions["mediaResolution"] | null>> = {
  auto: null,
  low: "MEDIA_RESOLUTION_LOW",
  high: "MEDIA_RESOLUTION_HIGH",
};

// The detail level rides only on a turn that carries an image; a row's own `mediaResolution` extra outranks it.
function googleMediaResolution(req: GoogleChatRequest): Pick<GoogleLanguageModelOptions, "mediaResolution"> {
  const resolution = req.attachmentQuality === undefined ? null : MEDIA_RESOLUTION[req.attachmentQuality.imageDetail];
  const carriesImage = historyCarriesImage(req.history);
  return resolution === null || !carriesImage ? {} : { mediaResolution: resolution };
}

/** The turn's call options: the composed plan's thinking config, samplers and structured carriers, beside the row's
 *  SDK-modelled extras. A `cachedContent` reference is checked before anything is spelled. */
export function googleOptions(
  req: GoogleChatRequest,
  turn: ComposedTurn<typeof GOOGLE_WIRE>,
  generation: GenerationCapability,
  warnings: ResolvedWarning[],
): Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal"> {
  const extras = googleExtras(req.connection, warnings);
  validateCachedContent(req, extras);
  const { knobs } = turn;
  const { thinkingConfig } = turn.reasoning.spelling;
  warnings.push(...unsentVerbosity(knobs, GOOGLE_WIRE));
  return {
    ...standardSampling(
      spellSampling(turn.sampling, { sampling: knobs.sampling, thinking: turn.reasoning.resolved.enabled }, warnings).options,
      knobs.maxOutputTokens,
    ),
    ...plannedOptions(turn.structured),
    providerOptions: {
      [PROVIDER_OPTIONS_KEY.google]: {
        ...googleMediaResolution(req),
        ...extras,
        ...({
          ...(thinkingConfig === undefined ? {} : ({ [GOOGLE_OPTION_KEY.thinkingConfig]: thinkingConfig } satisfies Partial<GoogleLanguageModelOptions>)),
          ...(generation.output.modalities.includes("image")
            ? ({
                responseModalities: [...(knobs.replyImages ? GOOGLE_TEXT_AND_IMAGE_MODALITIES : GOOGLE_TEXT_MODALITIES)],
              } satisfies Partial<GoogleLanguageModelOptions>)
            : {}),
        } satisfies GoogleLanguageModelOptions),
      },
    },
  };
}
