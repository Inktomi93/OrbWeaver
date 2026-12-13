// The Gemini `extras` keys the SDK models under its own option names (`providerOptions.google`), read into the SDK's typed
// spelling. Every other `extras` key is the user's own body (D311) and rides verbatim through the wire's body hook
// (`packages/inference/src/backends/wire/user-body.ts`). A modelled key whose value does not parse drops with
// `custom_parameters_ignored`, as on the Messages wire, rather than failing the turn in the SDK's own option parser.

import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { JSONObject } from "@ai-sdk/provider";
import { everyMember } from "@orb/kit/guards";
import { z } from "zod";
import { customParameterIgnored } from "#backends/wire";
import type { Resolved, ScrubbedWarning } from "#contract";

type Option<K extends keyof GoogleLanguageModelOptions> = NonNullable<GoogleLanguageModelOptions[K]>;
type SafetySetting = Option<"safetySettings">[number];
type ImageConfig = Option<"imageConfig">;

// Each vocabulary the SDK's option parser takes, every member of the SDK's own union once, so an SDK upgrade that adds
// or drops a word fails `tsc` here.
const HARM_CATEGORIES = everyMember<SafetySetting["category"]>()([
  "HARM_CATEGORY_UNSPECIFIED",
  "HARM_CATEGORY_HATE_SPEECH",
  "HARM_CATEGORY_DANGEROUS_CONTENT",
  "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_CIVIC_INTEGRITY",
  "HARM_CATEGORY_IMAGE_HATE",
  "HARM_CATEGORY_IMAGE_DANGEROUS_CONTENT",
  "HARM_CATEGORY_IMAGE_HARASSMENT",
  "HARM_CATEGORY_IMAGE_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_JAILBREAK",
]);
const BLOCK_THRESHOLDS = everyMember<Option<"threshold">>()([
  "HARM_BLOCK_THRESHOLD_UNSPECIFIED",
  "BLOCK_LOW_AND_ABOVE",
  "BLOCK_MEDIUM_AND_ABOVE",
  "BLOCK_ONLY_HIGH",
  "BLOCK_NONE",
  "OFF",
]);
const MEDIA_RESOLUTIONS = everyMember<Option<"mediaResolution">>()([
  "MEDIA_RESOLUTION_UNSPECIFIED",
  "MEDIA_RESOLUTION_LOW",
  "MEDIA_RESOLUTION_MEDIUM",
  "MEDIA_RESOLUTION_HIGH",
]);
const ASPECT_RATIOS = everyMember<NonNullable<ImageConfig["aspectRatio"]>>()([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
  "1:8",
  "8:1",
  "1:4",
  "4:1",
]);
const IMAGE_SIZES = everyMember<NonNullable<ImageConfig["imageSize"]>>()(["1K", "2K", "4K", "8K", "512"]);
const IMAGE_BACKGROUNDS = everyMember<NonNullable<ImageConfig["background"]>>()(["AUTO", "TRANSPARENT", "OPAQUE"]);
const IMAGE_TASKS = everyMember<NonNullable<ImageConfig["task"]>>()(["UPSCALE", "SVG_LAYERING"]);
const PERSON_GENERATION = everyMember<NonNullable<ImageConfig["personGeneration"]>>()([
  "PERSON_GENERATION_UNSPECIFIED",
  "ALLOW_ALL",
  "ALLOW_ADULT",
  "ALLOW_NONE",
]);
const PROMINENT_PEOPLE = everyMember<NonNullable<ImageConfig["prominentPeople"]>>()([
  "PROMINENT_PEOPLE_UNSPECIFIED",
  "ALLOW_PROMINENT_PEOPLE",
  "BLOCK_PROMINENT_PEOPLE",
]);
type ImageOutputOptions = NonNullable<ImageConfig["imageOutputOptions"]>;
const IMAGE_OUTPUT_TYPES = everyMember<NonNullable<ImageOutputOptions["mimeType"]>>()(["image/jpeg", "image/png"]);

// A `cachedContent` value names one existing `cachedContents` resource.
const CACHED_CONTENT_REFERENCE = /^cachedContents\/[^/\s]+$/u;

// The keys a connection's `extras` may carry on this wire through the SDK. Each schema's output is bound to the SDK's own
// option type, so a key the SDK renames or a value it narrows fails `tsc`.
const GOOGLE_EXTRAS_SCHEMAS = {
  cachedContent: z.string().regex(CACHED_CONTENT_REFERENCE),
  safetySettings: z.array(z.object({ category: z.enum(HARM_CATEGORIES), threshold: z.enum(BLOCK_THRESHOLDS) }).strip()),
  threshold: z.enum(BLOCK_THRESHOLDS),
  audioTimestamp: z.boolean(),
  mediaResolution: z.enum(MEDIA_RESOLUTIONS),
  imageConfig: z
    .object({
      aspectRatio: z.enum(ASPECT_RATIOS).optional(),
      imageSize: z.enum(IMAGE_SIZES).optional(),
      background: z.enum(IMAGE_BACKGROUNDS).optional(),
      task: z.enum(IMAGE_TASKS).optional(),
      personGeneration: z.enum(PERSON_GENERATION).optional(),
      prominentPeople: z.enum(PROMINENT_PEOPLE).optional(),
      imageOutputOptions: z
        .object({ mimeType: z.enum(IMAGE_OUTPUT_TYPES).optional(), compressionQuality: z.number().optional() } satisfies Record<
          keyof ImageOutputOptions,
          z.ZodType
        >)
        .strip()
        .optional(),
    } satisfies Record<keyof ImageConfig, z.ZodType>)
    .strip(),
} as const satisfies { readonly [K in keyof GoogleLanguageModelOptions]?: z.ZodType<Option<K>> };

function isExtrasKey(key: string): key is keyof typeof GOOGLE_EXTRAS_SCHEMAS {
  return Object.hasOwn(GOOGLE_EXTRAS_SCHEMAS, key);
}

/** The `extras` keys {@link googleExtras} places through the SDK, which the body hook therefore does not merge. */
export const GOOGLE_PLACED_EXTRAS: readonly string[] = Object.keys(GOOGLE_EXTRAS_SCHEMAS);

/** The connection's SDK-modelled `extras` keys as the `providerOptions.google` slice. A modelled key whose value does not
 *  parse drops with `custom_parameters_ignored`; every other key rides the body. */
export function googleExtras(connection: Pick<Resolved, "extras">, warnings: ScrubbedWarning[]): JSONObject {
  const out: JSONObject = {};
  for (const [key, value] of Object.entries(connection.extras ?? {})) {
    if (!isExtrasKey(key)) {
      continue;
    }
    const parsed = GOOGLE_EXTRAS_SCHEMAS[key].safeParse(value);
    if (parsed.success) {
      out[key] = parsed.data;
    } else {
      warnings.push(customParameterIgnored(key, `the value is not a valid ${key}`));
    }
  }
  return out;
}
