// Strip mode: these schemas also read plugin guest data, model output and stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { AdmittedFunder, AssetId, CharacterId, ChatId, HostOwnedAssetId, ModelId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { IanaTimeZone } from "@orb/kit/time";
import { z } from "zod";
import type { Principal } from "#identity";
import type { BindingActor, ImageSizeTier } from "#inference";
import type { ProseSlotDef, ProseSlotId, ProseSlotIdUnder } from "#prose-slot";
import type { GenerationUsageDetails } from "../inference/usage.ts";
import { generationUsageDetailsSchema } from "../inference/usage.ts";
import type { ImageDropField, ImageDropValues } from "../inference/warnings.ts";
import { WARNING_CODE } from "../inference/warnings.ts";
import type { PromptTemplateMode } from "./modes.ts";
import { promptTemplateModeSchema } from "./modes.ts";

export type { PromptTemplateMode } from "./modes.ts";
export { PROMPT_TEMPLATE_MODES, promptTemplateModeSchema } from "./modes.ts";

// @orb/contracts/imagery — the image-generation wire vocabulary (D49 item 1). The ONE home for the prompt
// template MODES (the db `imagery_generations` CHECK and the imagery leaf's templates both DERIVE this tuple —
// Spine-TypeScript-and-Patterns §7.5), the size presets, and the chat-facing `generatePicture` request.
//
// `MODE_TRIGGERS` + `generateImageActionArgsSchema` are minted HERE and
// imported DOWN by `@orb/contracts/automation`'s `generate_image` action arm (never re-spelled there —
// Spine-TypeScript-and-Patterns §7.5); a mint and its first consumer land in the same commit.

// ── The prompt-building CATALOG — the SHIPPED-DEFAULT authored content, as-data ──────────────────────
// Homed HERE as the catalog (the ONE imagery-vocabulary home, grown additively) so a per-user
// `UserSettings.prose` slot override composes over it (unset ⇒ byte-identical to the shipped default). The
// consumers read these canonical defaults directly (never re-spelled — the §7.5
// discipline the modes tuple follows). The `{{char}}`/`{{user}}` macros resolve through the ONE
// `@orb/kit/macro` engine at extraction time (a user override rides the same engine).

/** The text-EXTRACTION modes (the quiet-shaper reads recent canon under these). `free` = the user's verbatim
 *  prompt (no template); the multimodal modes caption an avatar instead. */
export const EXTRACTION_MODES = ["character", "face", "scenario", "background"] as const satisfies readonly PromptTemplateMode[];
export type ExtractionMode = (typeof EXTRACTION_MODES)[number];

/** The MULTIMODAL caption modes (the ONE vision op captions the subject's avatar — the image IS the subject,
 *  so these carry no `{{macros}}`). */
export const MULTIMODAL_MODES = ["character_multimodal", "face_multimodal"] as const satisfies readonly PromptTemplateMode[];
export type MultimodalCaptionMode = (typeof MULTIMODAL_MODES)[number];

/** The subject-bearing portrait modes: the reuse gate and the avatar reference apply to these only. Scenario,
 *  background and free are moment art. */
const PORTRAIT_MODES = ["character", "face", ...MULTIMODAL_MODES] as const satisfies readonly PromptTemplateMode[];
export type PortraitMode = (typeof PORTRAIT_MODES)[number];
const PORTRAIT_MODE_SET: ReadonlySet<PromptTemplateMode> = new Set(PORTRAIT_MODES);

export function isPortraitMode(mode: PromptTemplateMode): mode is PortraitMode {
  return PORTRAIT_MODE_SET.has(mode);
}

// The shipped-default extraction instructions. Each instructs the LLM to open with the mode's REQUIRED
// composition prefix (the size defaults assume it; `ensurePrefix` re-asserts it as a drift belt), and opens by
// pausing the roleplay so the ask is never read as story continuation.
const DEFAULT_PROMPT_TEMPLATES: Record<ExtractionMode, string> = {
  character:
    "Pause the roleplay. Describe {{char}}'s complete physical appearance in the current moment " +
    "as a single comma-delimited list of concrete visual keywords for an image-generation model: " +
    "body type, hair, eyes, skin, facial features, clothing and its state, accessories, pose, " +
    "expression. Only visual terms — no names, no story, no prose sentences, no quotation marks. " +
    "Begin your reply with: full body portrait,",
  face:
    "Pause the roleplay. Describe {{char}}'s face in the current moment as a single " +
    "comma-delimited list of concrete visual keywords for an image-generation model: facial " +
    "features, expression, eye color and shape, hair framing the face, skin, any marks or " +
    "accessories on the head. Only visual terms — no names, no prose, no quotation marks. " +
    "Begin your reply with: close up facial portrait,",
  scenario:
    "Pause the roleplay. Summarize the current scene of the story as a single comma-delimited " +
    "list of concrete visual keywords for an image-generation model: the characters present and " +
    "their visible actions, the setting, time of day, mood, lighting, notable objects. Only " +
    "visual terms — no names beyond simple descriptors, no prose, no quotation marks. " +
    "Begin your reply with: scene,",
  background:
    "Pause the roleplay. Describe the current location of the story as a single comma-delimited " +
    "list of concrete visual keywords for an image-generation model: the place, architecture or " +
    "natural features, time of day, weather, lighting, atmosphere. Describe ONLY the environment " +
    "— no people, no characters, no figures. Begin your reply with: background,",
};

// The shipped-default multimodal vision-caption instructions. No macros: the image is the subject.
const DEFAULT_CAPTION_INSTRUCTIONS: Record<MultimodalCaptionMode, string> = {
  character_multimodal:
    "Describe the person in this image as a single comma-delimited list of concrete visual " +
    "keywords for an image-generation model: body type, hair, eyes, skin, clothing, accessories, " +
    "pose. Only visual terms, no prose. Begin with: full body portrait,",
  face_multimodal:
    "Describe the face of the person in this image as a single comma-delimited list of concrete " +
    "visual keywords for an image-generation model: facial features, expression, eyes, hair, " +
    "skin, head accessories. Only visual terms, no prose. Begin with: close up facial portrait,",
};

// ── The prose slot table — the catalog's registry metadata ──────────────────────────────────────────
// The catalog above IS the shipped-default home; these rows give it the registry metadata every
// prose slot carries (version + macro mode + required tokens + editor copy). An override is the slot's row in
// `UserSettings.prose`, edited in the Prose section, and `resolveImageryTemplate`/`resolveImageryCaption` funnel
// through `resolveProse` so precedence and staleness come from ONE place.
//
// `requiredTokens` mirrors `REQUIRED_PREFIXES` (server `imagery/substrate/templates.ts`): a host who drops
// the "Begin your reply with:" prefix from an override is warned, because `ensurePrefix` will re-assert it
// and the resulting prompt will read twice. The prefix belt itself stays code — it is a defense, not a voice.
// The slot SHAPE comes from `#prose-slot`, never `#prose`: `#prose` imports THIS module at runtime to compose
// `PROSE_SLOTS`, so importing it here would close a `no-circular` cycle.

export const IMAGERY_PROSE_SLOTS = {
  "imagery.template.character": {
    home: "user",
    version: 1,
    text: DEFAULT_PROMPT_TEMPLATES.character,
    requiredMacros: ["{{char}}"],
    requiredTokens: ["full body portrait,"],
    title: "Full-body portrait prompt",
    fires: "The quiet shaper, when an image is requested in `character` mode.",
  },
  "imagery.template.face": {
    home: "user",
    version: 1,
    text: DEFAULT_PROMPT_TEMPLATES.face,
    requiredMacros: ["{{char}}"],
    requiredTokens: ["close up facial portrait,"],
    title: "Face portrait prompt",
    fires: "The quiet shaper, when an image is requested in `face` mode.",
  },
  "imagery.template.scenario": {
    home: "user",
    version: 1,
    text: DEFAULT_PROMPT_TEMPLATES.scenario,
    requiredMacros: [],
    requiredTokens: ["scene,"],
    title: "Scene prompt",
    fires: "The quiet shaper, when an image is requested in `scenario` mode.",
  },
  "imagery.template.background": {
    home: "user",
    version: 1,
    text: DEFAULT_PROMPT_TEMPLATES.background,
    requiredMacros: [],
    requiredTokens: ["background,"],
    title: "Background prompt",
    fires: "The quiet shaper, when an image is requested in `background` mode.",
  },
  "imagery.caption.characterMultimodal": {
    home: "user",
    version: 1,
    text: DEFAULT_CAPTION_INSTRUCTIONS.character_multimodal,
    requiredMacros: [],
    requiredTokens: ["full body portrait,"],
    title: "Full-body caption instruction",
    fires: "The vision op, captioning a subject's avatar in `character_multimodal` mode.",
  },
  "imagery.caption.faceMultimodal": {
    home: "user",
    version: 1,
    text: DEFAULT_CAPTION_INSTRUCTIONS.face_multimodal,
    requiredMacros: [],
    requiredTokens: ["close up facial portrait,"],
    title: "Face caption instruction",
    fires: "The vision op, captioning a subject's avatar in `face_multimodal` mode.",
  },
  // The negative-prompt list is the generic defect-suppression core, homed with its template siblings. The
  // user's `negative`
  // request field still APPENDS to whatever this resolves to (never replaces): the two are different things —
  // this is the standing house floor, that is the per-generation addition.
  "imagery.negative.base": {
    home: "user",
    version: 1,
    text:
      "text, letters, captions, subtitles, UI, watermark, logo, signature, speech bubble, " +
      "split screen, panel, collage, grid, duplicated face, extra head, extra person, " +
      "bad anatomy, low quality",
    requiredMacros: [],
    requiredTokens: [],
    title: "Negative-prompt base",
    fires: "Every image generation — the standing defect-suppression list the request's negative opens with.",
  },
  // The `generate_image` chat TOOL's model-facing description (`domain/imagery/tool/index.ts`), the
  // §2.5 tool-description class. Registered ONCE at compose (no user in scope), so — like its `imagery.template.*`
  // siblings have no analogue for — this resolves to its shipped default at module load; a future per-call
  // tool-listing resolution can read this same slot without a second home.
  "imagery.tool.generateImageDescription": {
    home: "user",
    version: 1,
    text:
      "Generate an image in the current chat from a text prompt. Use when the user asks you to draw, paint, " +
      'show, or picture something. `mode:"free"` uses `prompt` verbatim; the portrait/scene modes derive the ' +
      "prompt from the conversation. Posts one message with the image(s) attached.",
    requiredMacros: [],
    requiredTokens: [],
    title: "generate_image tool description",
    fires: "The `generate_image` tool's model-facing description, on every tool-carrying vehicle.",
  },
} as const satisfies Readonly<Record<ProseSlotIdUnder<"imagery">, ProseSlotDef>>;

/** The negative-prompt base slot — the ONE id both the resolver and the editor read. */
export const IMAGERY_NEGATIVE_SLOT_ID: ProseSlotId = "imagery.negative.base";

/** The registry name of the model's image tool: its wire `function.name` and the name a turn attaches it by. */
export const IMAGERY_GENERATE_IMAGE_TOOL_NAME = "generate_image";

/** The image tool's model-facing result: the pictures it made, whether they were reused, and their drop warnings. The
 *  reply attaches the pictures through the turn's own channel, never by reading this result back. */
export interface GenerateImageToolResult {
  readonly assetIds: readonly AssetId[];
  readonly reused: boolean;
  readonly warnings: readonly ImageryWarning[];
}

/** Registration has no user context, so it uses the canonical slot's default (`rpg.reminder.steeringLicense` precedent). */
export const IMAGERY_GENERATE_IMAGE_TOOL_DESCRIPTION = IMAGERY_PROSE_SLOTS["imagery.tool.generateImageDescription"].text;

/** Slot id per extraction mode — the ONE map both the resolver and the editor read (never a re-spelled id). */
export const IMAGERY_TEMPLATE_SLOT_IDS: Record<ExtractionMode, ProseSlotId> = {
  character: "imagery.template.character",
  face: "imagery.template.face",
  scenario: "imagery.template.scenario",
  background: "imagery.template.background",
};

/** Slot id per multimodal caption mode. Computed-key form (the `DEFAULT_MARKER_TEMPLATES` precedent) — the
 *  keys ARE the snake_case `PROMPT_TEMPLATE_MODES` literals, and a rename would fork the wire vocabulary. */
export const IMAGERY_CAPTION_SLOT_IDS: Record<MultimodalCaptionMode, ProseSlotId> = {
  ["character_multimodal"]: "imagery.caption.characterMultimodal",
  ["face_multimodal"]: "imagery.caption.faceMultimodal",
};

/** The semantic size presets. The first three are gpt-image-1's published set (every hosted model snaps
 *  arbitrary dimensions to its own buckets anyway, so optimizing for the strictest wire wins); the `2k` and `4k`
 *  presets are the same three shapes at a larger size tier, offered only to a model whose capability lists that tier
 *  ({@link sizePresetsOffered}). */
export const SIZE_PRESET_NAMES = ["square", "portrait", "landscape", "square2k", "portrait2k", "landscape2k", "square4k", "portrait4k", "landscape4k"] as const;
const sizePresetSchema = z.enum(SIZE_PRESET_NAMES);
export type SizePresetName = z.infer<typeof sizePresetSchema>;

/** The pixel size each preset asks for. A caller that lays a picture out in advance, such as a sprite sheet's grid, reads
 *  the shape it will get from here. */
export const SIZE_PRESET_DIMENSIONS = {
  square: { width: 1024, height: 1024 },
  portrait: { width: 1024, height: 1536 },
  landscape: { width: 1536, height: 1024 },
  square2k: { width: 2048, height: 2048 },
  portrait2k: { width: 2048, height: 3072 },
  landscape2k: { width: 3072, height: 2048 },
  square4k: { width: 4096, height: 4096 },
  portrait4k: { width: 4096, height: 6144 },
  landscape4k: { width: 6144, height: 4096 },
} as const satisfies Record<SizePresetName, { readonly width: number; readonly height: number }>;

/** The `generation.imageSizes` tier a preset needs. A preset absent here is a plain size every image model takes. */
const SIZE_PRESET_TIER: Readonly<Record<SizePresetName, ImageSizeTier | null>> = {
  square2k: "2K",
  portrait2k: "2K",
  landscape2k: "2K",
  square4k: "4K",
  portrait4k: "4K",
  landscape4k: "4K",
  square: null,
  portrait: null,
  landscape: null,
};

/** The tier a preset needs, or `undefined` for a plain preset. */
export function sizePresetTier(preset: SizePresetName): ImageSizeTier | undefined {
  return SIZE_PRESET_TIER[preset] ?? undefined;
}

/** The presets a model offers: the plain ones always, and a larger one only when the model's `imageSizes` lists its tier.
 *  The server refuses a request outside this set and the client shows exactly it. */
export function sizePresetsOffered(imageSizes: readonly ImageSizeTier[] | undefined): readonly SizePresetName[] {
  return SIZE_PRESET_NAMES.filter((preset) => {
    const tier = sizePresetTier(preset);
    return tier === undefined || imageSizes?.includes(tier) === true;
  });
}

// Request numeric bounds (named — `noMagicNumbers`). `n` clamp mirrors the leaf's per-call fan-out cap
// (one provider call fans out `n`, never a per-image loop).
const MAX_PROMPT_CHARS = 2000;
export const MIN_IMAGE_COUNT = 1;
export const MAX_IMAGE_COUNT = 4;
/** How many reference pictures one image edit carries beside its source; the edit wires send no more. */
export const IMAGE_EDIT_REFERENCES_MAX = 4;
// Shorter than the prompt cap: a negative is a keyword list, not a scene description.
export const MAX_NEGATIVE_CHARS = 1000;

// The largest seed every image wire's integer field takes (Gemini's is an int32).
const MAX_IMAGE_SEED = 2_147_483_647;
const IMAGE_ASPECT_RATIO_RE = /^[1-9]\d{0,3}:[1-9]\d{0,3}$/u;
/** A picture's width-to-height ratio, `16:9`. A wire with no ratio channel names it dropped; one that has the channel
 *  refuses a ratio its model does not take. */
const imageAspectRatioSchema = z
  .templateLiteral([z.number(), ":", z.number()])
  .refine((ratio) => IMAGE_ASPECT_RATIO_RE.test(ratio), "Use W:H in whole numbers");
export type ImageAspectRatio = z.infer<typeof imageAspectRatioSchema>;
/** The sampler seed that makes a wire repeat a picture, where its model takes one. */
const imageSeedSchema = z.int().min(0).max(MAX_IMAGE_SEED);

/** The chat-client wire for `chat.generateImage` → `imagery.generatePicture`.
 *  Free mode requires a nonempty prompt. `gallery` is the per-request opt-out of the auto-add: absent or
 *  `true` joins each picture to the room character's gallery, `false` keeps it out. `subjectCharacterId` names
 *  the character the picture is of; a member may name only a character the room seats, and only while the host's
 *  member-pictures switch is on. `useAvatarReference` conditions a portrait mode on that subject's avatar. */
const generatePictureRequestFields = z.strictObject({
  n: z.int().min(MIN_IMAGE_COUNT).max(MAX_IMAGE_COUNT).optional(),
  size: sizePresetSchema.optional(),
  aspectRatio: imageAspectRatioSchema.optional(),
  seed: imageSeedSchema.optional(),
  negative: z.string().max(MAX_NEGATIVE_CHARS).optional(),
  gallery: z.boolean().optional(),
  subjectCharacterId: typeIdSchema(ID_PREFIX.character).optional(),
  useAvatarReference: z.boolean().optional(),
});
const freePromptSchema = z
  .string()
  .max(MAX_PROMPT_CHARS)
  .refine((prompt) => prompt.trim().length > 0, "Free mode requires a prompt");
const templateModeSchema = promptTemplateModeSchema.exclude(["free"]);
export const generatePictureRequestSchema = z.discriminatedUnion("mode", [
  generatePictureRequestFields.extend({ mode: z.literal("free"), prompt: freePromptSchema }),
  generatePictureRequestFields.extend({ mode: templateModeSchema, prompt: z.string().max(MAX_PROMPT_CHARS).optional() }),
]);

// ── The `/imagine` and automation mints ─────────────────────────────────────────────────────────────
// The `/imagine` trigger→mode map + the automation `generate_image` action-arm args. Both are imported down —
// the /imagine client parse + the automation union
// read ONE home, never a re-spelled stand-in (Spine-TypeScript-and-Patterns §7.5).

/** Trigger word → mode, for the `/imagine` surface (client autocomplete AND the automation arm parse read
 *  ONE map — engine-vs-data: helpers are substrate, the DATA is contracts). `you`→character card,
 *  `face`→a portrait, `scene`→the current scenario, `background`→a backdrop. */
export const MODE_TRIGGERS = {
  you: "character",
  face: "face",
  scene: "scenario",
  background: "background",
} as const satisfies Record<string, PromptTemplateMode>;

export const DEFAULT_ACTION_MODE = "scenario" satisfies PromptTemplateMode;
const DEFAULT_IMAGE_COUNT = 1;

export const reusePolicySchema = z.enum(["prefer", "never"]);
const generateImageActionArgsFields = z
  .object({
    negative: z.string().max(MAX_NEGATIVE_CHARS).optional(),
    n: z.int().min(MIN_IMAGE_COUNT).max(MAX_IMAGE_COUNT).default(DEFAULT_IMAGE_COUNT),
    size: sizePresetSchema.optional(),
    subjectCharacterId: typeIdSchema(ID_PREFIX.character).optional(),
    useAvatarReference: z.boolean().default(false),
    reuse: reusePolicySchema.default("prefer"),
    quiet: z.boolean().default(false),
  })
  .strip();
/** The automation `generate_image` action-arm args — lives HERE so the
 *  automation contract IMPORTS it into its action union, never re-spells it (Spine-TypeScript-and-Patterns §7.5). The
 *  args map 1:1 onto `GeneratePictureParams`; `quiet` is interpreted by the CALLER (post vs fire-log
 *  return), not by imagery. */
export const generateImageActionArgsSchema = z.discriminatedUnion("mode", [
  generateImageActionArgsFields.extend({ mode: z.literal("free"), prompt: freePromptSchema }),
  generateImageActionArgsFields.extend({ mode: templateModeSchema.default(DEFAULT_ACTION_MODE), prompt: z.string().max(MAX_PROMPT_CHARS).optional() }),
]);
export type GenerateImageActionArgs = z.infer<typeof generateImageActionArgsSchema>;

/** One stored image of a generated picture; its provenance row is read by asset (`readProvenance`). */
export interface GeneratedPictureImage {
  readonly assetId: AssetId;
}

/** The imagery drop codes that carry no structure beyond their prose, in the runtime's own spelling. */
export const IMAGERY_PLAIN_WARNING_CODES = [WARNING_CODE.imageEditDropped, WARNING_CODE.imageCountDropped, WARNING_CODE.imageSizeDropped] as const;

/** The imagery drop codes surfaced to a caller: `image_edit_dropped` = the whole edit/avatar reference dropped
 *  for a non-edit model; `image_count_dropped` and `image_size_dropped` = the wire could not carry that knob;
 *  `image_feature_dropped` = the wire has no channel for the `field` the caller asked for, whose `value` it asked.
 *  The imagery-owned provider operation projects the runtime warnings onto this image-only shape. */
export type ImageryWarning = { readonly code: (typeof IMAGERY_PLAIN_WARNING_CODES)[number]; readonly detail: string } | ImageFeatureDropped;

/** One dropped field and the value asked for it, so a notice can name both. Total over {@link ImageDropField}, so a field
 *  added to the drop tuple fails `tsc` until it has a value type. */
export type ImageFeatureDropped = {
  readonly [Field in ImageDropField]: {
    readonly code: typeof WARNING_CODE.imageFeatureDropped;
    readonly detail: string;
    readonly field: Field;
    readonly value: ImageDropValues[Field];
  };
}[ImageDropField];

/** Which lane produced a generated picture's prompt: the text extraction, an avatar caption, or the user's own words. */
const PROMPT_SOURCES = ["extracted", "captioned", "user"] as const;
export type PromptSource = (typeof PROMPT_SOURCES)[number];

/** What a generation hands its caller: the stored images, whether a prior generation was reused, and the
 *  drop warnings. The prompt, model and cost live on each image's provenance row. */
export interface GeneratedPicture {
  readonly images: readonly GeneratedPictureImage[];
  readonly reused: boolean;
  readonly warnings: readonly ImageryWarning[];
}

/** The durable provenance of one generated image (`readProvenance`) — the gallery's
 *  prompt/model/cost detail + the regenerate affordance's source prompt. Ownership is proven by the join
 *  through `assets.ownerId` (the row carries no ownerId; D20). */
export interface GenerationProvenance {
  readonly mode: PromptTemplateMode;
  readonly prompt: string;
  readonly negativePrompt: string | null;
  readonly model: ModelId;
  readonly costUsd: number | null;
  readonly usage: GenerationUsageDetails;
  readonly subjectCharacterId: CharacterId | null;
  readonly edited: boolean;
  readonly createdAt: number;
}

const EXTRACTED_PROMPT_SOURCES = ["extracted", "captioned"] as const;
/** Which lane produced a picture prompt: the side model extracted it from the reply, or it captioned the avatar. */
export type ExtractedPromptSource = (typeof EXTRACTED_PROMPT_SOURCES)[number];

/** `extractPrompt`'s result — the post-processReply keyword prompt + its source + the side-LLM spend. The
 *  caller reviews it, then calls `generatePicture` with it as `prompt` (which bypasses re-extraction). */
export interface ExtractedPrompt {
  readonly prompt: string;
  readonly source: ExtractedPromptSource;
  readonly costUsd: number | null;
}

const generatedPictureImageSchema = z.strictObject({
  assetId: typeIdSchema(ID_PREFIX.asset),
}) satisfies z.ZodType<GeneratedPictureImage>;

const imageFeatureDroppedBase = { code: z.literal(WARNING_CODE.imageFeatureDropped), detail: z.string() };

const imageryWarningSchema = z.union([
  z.strictObject({ code: z.enum(IMAGERY_PLAIN_WARNING_CODES), detail: z.string() }),
  z.discriminatedUnion("field", [
    z.strictObject({ ...imageFeatureDroppedBase, field: z.literal("aspectRatio"), value: imageAspectRatioSchema }),
    z.strictObject({ ...imageFeatureDroppedBase, field: z.literal("seed"), value: imageSeedSchema }),
  ]),
]) satisfies z.ZodType<ImageryWarning>;

export const generatedPictureSchema = z.strictObject({
  images: z.array(generatedPictureImageSchema).readonly(),
  reused: z.boolean(),
  warnings: z.array(imageryWarningSchema).readonly(),
}) satisfies z.ZodType<GeneratedPicture>;

export const generationProvenanceSchema = z.strictObject({
  mode: promptTemplateModeSchema,
  prompt: z.string(),
  negativePrompt: z.string().nullable(),
  model: brandedId("ModelId"),
  costUsd: z.number().nullable(),
  usage: generationUsageDetailsSchema,
  subjectCharacterId: typeIdSchema(ID_PREFIX.character).nullable(),
  edited: z.boolean(),
  createdAt: z.number(),
}) satisfies z.ZodType<GenerationProvenance>;

export const extractedPromptSchema = z.strictObject({
  prompt: z.string(),
  source: z.literal(["extracted", "captioned"]),
  costUsd: z.number().nullable(),
}) satisfies z.ZodType<ExtractedPrompt>;

export * from "./portable.ts";

// Owner-authorized generation requests shared by chat, automation and plugin adapters.

// Auto-curation of a generation: the character whose gallery each returned picture joins. The picture's
// owner is the run-as principal, so the item lands in that principal's gallery only, and only when it owns
// this character; a character someone else owns gets no gallery row.
interface GalleryCuration {
  readonly subjectCharacterId: CharacterId;
}
// The reuse-gate policy: `"prefer"` (default) short-circuits to a matching prior portrait;
//  `"never"` is the regenerate affordance (always a fresh generation).
type ReusePolicy = z.infer<typeof reusePolicySchema>;
/** `generatePicture` — the orchestrator's params. `caller` is the requesting human and the extraction viewer. The
 *  run-as principal funds, styles and owns the picture, and reads the subject's card and avatar.
 *  `prompt` present OR `mode:"free"` skips extraction (used verbatim); `subjectCharacterId` focuses the char
 *  macro / picks the avatar for character/face + multimodal modes. */
interface GeneratePictureFields {
  readonly caller: Principal;
  /** The binding actor whose own generateImage binding is folded before the caller's (an automation rule's). */
  readonly actor?: BindingActor | undefined;
  readonly n?: number | undefined;
  readonly subjectCharacterId?: CharacterId | undefined;
  /** Appended to `DEFAULT_NEGATIVE`, never replaces it. */
  readonly negative?: string | undefined;
  /** Overrides `defaultSizeFor(mode)`. */
  readonly size?: SizePresetName | undefined;
  /** The picture's ratio where the wire has a channel for it; a wire without one names it dropped. */
  readonly aspectRatio?: ImageAspectRatio | undefined;
  /** The sampler seed where the wire has a channel for it; a wire without one names it dropped. */
  readonly seed?: number | undefined;
  /** The reuse gate; default `"prefer"`. Portrait modes only; `"never"` = regenerate. */
  readonly reuse?: ReusePolicy | undefined;
  /** The avatar-reference conditioning; default false. Portrait modes only: conditions the
   *  generation on the subject's avatar for identity consistency. Drops-with-warning (never throws) when the
   *  resolved model lacks `image.edit` — the asymmetric posture vs `editImage`. */
  readonly useAvatarReference?: boolean | undefined;

  /** Join every returned picture to the run-as principal's gallery under this character. Absent = no auto-add. Kept
   *  apart from `subjectCharacterId`, which also drives the portrait reuse gate and the extraction subject. */
  readonly gallery?: GalleryCuration | undefined;
  /** The initiating viewer's zone for an extraction template's time macros. Absent ⇒ UTC: automation, a
   *  plugin and a model tool call have no viewer. */
  readonly timeZone?: IanaTimeZone | undefined;
  /** The cascade depth of the caller's write, carried on the `asset.created` of every new picture: 0 for a human
   *  write, the child depth for an automation arm or a model turn. Required so a caller that forgets it fails `tsc`. */
  readonly automationDepth: number;
}
export type GeneratePicturePrompt =
  | { readonly mode: "free"; readonly prompt: string }
  | { readonly mode: Exclude<PromptTemplateMode, "free">; readonly prompt?: string | undefined };
/** Whose authority a picture spends. `room: true` is a person's picture in a room (chat's picture op, and the model's
 *  image tool on behalf of the human who started the turn): imagery takes its run-as principal from chat's
 *  `resolveRoomRunAs`, which answers the host for a member only after the seat and member-pictures checks (D298).
 *  Without it the caller funds, styles and owns its own picture: the automation and plugin lanes (D204), and a person's
 *  own picture. That arm names its `funder`, the caller's account as its lane proved it enabled: the request's own, an
 *  automation author's standing read or a plugin installer's fresh read. `chatId` is provenance and the extraction
 *  shaper's history scope, REQUIRED unless `mode:"free"` with a `prompt`. */
type GeneratePictureScope =
  | { readonly room: true; readonly chatId: ChatId }
  | { readonly room?: undefined; readonly chatId?: ChatId | undefined; readonly funder: AdmittedFunder };
export type GeneratePictureParams = GeneratePictureFields & GeneratePicturePrompt & GeneratePictureScope;
/** A room picture's params: the `room: true` arm of {@link GeneratePictureParams}. */
export type RoomPictureParams = GeneratePictureFields & GeneratePicturePrompt & Extract<GeneratePictureScope, { readonly room: true }>;
/** What a room picture hands its caller: a {@link GeneratedPicture} whose images carry {@link HostOwnedAssetId}, owned by
 *  the room host the picture ran as. */
export interface RoomPicture extends GeneratedPicture {
  readonly images: readonly { readonly assetId: HostOwnedAssetId }[];
}
/** `Signal` cancels the prompt extraction and the provider call; a type parameter because this package cannot name
 *  `AbortSignal`. A room call answers a {@link RoomPicture}; every other call a plain {@link GeneratedPicture}. */
export interface GeneratePicture<Signal> {
  (params: RoomPictureParams & { readonly signal: Signal }): Promise<RoomPicture>;
  (params: GeneratePictureParams & { readonly signal: Signal }): Promise<GeneratedPicture>;
}

/** Why an imagery call was refused before it ran: no connection is set, or the model cannot edit or cannot draw at the size. */
export const IMAGERY_REFUSAL_CODE = {
  editUnsupported: "imagery_edit_unsupported",
  notConfigured: "imagery_not_configured",
  sizeUnsupported: "imagery_size_unsupported",
} as const;
