// The GENERATION capability — what a chat/summarize/structured/generateImage model honours, keyed by
// (model × wire-shape), produced once by the package's synthesis and read by the funnel, the assembly and
// the client's capability panel. Modalities are `Modality[]`; every knob a model does not list is simply
// ABSENT (no silent no-ops). The axis tuples below are THE HOME for every consumer.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { z } from "zod";
import { chatApiSchema } from "../apis.ts";
import type { Modality } from "../modalities.ts";
import { modalitySchema } from "../modalities.ts";
import { PROMPT_CACHE_FORMATS, PROMPT_CACHE_RETENTIONS, PROMPT_CACHE_TTLS } from "../prompt-cache.ts";
import { STRUCTURED_SHAPES } from "../structured-shape.ts";
import { WIRE_SCHEMA_MODES } from "../wire-subset.ts";
import { SESSION_CHAT_APIS } from "../wires.ts";

/** How a model reasons — distinct from on/off (`reasoning.enabled`); `EFFORT_LEVELS` has no `'none'`. */
export const REASONING_MODES = ["none", "effort", "budget", "adaptive"] as const;
export type ReasoningMode = (typeof REASONING_MODES)[number];
const reasoningModeSchema = z.enum(REASONING_MODES) satisfies z.ZodType<ReasoningMode>;

/** The model's real effort levels, deliberately EXCLUDING `'none'` — the on/off decision is
 *  `reasoning.enabled`. `contracts/preset.EFFORT_LEVELS` derives from this set, never redeclares it. */
export const EFFORT_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];
export const effortLevelSchema = z.enum(EFFORT_LEVELS) satisfies z.ZodType<EffortLevel>;

/** The output size tiers an image model can be asked for, smallest first. `IMAGE_SIZE_TIER_EDGE` is each tier's nominal square side. */
const IMAGE_SIZE_TIERS = ["512", "1K", "2K", "4K"] as const;
export type ImageSizeTier = (typeof IMAGE_SIZE_TIERS)[number];
export const IMAGE_SIZE_TIER_EDGE = { "512": 512, "1K": 1024, "2K": 2048, "4K": 4096 } as const satisfies Record<ImageSizeTier, number>;
const imageSizeTierSchema = z.enum(IMAGE_SIZE_TIERS) satisfies z.ZodType<ImageSizeTier>;
const IMAGE_ASPECT_RATIO_PATTERN = /^[1-9]\d*:[1-9]\d*$/u;

/** The verbosity axis (OpenAI) — a real, model-gated control, present only when the model honors it. */
export const VERBOSITY_LEVELS = ["low", "medium", "high"] as const;
export type Verbosity = (typeof VERBOSITY_LEVELS)[number];
const verbositySchema = z.enum(VERBOSITY_LEVELS) satisfies z.ZodType<Verbosity>;

// What the model accepts back when a prior reply's thinking rides the next request. A capability, not an
//  `EndpointFeatures` quirk, because the fact must hold for `anthropic-messages` and `agent-sdk` too.
//
//  • `signed` — the wire round-trips an opaque signature / encrypted block (Anthropic thinking blocks,
//    OpenRouter `reasoning_details`, Gemini thought signatures). The replay is VERIFIED thinking.
//  • `text`   — only prose can ride back, with no provenance.
//  • `none`   — do not send prior thinking at all.
//
//  Absent ⇒ `REASONING_REPLAY_FLOOR` (`none`), the fail-closed rung (D68/D69): a wire nobody measured
//  never gets a signed block it may reject. Read through `reasoningReplayOf`, never re-spelled.
const REASONING_REPLAY_MODES = ["signed", "text", "none"] as const;
export type ReasoningReplayMode = (typeof REASONING_REPLAY_MODES)[number];
const reasoningReplayModeSchema = z.enum(REASONING_REPLAY_MODES) satisfies z.ZodType<ReasoningReplayMode>;

// How a model turns reasoning OFF. `disabled` runs no thinking at all. `between-tools` is the off of a model that
//  refuses `disabled` (Claude Sonnet 5.5): no thinking before the reply, only short progress notes between tool
//  calls, legal at effort `high` or below and with no other thinking field beside it. Read through
//  `reasoningOffModeOf`, never re-spelled.
const REASONING_OFF_MODES = ["disabled", "between-tools"] as const;
export type ReasoningOffMode = (typeof REASONING_OFF_MODES)[number];
const reasoningOffModeSchema = z.enum(REASONING_OFF_MODES) satisfies z.ZodType<ReasoningOffMode>;
/** The off spelling of a model that states none: `disabled`, which every model takes unless its row says otherwise. */
export const REASONING_OFF_DEFAULT = "disabled" as const satisfies ReasoningOffMode;

// How a reasoning model executes a turn: OpenAI's `reasoning.mode` on the Responses API, where `pro` spends more model
// work before the answer. Independent of the effort level (`docs/law/openai-api-surface.md`), so it is its own axis.
export const REASONING_EXECUTION_MODES = ["standard", "pro"] as const;
export type ReasoningExecutionMode = (typeof REASONING_EXECUTION_MODES)[number];
const reasoningExecutionModeSchema = z.enum(REASONING_EXECUTION_MODES) satisfies z.ZodType<ReasoningExecutionMode>;

// The Anthropic-only reasoning-display knob.
export const REASONING_DISPLAY_MODES = ["summarized", "omitted", "updates"] as const;
export type ReasoningDisplayMode = (typeof REASONING_DISPLAY_MODES)[number];
const reasoningDisplayModeSchema = z.enum(REASONING_DISPLAY_MODES) satisfies z.ZodType<ReasoningDisplayMode>;

/** The display modes the Claude runtime and the Messages thinking block take: every mode but the `updates` stream spelling. */
export type ClaudeDisplayMode = Exclude<ReasoningDisplayMode, "updates">;
export const CLAUDE_DISPLAY_MODES: readonly ClaudeDisplayMode[] = REASONING_DISPLAY_MODES.filter((mode): mode is ClaudeDisplayMode => mode !== "updates");

/** The message-handling ladder, least to most strict; the tuple order IS the strictness order. Each level adds
 *  to the one before it:
 *
 *  • `none`        — pass rows through; a system row stays a system row wherever the model takes one.
 *  • `merge`       — join adjacent same-role rows with a blank line. Where the turn caches by explicit block
 *                    markers the run stays one turn, but each stored row stays its own block, so a cached block
 *                    never grows.
 *  • `slotted`     — merge, and keep a system run only in its legal slot: the row before it is a user or tool
 *                    row, and the run ends the array or precedes an assistant row. Every other run folds.
 *  • `semi-strict` — merge, and fold every system row into user text.
 *  • `strict`      — semi-strict. The history also opens on a user row, which the new-chat marker delivers.
 *
 *  A fold delivers the row as user text in its neutral frame. The model states its floor
 *  (`turns.roleHandlingFloor`); the preset knob can only raise it (`clampRoleHandling`). */
export const ROLE_HANDLING = ["none", "merge", "slotted", "semi-strict", "strict"] as const;

export type RoleHandling = (typeof ROLE_HANDLING)[number];
const roleHandlingSchema = z.enum(ROLE_HANDLING) satisfies z.ZodType<RoleHandling>;

/** The levels only a model states: `slotted` is a measured fact about where a system row is legal, never a
 *  preference a preset can hold for every model. */
const MODEL_ONLY_ROLE_HANDLING = ["slotted"] as const satisfies readonly RoleHandling[];
/** The preset knob's vocabulary: {@link ROLE_HANDLING} without {@link MODEL_ONLY_ROLE_HANDLING}, in ladder order. */
export const userRoleHandlingSchema = roleHandlingSchema.exclude(MODEL_ONLY_ROLE_HANDLING);
export type UserRoleHandling = z.infer<typeof userRoleHandlingSchema>;
export const USER_ROLE_HANDLING: readonly UserRoleHandling[] = userRoleHandlingSchema.options;

// Where a level lets a delivered `system` row sit: wherever the model takes one, only in its legal slot, or
//  nowhere (every system row folds).
const SYSTEM_ROW_PLACEMENTS = ["anywhere", "slot", "fold"] as const;
export type SystemRowPlacement = (typeof SYSTEM_ROW_PLACEMENTS)[number];

export const SYSTEM_ROW_PLACEMENT: Readonly<Record<RoleHandling, SystemRowPlacement>> = {
  none: "anywhere",
  merge: "anywhere",
  slotted: "slot",
  "semi-strict": "fold",
  strict: "fold",
};

// An inclusive numeric range — the ONE place a knob's bounds live; the client reads them for slider
//  min/max and never re-hardcodes them.
export const rangeSchema = z.object({ min: z.number(), max: z.number() }).strip();
export type Range = z.infer<typeof rangeSchema>;

/** THE HOME of the NUMERIC sampling knobs: each is a preset field (`UserIntent`), a capability `Range`, a
 *  resolved value and a drop-warning knob name under the same key. The hosted-API set leads; the rest are the
 *  local-server samplers (llama.cpp, KoboldCpp) a model reaches only through a row that states them. A new member fails `tsc` at the capability shape below, the funnel, the editor catalog and the
 *  wire spelling table until each names it; the wire's body list ({@link BODY_SAMPLER_KNOBS}) derives from it. */
export const SAMPLING_RANGE_KNOBS = [
  "temperature",
  "topP",
  "topK",
  "frequencyPenalty",
  "presencePenalty",
  "repetitionPenalty",
  "minP",
  "topA",
  "repetitionPenaltyRange",
  "typicalP",
  "topNSigma",
  "xtcProbability",
  "xtcThreshold",
  "dryMultiplier",
  "dryBase",
  "dryAllowedLength",
  "dryPenaltyLastN",
  "mirostatMode",
  "mirostatTau",
  "mirostatEta",
  "dynatempRange",
  "dynatempExponent",
  "smoothingFactor",
  "smoothingCurve",
  "adaptiveTarget",
  "adaptiveDecay",
  "minKeep",
] as const;
export type SamplingRangeKnob = (typeof SAMPLING_RANGE_KNOBS)[number];

const samplingRangeShape = {
  temperature: rangeSchema.optional(),
  topP: rangeSchema.optional(),
  topK: rangeSchema.optional(),
  frequencyPenalty: rangeSchema.optional(),
  presencePenalty: rangeSchema.optional(),
  repetitionPenalty: rangeSchema.optional(),
  minP: rangeSchema.optional(),
  topA: rangeSchema.optional(),
  repetitionPenaltyRange: rangeSchema.optional(),
  typicalP: rangeSchema.optional(),
  topNSigma: rangeSchema.optional(),
  xtcProbability: rangeSchema.optional(),
  xtcThreshold: rangeSchema.optional(),
  dryMultiplier: rangeSchema.optional(),
  dryBase: rangeSchema.optional(),
  dryAllowedLength: rangeSchema.optional(),
  dryPenaltyLastN: rangeSchema.optional(),
  mirostatMode: rangeSchema.optional(),
  mirostatTau: rangeSchema.optional(),
  mirostatEta: rangeSchema.optional(),
  dynatempRange: rangeSchema.optional(),
  dynatempExponent: rangeSchema.optional(),
  smoothingFactor: rangeSchema.optional(),
  smoothingCurve: rangeSchema.optional(),
  adaptiveTarget: rangeSchema.optional(),
  adaptiveDecay: rangeSchema.optional(),
  minKeep: rangeSchema.optional(),
} satisfies Record<SamplingRangeKnob, z.ZodOptional<typeof rangeSchema>>;

/** The sampling knobs a capability states with a boolean, because the value is not a number to clamp. Each member has
 *  its reason, and none of them is a range:
 *
 *  - `seed` — an integer discriminator: every value is legal, so there are no bounds to clamp and none to exceed.
 *  - `logitBias` — a token-to-bias map, carried as two parallel lists; a bounds pair cannot describe a map.
 *  - `stop` — an ordered list of strings bounded by COUNT: the ceiling is `generation.maxStopSequences`, not a range.
 *  - `drySequenceBreakers` — a list the DRY sampler breaks on; no numeric bound applies to a member.
 *  - `bannedStrings` — an ordered list of phrases, where the wire's tokenizer decides which survive, not a range.
 *  - `banEos` — a switch (keep the model from ending its reply), so true or false rather than a clamped value.
 *
 *  What CARRIES each flag is not restated here: {@link DEFAULT_SAMPLER_KEYS} is the one wire-spelling table and
 *  {@link SAMPLER_ENVELOPE_SPELLINGS} the one envelope list, both in `features.ts`. */
const SAMPLING_FLAG_KNOBS = ["seed", "logitBias", "stop", "drySequenceBreakers", "bannedStrings", "banEos"] as const;

/** Every sampler a request can carry as one keyed value; each has one wire spelling per server. */
export const SAMPLER_KNOBS = [...SAMPLING_RANGE_KNOBS, ...SAMPLING_FLAG_KNOBS] as const;
export type SamplerKnob = (typeof SAMPLER_KNOBS)[number];

// The sampler stages a server can run in a chosen order (llama.cpp `samplers`, KoboldCpp `sampler_order`).
//  `penalties` is the repetition stage (repetition, presence and frequency together on llama.cpp).
const SAMPLER_STAGES = ["penalties", "dry", "topNSigma", "topK", "topA", "typicalP", "topP", "minP", "xtc", "temperature", "adaptiveP"] as const;
export type SamplerStage = (typeof SAMPLER_STAGES)[number];

/** A knob that acts only where its stage runs in the chain (llama.cpp applies adaptive-P only when `adaptive_p` is
 *  in `samplers`). Where the server orders that stage, a set knob makes the order ride even when the preset stores
 *  none, so the server's default chain with the stage is sent. */
export const SAMPLER_KNOB_STAGES = {
  temperature: null,
  topP: null,
  topK: null,
  frequencyPenalty: null,
  presencePenalty: null,
  repetitionPenalty: null,
  minP: null,
  topA: null,
  repetitionPenaltyRange: null,
  typicalP: null,
  topNSigma: null,
  xtcProbability: null,
  xtcThreshold: null,
  dryMultiplier: null,
  dryBase: null,
  dryAllowedLength: null,
  dryPenaltyLastN: null,
  mirostatMode: null,
  mirostatTau: null,
  mirostatEta: null,
  dynatempRange: null,
  dynatempExponent: null,
  smoothingFactor: null,
  smoothingCurve: null,
  adaptiveTarget: "adaptiveP",
  adaptiveDecay: null,
  minKeep: null,
} as const satisfies Readonly<Record<SamplingRangeKnob, SamplerStage | null>>;
/** A stage that picks the token rather than narrowing the candidates, as a server's final draw does: the server
 *  runs it after every other stage, wherever an order lists it (llama.cpp common/sampling.cpp appends adaptive-P). */
export const TERMINAL_SAMPLER_STAGES: readonly SamplerStage[] = ["adaptiveP"];
const samplerStageSchema = z.enum(SAMPLER_STAGES) satisfies z.ZodType<SamplerStage>;
/** A stage order, each stage at most once: a repeat would put one token on the wire twice. The shape a
 *  capability states and a preset stores. */
export const samplerOrderSchema = z
  .array(samplerStageSchema)
  .min(1)
  .refine((stages) => new Set(stages).size === stages.length, { error: "a sampler stage appears once" }) satisfies z.ZodType<SamplerStage[]>;

// The sampling knobs a model exposes, each a `Range` or a boolean. `samplerOrder` is the stages the server can order,
//  in the server's own default order.
const samplingFlagShape = {
  seed: z.boolean().optional(),
  logitBias: z.boolean().optional(),
  stop: z.boolean().optional(),
  drySequenceBreakers: z.boolean().optional(),
  bannedStrings: z.boolean().optional(),
  banEos: z.boolean().optional(),
} satisfies Record<(typeof SAMPLING_FLAG_KNOBS)[number], z.ZodOptional<z.ZodBoolean>>;

/** The stated sampler set's fields beside its knobs. The set replaces whole at every tier, so it holds only what a request
 *  carries: a knob, the stage order and the antislop fields. A restriction on other knobs (a pair the model refuses
 *  together, a sampler it refuses while thinking) is a leaf of its own, where a tier that restates the set cannot erase
 *  it. `mirostatSkips` is the one restriction kept here: it is a local server's fact, and no tier above the curated rows
 *  restates a local server's set (no endpoint reader states one, and the connection editor offers no sampler edit). */
export const SAMPLING_SET_FIELDS = ["samplerOrder", "slopList", "slopStrength", "mirostatSkips"] as const;
type SamplingSetField = (typeof SAMPLING_SET_FIELDS)[number];

const samplingSetFieldShape = {
  samplerOrder: samplerOrderSchema.optional(),
  /** The server is an antislop proxy that takes the preset's slop list by name, and how hard it pushes the list's
   *  words down. A route fact: `markRouteFacts` stamps both from the connection's `antislop` switch. */
  slopList: z.boolean().optional(),
  slopStrength: z.boolean().optional(),
  /** The knobs this server's Mirostat branch does not run: while `mirostatMode` is on, Mirostat replaces them. They
   *  still ride, so the editor and the readout mark them rather than drop them. Absent ⇒ unstated. */
  mirostatSkips: z.array(z.enum(SAMPLER_KNOBS)).optional(),
} satisfies Record<SamplingSetField, z.ZodOptional>;

export const samplingCapabilitySchema = z
  .object({
    ...samplingRangeShape,
    ...samplingFlagShape,
    ...samplingSetFieldShape,
  })
  .strip();
export type SamplingCapability = z.infer<typeof samplingCapabilitySchema>;

/** A meaning a sampler value holds besides a point on its scale. `wholeContext`: a token window that spans the whole
 *  context. */
export const SAMPLER_SPECIAL_MEANINGS = ["wholeContext"] as const;
export type SamplerSpecialMeaning = (typeof SAMPLER_SPECIAL_MEANINGS)[number];

/** How a list sampler rides the wire: a JSON list, or one string that holds the list's JSON. */
const SAMPLER_WIRE_FORMATS = ["list", "json-string"] as const;
export type SamplerWireFormat = (typeof SAMPLER_WIRE_FORMATS)[number];

/** What a preset's value of one knob means, in the request vocabulary of {@link DEFAULT_SAMPLER_KEYS} (llama.cpp's). A
 *  server that spells a meaning differently states its own spelling in {@link SamplerSpelling}. */
export interface SamplerMeaning {
  /** The value that turns the knob off. Absent: the knob has no off value. */
  readonly off?: number;
  readonly special?: Readonly<Partial<Record<SamplerSpecialMeaning, number>>>;
  /** The formats a server may take a list knob's value in; absent for a knob that is not a list. */
  readonly formats?: readonly SamplerWireFormat[];
}

/** A token window's value for "the whole context" in the preset's meaning. */
export const WHOLE_CONTEXT_WINDOW = -1;

const LIST_FORMATS = ["list"] as const satisfies readonly SamplerWireFormat[];
const WINDOW_MEANING = { off: 0, special: { wholeContext: WHOLE_CONTEXT_WINDOW } } as const satisfies SamplerMeaning;

/** The preset's one meaning per knob. Total, so a new knob fails `tsc` here until it says what off and its special
 *  values are; the planner translates each into a server's spelling, and the Custom connection's grid reads which cells a
 *  knob has from it. */
export const SAMPLER_MEANINGS: { readonly [K in SamplerKnob]: SamplerMeaning } = {
  temperature: {},
  topP: { off: 1 },
  topK: { off: 0 },
  frequencyPenalty: { off: 0 },
  presencePenalty: { off: 0 },
  repetitionPenalty: { off: 1 },
  minP: { off: 0 },
  topA: { off: 0 },
  repetitionPenaltyRange: WINDOW_MEANING,
  typicalP: { off: 1 },
  topNSigma: { off: 0 },
  xtcProbability: { off: 0 },
  xtcThreshold: {},
  dryMultiplier: { off: 0 },
  dryBase: {},
  dryAllowedLength: {},
  dryPenaltyLastN: WINDOW_MEANING,
  mirostatMode: { off: 0 },
  mirostatTau: {},
  mirostatEta: {},
  dynatempRange: { off: 0 },
  dynatempExponent: {},
  smoothingFactor: { off: 0 },
  smoothingCurve: {},
  adaptiveTarget: {},
  adaptiveDecay: {},
  minKeep: { off: 0 },
  seed: {},
  logitBias: {},
  stop: { formats: LIST_FORMATS },
  drySequenceBreakers: { formats: ["list", "json-string"] },
  bannedStrings: { formats: LIST_FORMATS },
  banEos: {},
};

/** How one server spells one knob against {@link SAMPLER_MEANINGS}. The wire NAME is not here: it is the route's
 *  `features.samplerKeys`, and the hard range is `sampling[knob]`.
 *
 *  - `off`: the server's spelling of off. Unstated, a preset's off is left out and the server's own default runs, since a
 *    value the server never said means off may be one it refuses or reads otherwise; the turn names the knob in a drop
 *    warning unless the default is known to be off.
 *  - `defaultOff`: a stock server runs the knob off when the request leaves it unset, so a preset's off is left out. A
 *    default the connection or the server states for the knob outranks it.
 *  - `special`: the server's spelling of each special meaning. Unstated, the value is dropped with a warning.
 *  - `format`: the format a list knob rides in, where its meaning allows more than one.
 *  - `scale`: the factor the server's unit is of the preset's (a server that reads thousandths of the preset's value
 *    states 0.001); the value rides multiplied by it.
 *  - `suggested`: where useful values sit, inside the hard range; the preset slider spans it. */
const samplerSpellingSchema = z
  .object({
    off: z.number().optional(),
    defaultOff: z.boolean().optional(),
    special: z.partialRecord(z.enum(SAMPLER_SPECIAL_MEANINGS), z.number()).optional(),
    format: z.enum(SAMPLER_WIRE_FORMATS).optional(),
    scale: z.number().positive().optional(),
    suggested: rangeSchema.optional(),
  })
  .strip();
export type SamplerSpelling = z.infer<typeof samplerSpellingSchema>;

const samplerSpellingsShape = {
  temperature: samplerSpellingSchema.optional(),
  topP: samplerSpellingSchema.optional(),
  topK: samplerSpellingSchema.optional(),
  frequencyPenalty: samplerSpellingSchema.optional(),
  presencePenalty: samplerSpellingSchema.optional(),
  repetitionPenalty: samplerSpellingSchema.optional(),
  minP: samplerSpellingSchema.optional(),
  topA: samplerSpellingSchema.optional(),
  repetitionPenaltyRange: samplerSpellingSchema.optional(),
  typicalP: samplerSpellingSchema.optional(),
  topNSigma: samplerSpellingSchema.optional(),
  xtcProbability: samplerSpellingSchema.optional(),
  xtcThreshold: samplerSpellingSchema.optional(),
  dryMultiplier: samplerSpellingSchema.optional(),
  dryBase: samplerSpellingSchema.optional(),
  dryAllowedLength: samplerSpellingSchema.optional(),
  dryPenaltyLastN: samplerSpellingSchema.optional(),
  mirostatMode: samplerSpellingSchema.optional(),
  mirostatTau: samplerSpellingSchema.optional(),
  mirostatEta: samplerSpellingSchema.optional(),
  dynatempRange: samplerSpellingSchema.optional(),
  dynatempExponent: samplerSpellingSchema.optional(),
  smoothingFactor: samplerSpellingSchema.optional(),
  smoothingCurve: samplerSpellingSchema.optional(),
  adaptiveTarget: samplerSpellingSchema.optional(),
  adaptiveDecay: samplerSpellingSchema.optional(),
  minKeep: samplerSpellingSchema.optional(),
  seed: samplerSpellingSchema.optional(),
  logitBias: samplerSpellingSchema.optional(),
  stop: samplerSpellingSchema.optional(),
  drySequenceBreakers: samplerSpellingSchema.optional(),
  bannedStrings: samplerSpellingSchema.optional(),
  banEos: samplerSpellingSchema.optional(),
} satisfies Record<SamplerKnob, z.ZodOptional<typeof samplerSpellingSchema>>;

/** One {@link SamplerSpelling} per knob a server spells its own way. */
const samplerSpellingsSchema = z.object(samplerSpellingsShape).strip();
export type SamplerSpellings = z.infer<typeof samplerSpellingsSchema>;

/** The samplers the Vercel V4 call options model: the openai-compat wire hands these to the SDK. */
const V4_SAMPLER_KNOBS = ["temperature", "topP", "frequencyPenalty", "presencePenalty", "seed", "stop"] as const satisfies readonly SamplerKnob[];
type V4SamplerKnob = (typeof V4_SAMPLER_KNOBS)[number];

function ridesBody(knob: SamplerKnob): knob is Exclude<SamplerKnob, V4SamplerKnob> {
  return !V4_SAMPLER_KNOBS.some((modelled) => modelled === knob);
}

/** The samplers whose request-body key the openai-compat wire spells itself: every sampler the V4 call options
 *  do not model ({@link V4_SAMPLER_KNOBS}). `@ai-sdk/openai-compatible` drops a V4 `topK`, so it rides here too.
 *  Derived from {@link SAMPLER_KNOBS}, so a new knob rides the body without a second list to keep. */
export const BODY_SAMPLER_KNOBS: readonly Exclude<SamplerKnob, V4SamplerKnob>[] = SAMPLER_KNOBS.filter(ridesBody);

const reasoningCapabilitySchema = z
  .object({
    mode: reasoningModeSchema,
    /** The on/off axis (NOT `effort:'none'`). */
    enabled: z.boolean(),
    effortLevels: z.array(effortLevelSchema).optional(),
    /** The execution modes this model offers on this route ({@link REASONING_EXECUTION_MODES}), sent as the request's
     *  reasoning mode. Absent ⇒ the route's body spells no mode, and an asked one drops by name. */
    executionModes: z.array(reasoningExecutionModeSchema).optional(),
    budgetRange: rangeSchema.optional(),
    /** The effort levels a `budget` model takes beside its thinking budget (Anthropic's `output_config.effort` on Opus
     *  4.5). Absent ⇒ none, and a budget turn sends no effort: the vendor answers a 400 for a model that takes none. */
    budgetEffortLevels: z.array(effortLevelSchema).optional(),
    displayModes: z.array(reasoningDisplayModeSchema).optional(),
    /** Reasoning cannot be disabled — an `effort:'none'` intent is CLAMPED up at the funnel, never a 400. */
    mandatory: z.boolean().optional(),
    /** How an off turn is spelled on this model ({@link REASONING_OFF_MODES}). Absent ⇒ `disabled`. A `mandatory`
     *  route never reaches it: its off clamps up first. */
    offMode: reasoningOffModeSchema.optional(),
    /** The samplers the model takes only on a turn that does not reason (OpenAI's GPT-5.1 and later refuse
     *  `temperature` and `top_p` at any other effort; Claude 4.6 and earlier refuse `temperature` and `top_k` beside
     *  thinking). A turn that reasons, or leaves the effort unset on a model not off by default (`defaultEnabled`),
     *  drops them with `sampling_knob_dropped`. Kept here rather than in `sampling` so a tier that restates the sampler set
     *  cannot erase the refusal. */
    offOnlySamplers: z.array(z.enum(SAMPLER_KNOBS)).optional(),
    /** The catalog's own default (OpenRouter `default_enabled` / `default_effort`). It fills an unset effort only
     *  on a NON-adaptive model; an adaptive model takes the house default instead (`ADAPTIVE_DEFAULT_EFFORT`,
     *  `@orb/inference`'s resolve contract). */
    defaultEnabled: z.boolean().optional(),
    defaultEffort: effortLevelSchema.optional(),
    /** What a REPLAYED prior reasoning block may carry on this wire. Rides `EVIDENCE_TIERS` like every
     *  other cell, so a curated family default is overridable by a dated `measured/*` row and by the user's own
     *  `declared` block. Absent ⇒ {@link REASONING_REPLAY_FLOOR}. */
    replay: reasoningReplayModeSchema.optional(),
    /** Replayed thinking is bound to the conversation prefix: a block whose earlier system, tools or messages
     *  changed is refused unless the request asks the API to drop it (`drop_block`). */
    prefixBound: z.boolean().optional(),
    /** A prefix edit before a carried thinking block cannot fail this route's turn: the wire asks the API to drop
     *  the block (`drop_block`), or the route's runtime builds its own requests and carries none of ours. Absent ⇒
     *  false, so a prefix-bound model on the route keeps its thinking inside one turn (`carryReasoning: tool-chain`). */
    prefixEditSafe: z.boolean().optional(),
    supportsMaxTokens: z.boolean().optional(),
    /** The tag pair this model wraps its reasoning in inside the reply text, on a route with no reasoning field for it.
     *  The OpenAI-compatible transport splits it into the reasoning channel at stream time, ahead of any pair a preset
     *  names. Absent ⇒ the model states none, and a preset's pair, if any, is used. */
    inlineTags: z
      .object({ prefix: z.string().min(1), suffix: z.string().min(1) })
      .strip()
      .optional(),
    /** The route carries a preset's authored chain of thought (`reasoningSeed`) on a continue row. A route fact,
     *  stamped after synthesis by the inference capability floor, which replaces whatever a row states. */
    seedable: z.boolean().optional(),
  })
  .strip();
export type ReasoningCapability = z.infer<typeof reasoningCapabilitySchema>;

// Turn/message-array capabilities, keyed on (wire-shape × model). Every cell is MEASURED or fail-closed
//  (D68/D69): absent `turns` ⇒ `TURNS_FLOOR`.
const turnsCapabilitySchema = z
  .object({
    /** The wire continues a DELIVERED trailing-assistant row. `true` authorizes the transport to send its
     *  continuation spelling (`features.prefill`); a template-driven engine that lacks it silently renders
     *  the row as a COMPLETED prior turn, an Anthropic wire hard-400s. */
    assistantPrefill: z.boolean(),
    /** MEASURED: the model takes a `system` row that ENDS the delivered history (after a user row). */
    midConversationSystem: z.boolean(),
    /** MEASURED: the model takes a `system` row INSIDE the delivered history (before an assistant row). A sibling
     *  fact, never inferred from `midConversationSystem`: one wire can take the tail and refuse mid-array. It gates
     *  where a system row may sit and says nothing about any row's role. */
    historySystemRows: z.boolean(),
    /** The least strict {@link ROLE_HANDLING} level this (model × wire) takes. A model that takes a system row
     *  only in its legal slot states `slotted`. */
    roleHandlingFloor: roleHandlingSchema,
    /** Explicit prompt caching (a rolling breakpoint pair + per-block cache_control) is worth placing. */
    explicitPromptCache: z.boolean(),
    promptCacheFormat: z.enum(PROMPT_CACHE_FORMATS).optional(),
    providerImplicitPromptCache: z.boolean().optional(),
    promptCacheRetentions: z.array(z.enum(PROMPT_CACHE_RETENTIONS)).optional(),
    promptCacheKey: z.boolean().optional(),
    requestAutomaticPromptCache: z.boolean().optional(),
    disablesImplicitPromptCache: z.boolean().optional(),
    cacheRetentionRefresh: z.boolean().optional(),
    /** Fixed request-wide retention for a protocol that does not use block TTLs. */
    cacheRetentionSeconds: z.int().positive().optional(),
    /** The retention the long lifetime choice (`1h`) asks for in place of `cacheRetentionSeconds`, on a route whose
     *  markers carry no TTL of their own. Absent ⇒ the route offers one retention. */
    longCacheRetentionSeconds: z.int().positive().optional(),
    /** Per-model minimum cacheable prefix; `CACHE_MIN_FLOOR` when absent. */
    cacheMinTokens: z.int().positive().optional(),
    /** The route fixes cache retention; a different requested TTL is reported and clamped. */
    fixedCacheTtl: z.enum(PROMPT_CACHE_TTLS).optional(),
    /** A marker on a block under the cacheable minimum is ignored rather than refused, so the system block is marked
     *  whatever its size (Anthropic's cache_control). Absent ⇒ the system block is marked only past `cacheMinTokens`. */
    marksUnderCacheMinimum: z.boolean().optional(),
    /** Whether explicit markers default on when the connection stores no preference. Automatic caching is independent. */
    promptCacheDefaultEnabled: z.boolean().optional(),
    /** A request that carries explicit cache markers is billed pay-as-you-go, outside any subscription the account
     *  holds (NanoGPT's Prompt Caching page), so turning markers on is a billing choice the user is told about. */
    cacheMarkersBillPayAsYouGo: z.boolean().optional(),
    /** The wire honours a per-row `clearAt: "next_user_message"` on a mid-conversation system row
     *  (`@ai-sdk/anthropic`'s beta) — advertised by the curated row, forwarded by the wire converter. */
    clearAt: z.boolean().optional(),
    /** The model's own API refuses a native response format beside a delivered prefill, whichever route forwards the
     *  turn. The per-model twin of the route feature `nativeFormatRefusedByPrefill`; either one makes a prefilled turn
     *  give its native format up. */
    formatRefusedWithPrefill: z.boolean().optional(),
  })
  .strip();
export type TurnsCapability = z.infer<typeof turnsCapabilitySchema>;

/** The `turns` cells a preset's message handling and a continue read by provenance (`isTurnEstimated`): an unmeasured
 *  model must not clamp a user's choice to a guess. */
export const ESTIMABLE_TURNS = [
  "assistantPrefill",
  "midConversationSystem",
  "historySystemRows",
  "roleHandlingFloor",
] as const satisfies readonly (keyof TurnsCapability)[];
export type EstimableTurn = (typeof ESTIMABLE_TURNS)[number];

/** Present ⇒ offers `tools[]`, subject to the stated turn conditions. `silencesProse` = MEASURED: attaching tools suppresses the assistant's
 *  prose on this (model × wire). Absent `silencesProse` ⇒ the wire CO-EMITS. Read through `coEmitsProseWithTools`.
 *
 *  `requiredChoice: false` / `namedChoice: false` = a forced tool choice of that form (`required`, or a named
 *  function — Anthropic's `any` / `tool`) does not reach the model as forced: Anthropic answers both with a
 *  400, llama.cpp runs a named choice as `auto`, Ollama and KoboldCpp take neither. A wire downgrades that
 *  form to `auto` loudly, and the structured vehicle avoids the named tool. Absent ⇒ ACCEPTED, deliberately not
 *  fail-closed: `required` is measured on the vLLM and OpenRouter routes. Read through
 *  `acceptsRequiredToolChoice` / `acceptsNamedToolChoice`.
 *
 *  `noneChoice: false` = a `none` choice does not reach the model either (Ollama, and KoboldCpp, whose chat route
 *  reads it as no constraint), so a turn that asks for none offers no tools there. `parallelControl: false` = a
 *  request's `parallel_tool_calls: false` reaches no model on this server, so it is dropped by name. Absent ⇒
 *  honoured, like the forced forms. Read through `acceptsNoneToolChoice` / `honoursParallelControl`. */
const toolsCapabilitySchema = z
  .object({
    parallel: z.boolean(),
    silencesProse: z.boolean().optional(),
    requiredChoice: z.boolean().optional(),
    namedChoice: z.boolean().optional(),
    noneChoice: z.boolean().optional(),
    parallelControl: z.boolean().optional(),
    /** Tool calls on this route require an explicitly disabled reasoning turn. */
    requiresReasoningOff: z.boolean().optional(),
    /** `false` = a forced tool choice beside a native response format is refused on this route (Google's
     *  OpenAI-compatible layer answers 400), so the planner lets the choice fall to `auto`. Absent ⇒ accepted. */
    forcedChoiceWithNativeFormat: z.boolean().optional(),
    /** A forced tool choice (`required` or a named tool) holds only on a turn that does not reason: the model's own API
     *  refuses one under thinking. The per-model twin of the route feature `forcedToolNeedsReasoningOff`; either one
     *  makes a reasoning turn give its forced choice up as `auto`, loudly. */
    forcedNeedsReasoningOff: z.boolean().optional(),
  })
  .strip();

/** The members of the closed modality axis a chat turn can CARRY. Each non-text member gates the chat attachment of its
 *  kind: `image` and `video` the multimodal send, `audio` a WAV or MP3 attachment, `file` a PDF or text attachment.
 *  This tuple IS the declarable set; the `input` schema below refuses a row or manifest that names a member outside it. */
export const GENERATION_INPUT_MODALITIES = ["text", "image", "video", "audio", "file"] as const satisfies readonly Modality[];
export type GenerationInputModality = (typeof GENERATION_INPUT_MODALITIES)[number];
export const generationInputModalitySchema = z.enum(GENERATION_INPUT_MODALITIES) satisfies z.ZodType<GenerationInputModality>;

/** The generation-carriable members of a catalog's modality list, in the list's order. */
export function generationInputOf(modalities: readonly Modality[]): GenerationInputModality[] {
  return modalities.filter((modality): modality is GenerationInputModality => generationInputModalitySchema.safeParse(modality).success);
}

/** The most alternatives per token any route returns: OpenAI's, OpenRouter's, DeepSeek's and Gemini's `top_logprobs`
 *  (or `logprobs`) all stop at 20 (docs/law/openai-api-surface.md, docs/law/openrouter-api-surface.md,
 *  docs/law/deepseek-api-surface.md and docs/law/google-gemini-api-surface.md, each in its request parameters). */
export const LOGPROB_DEPTH_MAX = 20;
/** How many alternatives per token a turn asks for, 0 asking for the chosen token's own logprob alone. */
export const logprobDepthSchema = z.int().min(0).max(LOGPROB_DEPTH_MAX);

/** Present ⇒ the route returns each reply token's logprob with up to `maxDepth` alternatives. `offOnly`: the model
 *  takes the ask only on a turn that sends reasoning off (OpenAI's reasoning models answer 400 at any other effort).
 *  Kept outside `sampling` for the same reason as `maxStopSequences`: a tier that restates the sampler set would
 *  erase it. */
const logprobsCapabilitySchema = z
  .object({
    maxDepth: logprobDepthSchema,
    offOnly: z.boolean().optional(),
  })
  .strip();

// An api that carries a history; a session protocol carries a prompt, so no turn ever weighs it against a history route.
const historyApiSchema = chatApiSchema.exclude(SESSION_CHAT_APIS);

/** What a picture-generating route honours beyond the prompt itself. `sizes` and `aspectRatios` are the two the wire
 *  spells differently per vendor, so a route states the values it takes and a caller states what it wants; `edit` says an
 *  init/reference image may ride, and `detail` says the reply carries the vendor's own per-image detail. */
const imageCapabilitySchema = z
  .object({
    edit: z.boolean().optional(),
    detail: z.boolean().optional(),
    /** The size tiers the call may name. Absent ⇒ the model takes no size tier and keeps its fixed output size. */
    sizes: z.array(imageSizeTierSchema).optional(),
    /** The `width:height` ratios the call may ask for, each in lowest terms. Absent ⇒ the model states none and the wire
     *  sends the ratio unchecked. */
    aspectRatios: z.array(z.string().regex(IMAGE_ASPECT_RATIO_PATTERN)).optional(),
  })
  .strip();

export const generationCapabilitySchema = z
  .object({
    reasoning: reasoningCapabilitySchema,
    sampling: samplingCapabilitySchema,
    /** The value the server itself runs a sampler at when a request leaves it unset, where the server
     *  advertises one (llama.cpp `/props` `default_generation_settings.params`, an Ollama Modelfile's
     *  `PARAMETER` lines). Display only: an unset knob never rides the wire. Kept outside `sampling` because
     *  `sampling` is a stated set that replaces whole, and a tier that only knows defaults must not erase it. */
    samplingDefaults: z.partialRecord(z.enum(SAMPLING_RANGE_KNOBS), z.number()).optional(),
    /** The value the route itself sends for a sampler the request leaves unset (Ollama's `/v1` sends `temperature`
     *  and `top_p` 1.0), which the server then runs in place of its own default. Display only, like
     *  `samplingDefaults`, and read before it: a server's advertised default never reaches a turn on this route. */
    routeSamplingDefaults: z.partialRecord(z.enum(SAMPLING_RANGE_KNOBS), z.number()).optional(),
    /** How this server spells each knob it spells its own way ({@link SamplerSpelling}), merged knob by knob across
     *  tiers. Kept outside `sampling` for the same reason as `samplingDefaults`: an advertised tier that restates the
     *  sampler set would erase a curated spelling stated there. */
    samplerSpellings: samplerSpellingsSchema.optional(),
    /** How many stop sequences a turn may carry, where the route states a maximum (OpenAI's 4, Gemini's 5). The
     *  funnel keeps the first `maxStopSequences` the preset lists and names the rest in one
     *  `sampling_knob_dropped` with `partial`: a vendor answers a 400 for the WHOLE list past its ceiling, so the
     *  clip is what keeps a stored list from becoming a send-time refusal. Absent ⇒ no stated ceiling, and every
     *  sequence rides. Kept outside `sampling` for the same reason as `samplingDefaults`: `sampling` is a stated
     *  set a tier replaces whole, and an advertised row that restates a sampler would erase a ceiling stated there. */
    maxStopSequences: z.int().positive().optional(),
    /** How many tool definitions one turn may carry, where the route states a maximum (OpenAI's and Gemini's 128).
     *  The projection REFUSES a turn past it, naming the count, rather than trimming: a dropped definition changes
     *  what the model can call, so the honest failure is before send. Absent ⇒ no stated ceiling, and every
     *  definition rides. Kept outside `tools` for the same reason as `maxStopSequences`: a tier that restates the
     *  tools block would erase a ceiling stated inside it. Anthropic states no general maximum, so it carries none. */
    maxToolDefinitions: z.int().positive().optional(),
    verbosity: z.array(verbositySchema).optional(),
    /** The token logprobs the route returns ({@link logprobsCapabilitySchema}). Absent ⇒ the route returns none. */
    logprobs: logprobsCapabilitySchema.optional(),
    /** Whether the model runs a fast mode a turn can ask for (Anthropic's `speed: "fast"`). Absent ⇒ not stated, and a
     *  connection's fast-mode extra is dropped with a warning: the vendor answers a 400 for a model without one. */
    fastMode: z.boolean().optional(),
    /** Whether the model takes a pinned inference region (Anthropic's `inference_geo`). Absent ⇒ not stated, and a
     *  connection's region extra is dropped with a warning: the vendor answers a 400 for a model that takes none. */
    inferenceGeo: z.boolean().optional(),
    /** The api the model's own vendor serves it on (Claude on Messages, GPT on Responses, Gemini on its native API). Among
     *  offered routes that each carry a turn whole, the route selector sends it on the one that speaks this api. Absent ⇒
     *  the model states none, and row order decides. */
    nativeApi: historyApiSchema.optional(),
    /** The samplers the route's AI SDK sends nothing for on this model, though the model may take them (`@ai-sdk/google`
     *  drops both penalties on the Gemini API for the models its own table marks Vertex-only). The sampling plan carries
     *  none of them, so the route selector never ranks the route as carrying a turn that states one, and a turn that stays
     *  there names each in `sampling_knob_dropped`. Absent ⇒ the route sends every sampler its carriage names. Kept outside
     *  `sampling` for the same reason as `maxStopSequences`: a tier that restates the sampler set would erase it. */
    unsentSamplers: z.array(z.enum(SAMPLER_KNOBS)).optional(),
    /** Knob PAIRS the model refuses together (Claude 4.5 and 4.6 refuse `temperature` beside `top_p`): the funnel keeps
     *  the first-listed and drops the other with `sampling_knob_conflict`, which route choice counts as given up. A fact
     *  of the model, so every route that serves it states the same pairs. Both members are `SamplerKnob`, so a row that
     *  misspells one fails the parse (and `tsc` on shipped rows) instead of switching the rule off. Kept outside
     *  `sampling` for the same reason as `maxStopSequences`: a tier that restates the sampler set would erase it. */
    exclusiveSamplers: z.array(z.tuple([z.enum(SAMPLER_KNOBS), z.enum(SAMPLER_KNOBS)])).optional(),
    /** What a chat turn may CARRY, from {@link GENERATION_INPUT_MODALITIES}: each non-text member gates the chat
     *  attachment of its kind. */
    input: z.array(generationInputModalitySchema),
    /** Present ⇒ offers `tools[]`, subject to the stated turn conditions (the shape and its docs: {@link toolsCapabilitySchema}). */
    tools: toolsCapabilitySchema.optional(),
    output: z
      .object({
        /** The reply cap. Where it came from (a guess, the user's override) is its fact's winning attempt, read through
         *  {@link outputLimitSource}. */
        maxTokens: rangeSchema,
        /** The structured CARRIERS this route accepts, spelled as the shapes a plan can choose from: a native JSON
         *  schema, a `json_object` mode (a JSON object and nothing else), a forced tool whose arguments are the
         *  schema, and a prompted shape (the request asks in prose and parses the reply). A set, not a boolean: a
         *  route measured accepting `json_object` while refusing a schema has a real capability that one boolean
         *  could only report as "none". Absent ⇒ nothing stated, which is not the same as an empty set. */
        structured: z.array(z.enum(STRUCTURED_SHAPES)).optional(),
        /** The wire subset whose grammar ceilings (`WireSubset.limits`) this model's vendor enforces, whichever wire
         *  class carries the request. Absent ⇒ no stated ceiling. The structured planner checks every request
         *  against them before the call. */
        structuredLimitsFrom: z.enum(WIRE_SCHEMA_MODES).optional(),
        /** Per-model ceilings merged over `structuredLimitsFrom`'s defaults field by field: a model that differs from
         *  its vendor's table is a row, never a branch. */
        structuredLimits: z
          .object({
            maxOptionalProps: z.int().nonnegative().optional(),
            maxUnionProps: z.int().nonnegative().optional(),
            maxStrictTools: z.int().nonnegative().optional(),
            maxObjectProps: z.int().nonnegative().optional(),
            maxDepth: z.int().nonnegative().optional(),
            maxEnumValues: z.int().nonnegative().optional(),
            maxNameChars: z.int().nonnegative().optional(),
            maxLongEnumChars: z.int().nonnegative().optional(),
          })
          .strip()
          .optional(),
        /** What the model can PRODUCE. `image` here is what makes a chat model answer with pictures and
         *  what `generateImage` requires. */
        modalities: z.array(modalitySchema),
      })
      .strip(),
    /** The IMAGE axis: its own block, because a route that generates pictures honours its own parameters and a chat
     *  route does not. A leaf here is a parameter the caller may set and the route will honour; absent ⇒ the route
     *  leaves that parameter at its own default rather than refusing the turn. */
    image: imageCapabilitySchema.optional(),
    /** `window` = the model's TOTAL context in tokens (input + output), the quantity a vendor states as "context
     *  length" and every route advertises. A FALLBACK GUESS (cold catalog, no declared window) is its fact's winning
     *  attempt, read through {@link contextLimitSource}: the history FIT still runs against it, but a "used / window"
     *  surface must say so. */
    context: z
      .object({
        window: z.number().positive(),
        /** The most INPUT a request may carry, where a vendor states it (`Maximum input tokens`) or it follows from
         *  the vendor's own pair: window − max output. NOT the total `window`: the history fit, the buddy substrate
         *  and the preset hint read this for prompt room, and subtracting the reply reserve from `window` on a route
         *  whose input cap already excludes it loses that room twice. Read through {@link maxInputTokensOf}. */
        maxInputTokens: z.int().positive().optional(),
        /** The route sends the window with each request (Ollama's native `num_ctx`), whether or not the server states a
         *  trained maximum. A route that sends one never runs below {@link SETTABLE_WINDOW_FLOOR}; read through
         *  `windowFloorRaises`. With `trained` stated too, a preset's Max context tokens sets the window the server runs,
         *  up to `trained`; read through `settableWindowMax` and `windowForPreset`. */
        sendsWindow: z.boolean().optional(),
        /** The model's trained maximum, where the server's list states one. The window never exceeds it, a route that
         *  sends the window lets a preset raise it this far, and a surface that shows a guessed window shows this beside it. */
        trained: z.int().positive().optional(),
      })
      .strip(),
    /** The route shortens the chat on the provider's side when a preset asks (`providerContextCompression`). A
     *  route fact, stamped after synthesis like `reasoning.seedable`. */
    contextCompression: z.boolean().optional(),
    /** A cell no evidence tier stated holds {@link TURNS_FLOOR}'s fail-closed guess, which its fact's winning attempt
     *  names. A preset's role handling is clamped only against a STATED floor (`turnsLevelFor`), and a guessed prefill
     *  cell does not block a continue. */
    turns: turnsCapabilitySchema.optional(),
  })
  .strip();
export type GenerationCapability = z.infer<typeof generationCapabilitySchema>;

/** The conservative `turns` cell every model defaults to when no per-shape cell was measured. */
export const TURNS_FLOOR: TurnsCapability = {
  assistantPrefill: false,
  midConversationSystem: false,
  historySystemRows: false,
  roleHandlingFloor: "strict",
  explicitPromptCache: false,
};

/** The fail-closed reasoning-replay rung for a model whose descriptor states none: send nothing back. */
export const REASONING_REPLAY_FLOOR: ReasoningReplayMode = "none";

/** The fail-closed minimum cacheable-prefix floor (tokens). */
export const CACHE_MIN_FLOOR = 4096;

/** The generation KIND floor — text in, text out, no reasoning, no sampling ranges (the funnel drops every
 *  knob with a warning), a guessed window. NO default model rides here. */
export const GENERATION_FLOOR: GenerationCapability = {
  reasoning: { mode: "none", enabled: false },
  sampling: {},
  input: ["text"],
  output: { maxTokens: { min: 1, max: 4096 }, modalities: ["text"] },
  context: { window: 8192 },
  turns: { ...TURNS_FLOOR },
};
