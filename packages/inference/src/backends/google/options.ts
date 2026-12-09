import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { JSONObject, LanguageModelV4CallOptions } from "@ai-sdk/provider";
import type { GenerationCapability, ImageDetail, ResolvedWarning, Wire } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { plannedOptions, standardSampling } from "#backends/language-model";
import type { GoogleChatRequest, Resolved } from "#contract";
import { historyCarriesImage, ProviderError } from "#contract";
import type { ComposedTurn } from "#src/contract/compose.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { spellSampling } from "#src/plan/sampling.ts";

/** The wire id this backend serves; the chat api it speaks is the same string. */
export const GOOGLE_WIRE = "google-generative-ai" satisfies Wire;

/** The SDK option names this wire reads from the connection's `extras` or back off the options it built. */
export const GOOGLE_OPTION_KEY = {
  cachedContent: "cachedContent",
  imageConfig: "imageConfig",
  serviceTier: "serviceTier",
  thinkingConfig: "thinkingConfig",
} as const satisfies Record<string, keyof GoogleLanguageModelOptions>;

/** The members of the SDK's `thinkingConfig` the applied-effort read takes. */
export const GOOGLE_THINKING_KEY = { budget: "thinkingBudget", level: "thinkingLevel" } as const satisfies Record<
  string,
  keyof NonNullable<GoogleLanguageModelOptions["thinkingConfig"]>
>;

type GoogleModalities = NonNullable<GoogleLanguageModelOptions["responseModalities"]>;
/** The reply modalities a turn asks for: prose only, or prose beside pictures. */
export const GOOGLE_TEXT_MODALITIES: Readonly<GoogleModalities> = ["TEXT"];
export const GOOGLE_TEXT_AND_IMAGE_MODALITIES: Readonly<GoogleModalities> = ["TEXT", "IMAGE"];

/** The `extras` keys the SDK models under its own option names, placed through `providerOptions.google`; every other
 *  key is the user's own body and rides verbatim (`packages/inference/src/backends/wire/user-body.ts`). */
export const GOOGLE_PLACED_EXTRAS: readonly string[] = [
  GOOGLE_OPTION_KEY.cachedContent,
  "safetySettings",
  "threshold",
  "audioTimestamp",
  "mediaResolution",
  GOOGLE_OPTION_KEY.imageConfig,
] satisfies readonly (keyof GoogleLanguageModelOptions)[];
const CACHED_CONTENT_REFERENCE = /^cachedContents\/[^/\s]+$/u;

function validateCachedContent(req: GoogleChatRequest): void {
  const reference = req.connection.extras?.[GOOGLE_OPTION_KEY.cachedContent];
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

/** The connection's SDK-modelled `extras` keys as the `providerOptions.google` slice. */
export function googleExtras(connection: Resolved): JSONObject {
  return Object.fromEntries(Object.entries(connection.extras ?? {}).filter(([key]) => GOOGLE_PLACED_EXTRAS.includes(key)));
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
 *  allowlisted extras. A `cachedContent` reference is checked before anything is spelled. */
export function googleOptions(
  req: GoogleChatRequest,
  turn: ComposedTurn<typeof GOOGLE_WIRE>,
  generation: GenerationCapability,
  warnings: ResolvedWarning[],
): Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal"> {
  validateCachedContent(req);
  const { knobs } = turn;
  const { thinkingConfig } = turn.reasoning.spelling;
  if (knobs.verbosity !== undefined) {
    warnings.push({ code: WARNING_CODE.verbosityDropped, message: "Google has no verbosity option" });
  }
  return {
    ...standardSampling(
      spellSampling(turn.sampling, { sampling: knobs.sampling, thinking: turn.reasoning.resolved.enabled }, warnings).options,
      knobs.maxOutputTokens,
    ),
    ...plannedOptions(turn.structured),
    providerOptions: {
      [PROVIDER_OPTIONS_KEY.google]: {
        ...googleMediaResolution(req),
        ...googleExtras(req.connection),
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
