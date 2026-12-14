import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { ADJUSTED_KNOBS, KNOB_DROP_CAUSES, PREFILL_HOMES } from "../chat/adjusted-knobs.ts";
import { chatApiSchema } from "./apis.ts";
import { effortLevelSchema } from "./capability/generation.ts";
import type { OwnServerFeature } from "./features.ts";
import { OWN_SERVER_FEATURES } from "./features.ts";
import { routeKeySchema } from "./route-key.ts";

/** One code per distinct drop or clamp site a resolver/transport actually emits. Every member has a
 *  NAMED client home: the ambient capability panel, the aggregated per-turn notice, the Extras row,
 *  the connection badge, or the room. */
export const WARNING_CODE = {
  // A sampling/quality knob was not sent: the resolved model exposes no range for it, does not support it, or (for
  // `thinkingBudgetTokens`) reasons by effort level and has no budget field. `knob` names which.
  samplingKnobDropped: "sampling_knob_dropped",
  // Two knobs the model rejects TOGETHER (`capability.sampling.exclusive`, current Claude on the direct wire:
  // temperature + top_p); the funnel keeps the first-listed and drops the other, loudly.
  samplingKnobConflict: "sampling_knob_conflict",
  // A sampler value past the server's hard range (`capability.sampling[knob]`) was sent at the range's end. Carries
  // `knob` and `value`, the number that rode.
  samplingKnobClamped: "sampling_knob_clamped",
  // The requested reasoning effort is not one the model lists, so it chose its own.
  effortDropped: "effort_dropped",
  // The requested effort lies past either end of the levels the model lists, so it ran at that end. Carries
  // `appliedEffort`, the level that rode.
  effortClamped: "effort_clamped",
  // A thinking-budget request hit an adaptive-reasoning model, which budgets itself (an explicit budget 400s it).
  adaptiveBudgetDropped: "adaptive_budget_dropped",
  // The requested reasoning-display mode, or verbosity level, is not one the model offers.
  displayDropped: "display_dropped",
  verbosityDropped: "verbosity_dropped",
  // The requested reasoning execution mode (the Responses body's `reasoning.mode`) is not one the model offers on this
  // route, so the turn runs the route's own mode.
  reasoningModeDropped: "reasoning_mode_dropped",
  // The per-turn system half was asked to ride the mid-conversation hook channel on a model that does not honor one,
  // so it was folded into the system block instead.
  dynamicContextDemoted: "dynamic_context_demoted",
  imageEditDropped: "image_edit_dropped",
  // The image wire has no channel for the knob: it returned fewer pictures, or its own shape, than asked.
  imageCountDropped: "image_count_dropped",
  imageSizeDropped: "image_size_dropped",
  // The image wire has no channel for the aspect ratio or the seed: the picture was made without it. Carries `field`,
  // which names the dropped one, and `value`, what was asked.
  imageFeatureDropped: "image_feature_dropped",
  // An effort-`none`/absent intent on a MANDATORY-reasoning model was clamped UP to the lowest supported
  // effort (the model rejects `effort:'none'` — an honest visible degrade, never a silent 400).
  reasoningMandatoryClamp: "reasoning_mandatory_clamp",
  // A budget-mode reasoning budget was clamped DOWN to leave visible-output headroom below the resolved
  // `maxOutputTokens` (the budget counts against the output cap on Anthropic/OR-responses).
  reasoningBudgetClamped: "reasoning_budget_clamped",
  // The turn picked an effort above `high` on a model whose reply cap also holds its thinking, and the cap is below
  // what that effort can think: the pick rides unchanged, and the reply may end empty at the cap.
  effortMayFillOutputCap: "effort_may_fill_output_cap",
  // A connection's `extras` key was DROPPED: the openrouter transport takes no extras beyond its modelled
  // ones, and on openai-compatible a key the computed body owns is dropped (any other key merges over the computed body).
  // Carries `key`. Emitted at AUTHORING time by the Extras editor too.
  customParametersIgnored: "custom_parameters_ignored",
  cacheControlAdjusted: "cache_control_adjusted",
  // A preset's Max context asked for more than the model's resolved window, so the native compaction cap ran at the
  // window (`appliedWindow`), where it asked for `askedWindow`. The room shows it as a `settings_adjusted` notice.
  contextWindowClamped: "context_window_clamped",
  // A history `tool-result` part carried `isError:true`, which the OpenAI-shaped wires cannot express.
  toolResultErrorDropped: "tool_result_error_dropped",
  // A forced tool choice (`required` / a named `tool`) went out as `auto`: that form cannot be forced on this
  // model or server (`capability.tools.requiredChoice` / `namedChoice: false`). The tools still ride; only the
  // forcing was withdrawn.
  toolChoiceDowngraded: "tool_choice_downgraded",
  // The turn's tools did not ride: no route it may take carries them as written, such as a strict-tool ceiling the
  // list exceeds, and the turn composes without them. The message names the route's refusal. On a pin, `autoApi` names
  // the route `auto` would carry the lists on, when one would; the pin still sends.
  toolsWithheldByRoute: "tools_withheld_by_route",
  // A `conversation` reasoning carry ran as `tool-chain`: the model binds thinking to its prefix and this route
  // cannot keep a prefix edit from failing the turn (`capability.reasoning.prefixEditSafe`), so thinking rides
  // back only inside the turn's own tool loop, where the prefix does not change.
  carryReasoningDowngraded: "carry_reasoning_downgraded",
  // A pinned route sent the turn with a fallback while another route of the connection would carry it with nothing given
  // up. The pin still holds; `autoApi` names the route `auto` would have sent on.
  pinnedRouteFellBack: "pinned_route_fell_back",
  // A CONTENT prefill with thinking on: an empty reply on a server whose folded `features.prefillSuppressesThinking`
  // says so, or a 400 on an Anthropic model that takes a prefill; the prefill wins and thinking is off for the turn.
  reasoningDroppedForPrefill: "reasoning_dropped_for_prefill",
  // The authored chain of thought (`prefillReasoning`) found no stamped continue row to ride: the turn ends
  // elsewhere, prefill is off for it, the user owns the `messages` array, or the route models no continue.
  // The seed is dropped; the home is the aggregated per-turn notice.
  prefillReasoningDropped: "prefill_reasoning_dropped",
  // A stamped continue row (the Continue verb's trailing assistant row) stood down because the turn carries tools:
  // "continue this row" and "stop and emit a call" are incompatible instructions at one turn end, and the tools win
  // (a turn end carrying both is refused outright). The row rides as a plain message and the model writes a new reply.
  prefillSuppressedByTools: "prefill_suppressed_by_tools",
  // The same stand-down for an authored tail prefill (an assistant injection at depth 0, such as a preset's) on a turn
  // the user did not ask to continue. The row still rides, normalized to a plain message; the CONTINUATION intent
  // drops, and the author who configured the prefill is told rather than left guessing. Its own code, because the
  // Continue notice names an action this turn never took.
  tailPrefillSuppressedByTools: "tail_prefill_suppressed_by_tools",
  // A turn ended on an assistant row the route cannot continue (the Responses API, a model that takes no prefill, a row
  // that names no continue stamp): the row rode as a plain message, so the model answered it as a fresh reply instead
  // of continuing it.
  prefillContinuationLost: "prefill_continuation_lost",
  // The CONNECTION's `declared` block overrode a dated measurement on the named field. NEVER on the turn
  // stream — a badge on the connection row.
  declaredOverridesMeasured: "declared_overrides_measured",
  // A background task (digests/caption/…) had no fundable row: the shared "nothing ran" notice.
  backgroundTaskDegraded: "background_task_degraded",
  // A metered provider's connection declared a feature meant for the user's own server (`OWN_SERVER_FEATURES`):
  // the turn sent the stock body without it. Carries `features`, the ones it dropped.
  ownServerFeaturesIgnored: "own_server_features_ignored",
  // The model id carries a router serving tag the router's tag table does not say serves the base model, so no model
  // table fact reached it: the turn runs on the route's own facts. Carries `key`, the tag.
  servingTagUnknown: "serving_tag_unknown",
  // ── the SDK's OWN drops ──────────────────────────────────────────────────────────────────────────────
  // These three carry what the Vercel provider strips AFTER our funnel runs, a SECOND gate the capability
  // fold does not model: the funnel can resolve `temperature` from a measured range and the
  // provider still refuse it for this model. Distinct codes (not the funnel's `sampling_knob_dropped`) so a
  // warning says WHO dropped the knob — ours or the SDK's — which is the difference between a wrong curated
  // cell and a wrong model id.
  //
  // A setting the provider does not support for this model (`SharedV4Warning.type: "unsupported"` on a
  // non-tool feature). Carries `knob` when the SDK's feature name is one of ours.
  sdkUnsupportedSetting: "sdk_unsupported_setting",
  // A TOOL the provider refused: an unknown provider-defined tool, or `strict` on a tool the provider has no
  // strict mode for (`unsupported` with a `tool …` / `provider-defined tool …` feature).
  sdkUnsupportedTool: "sdk_unsupported_tool",
  // The provider ran in a COMPATIBILITY mode or used a deprecated spelling — a default thinking budget, an
  // output cap guessed for an unknown model, a `providerOptions` key it wants spelled differently. Suboptimal
  // rather than dropped, and the one class that is usually OUR configuration to fix.
  sdkCompatibility: "sdk_compatibility",
  // A route sent a delta key or an output item type no table names, and the SDK's schema stripped it. The turn went on
  // (a vendor adding a field must never break a route); `key` names the thing and `route` the provider and api. It is
  // a diagnostic for the wire-outcome record and the log, never a room notice.
  unmodelledWireField: "unmodelled_wire_field",
  // A chat request stated a field the route has no channel for (the witness table in
  // `packages/inference/src/backends/wire/chat-request-witness.ts`), so the value changed nothing. `field` names it and
  // `route` the provider and api. Like `unmodelled_wire_field`, it is a diagnostic for the wire-outcome record and the
  // log, never a room notice.
  requestFieldDropped: "request_field_dropped",
  // A history attachment of this kind was left out because the route the turn ran on has no part for its type
  // (`fitAttachmentsToRoute` in `packages/inference/src/roles/attachment-fit.ts`). The room shows it as the chat code `<kind>_dropped`; the
  // spelling differs so the inference and chat vocabularies stay disjoint.
  imageWithheld: "image_withheld",
  videoWithheld: "video_withheld",
  audioWithheld: "audio_withheld",
  fileWithheld: "file_withheld",
  // A prior REPLY's media (a picture or recording the model made) was not sent back, because the route takes no media inside an
  // assistant turn. Unlike the four above the model can see that kind of input; it is only this reply's own output the wire
  // cannot carry. The room shows it as the chat code `prior_reply_media_dropped`.
  priorReplyMediaWithheld: "prior_reply_media_withheld",
  // A PDF in the history was left out because the connection's server reads a document only by upload, and a row with no
  // saved key has nothing to keep the upload's id under. The room shows it as the chat code `document_needs_key`.
  documentNeedsKey: "document_needs_key",
  // The turn ran on a service tier other than the standard one: the reply reported it, or with no report the
  // connection's `extras` asked for it. Prices are stated for the standard tier only, so the recorded cost is the
  // standard rate. `value` names the tier and `route` the provider and api.
  serviceTierPricedStandard: "service_tier_priced_standard",
  // The output cap ended the reply inside a tool call's arguments, so the call was dropped and the turn ended on the cap
  // with what came before it. `key` names the tool when the stream named one.
  toolCallCutByOutputCap: "tool_call_cut_by_output_cap",
  // The SDK's converter sent a different number of messages than the turn planned, so the speaker names and the prior
  // replies' media the wire re-attaches by row were left off rather than put on the wrong rows.
  rowReattachSkipped: "row_reattach_skipped",
  // The history the caller built broke the model's role floor, so the turn merged adjacent same-role rows or folded
  // system rows into user text before it was sent. The message names what changed.
  historyReshapedForRoleFloor: "history_reshaped_for_role_floor",
} as const;
export type WarningCode = (typeof WARNING_CODE)[keyof typeof WARNING_CODE];

/** The image request fields a wire with no channel for them reports as {@link WARNING_CODE.imageFeatureDropped}. The
 *  pixel size, the count and the edit input each have a code of their own. */
export const IMAGE_DROP_FIELDS = ["aspectRatio", "seed"] as const;
export type ImageDropField = (typeof IMAGE_DROP_FIELDS)[number];
/** What a request asked of each droppable field, in the request's own type. Total over {@link ImageDropField}, so a field
 *  added to the tuple fails `tsc` until it has a value type. */
export interface ImageDropValues {
  readonly aspectRatio: `${number}:${number}`;
  readonly seed: number;
}

/** Detail fields are optional, so a stored warning whose code carries none still parses. */
export const resolvedWarningSchema = z.strictObject({
  code: z.enum(WARNING_CODE),
  message: z.string(),
  knob: z.enum(ADJUSTED_KNOBS).optional(),
  key: z.string().optional(),
  /** The route a wire-level code came from, as its key. */
  route: routeKeySchema.optional(),
  field: z.string().optional(),
  /** The capability fact a code names, as its key tuple under the block ({@link WARNING_CODE.declaredOverridesMeasured}). */
  leaf: z.array(z.string()).readonly().optional(),
  /** What was asked of the field a drop names; {@link ImageDropValues} types it per field. */
  value: z.union([z.string(), z.number()]).optional(),
  appliedBudget: z.number().optional(),
  /** The context window, in tokens, that actually ran ({@link WARNING_CODE.contextWindowClamped}). */
  appliedWindow: z.number().optional(),
  /** The Max context, in tokens, the preset asked for ({@link WARNING_CODE.contextWindowClamped}). */
  askedWindow: z.number().optional(),
  appliedEffort: effortLevelSchema.optional(),
  /** A list knob some of whose entries rode: how many were dropped and how many were sent. Absent ⇒ the whole knob dropped. */
  partial: z.strictObject({ dropped: z.int().positive(), sent: z.int().positive() }).optional(),
  /** Why the banned phrases did not ride, when the user can act on it ({@link KNOB_DROP_CAUSES}). */
  cause: z.enum(KNOB_DROP_CAUSES).optional(),
  /** The library list that held a ban the turn skipped (`name-in-room`), by id: its name is the host's free text, so the
   *  host's client names it from its own library. */
  wordListId: typeIdSchema(ID_PREFIX.wordList).optional(),
  /** Where the response prefill the turn's tools stood down was written ({@link WARNING_CODE.tailPrefillSuppressedByTools}). */
  prefillHome: z.enum(PREFILL_HOMES).optional(),
  /** The route `auto` would have sent a pinned turn on ({@link WARNING_CODE.pinnedRouteFellBack},
   *  {@link WARNING_CODE.toolsWithheldByRoute}). */
  autoApi: chatApiSchema.optional(),
  /** The setting a conflict kept, beside the `knob` it dropped ({@link WARNING_CODE.samplingKnobConflict}). */
  keptKnob: z.enum(ADJUSTED_KNOBS).optional(),
  /** The own-server features a metered row dropped ({@link WARNING_CODE.ownServerFeaturesIgnored}). */
  features: z.array(z.enum(OWN_SERVER_FEATURES)).optional(),
});
type WarningWire = z.infer<typeof resolvedWarningSchema>;
export type WarningDetail = Exclude<keyof WarningWire, "message" | "code">;

const KNOB_ONLY_CODES = [WARNING_CODE.carryReasoningDowngraded, WARNING_CODE.sdkUnsupportedSetting] as const;
const LEAF_CODES = [WARNING_CODE.declaredOverridesMeasured] as const;

const DETAIL_CODES = {
  knob: [WARNING_CODE.samplingKnobDropped, WARNING_CODE.samplingKnobClamped, WARNING_CODE.samplingKnobConflict, ...KNOB_ONLY_CODES],
  key: [WARNING_CODE.customParametersIgnored, WARNING_CODE.toolCallCutByOutputCap, WARNING_CODE.servingTagUnknown],
  route: [WARNING_CODE.unmodelledWireField, WARNING_CODE.requestFieldDropped, WARNING_CODE.serviceTierPricedStandard],
  field: [WARNING_CODE.imageFeatureDropped, WARNING_CODE.requestFieldDropped],
  leaf: LEAF_CODES,
  value: [WARNING_CODE.imageFeatureDropped, WARNING_CODE.serviceTierPricedStandard, WARNING_CODE.samplingKnobClamped],
  appliedBudget: [WARNING_CODE.reasoningBudgetClamped],
  appliedWindow: [WARNING_CODE.contextWindowClamped],
  askedWindow: [WARNING_CODE.contextWindowClamped],
  appliedEffort: [WARNING_CODE.reasoningMandatoryClamp, WARNING_CODE.effortClamped],
  partial: [WARNING_CODE.samplingKnobDropped],
  cause: [WARNING_CODE.samplingKnobDropped],
  wordListId: [WARNING_CODE.samplingKnobDropped],
  prefillHome: [WARNING_CODE.tailPrefillSuppressedByTools],
  autoApi: [WARNING_CODE.pinnedRouteFellBack, WARNING_CODE.toolsWithheldByRoute],
  keptKnob: [WARNING_CODE.samplingKnobConflict],
  features: [WARNING_CODE.ownServerFeaturesIgnored],
} as const satisfies Record<WarningDetail, readonly WarningCode[]>;

type WarningShape<Code extends WarningCode, Detail extends WarningDetail> = {
  readonly code: Code;
  readonly message: string;
} & Readonly<Pick<WarningWire, Detail>> & { readonly [Other in Exclude<WarningDetail, Detail>]?: never };

type DetailedCode = (typeof DETAIL_CODES)[WarningDetail][number];
type KnobDropped = typeof WARNING_CODE.samplingKnobDropped;
type KnobClamped = typeof WARNING_CODE.samplingKnobClamped;
type KnobConflict = typeof WARNING_CODE.samplingKnobConflict;
type ImageFeatureDropped = typeof WARNING_CODE.imageFeatureDropped;
type UnmodelledField = typeof WARNING_CODE.unmodelledWireField;
type RequestFieldDropped = typeof WARNING_CODE.requestFieldDropped;
type ContextWindowClamped = typeof WARNING_CODE.contextWindowClamped;
type ServiceTierPricedStandard = typeof WARNING_CODE.serviceTierPricedStandard;
type ServingTagUnknown = typeof WARNING_CODE.servingTagUnknown;
// The codes that carry several details: the knob drop (`knob`, `partial`, `cause` and `wordListId`), the image feature drop
// (`field` and `value`), the unmodelled wire field (`key` and `route`), the dropped request field (`field` and
// `route`), the standard-priced tier (`value` and `route`), the clamped window (`askedWindow` and `appliedWindow`) and the
// clamped sampler (`knob` and `value`).
// Every other code carries one, and gets one shape per detail field; `field` is carried only by two of those, so it has
// no single-detail shape.
type SingleDetail = Exclude<
  WarningDetail,
  "partial" | "cause" | "wordListId" | "value" | "route" | "field" | "askedWindow" | "appliedWindow" | "features" | "keptKnob"
>;
// The dropped features are required: a turn that dropped none raised no warning.
type OwnServerFeaturesIgnoredWarning = {
  readonly code: typeof WARNING_CODE.ownServerFeaturesIgnored;
  readonly message: string;
  readonly features: readonly OwnServerFeature[];
} & { readonly [Other in Exclude<WarningDetail, "features">]?: never };
type ImageFeatureDroppedWarning = {
  readonly [Field in ImageDropField]: {
    readonly code: ImageFeatureDropped;
    readonly message: string;
    readonly field: Field;
    readonly value: ImageDropValues[Field];
  } & { readonly [Other in Exclude<WarningDetail, "field" | "value">]?: never };
}[ImageDropField];
type DetailedWarning =
  | {
      [Field in SingleDetail]: WarningShape<
        Exclude<(typeof DETAIL_CODES)[Field][number], KnobDropped | KnobClamped | KnobConflict | ImageFeatureDropped | RequestFieldDropped | ServingTagUnknown>,
        Field
      >;
    }[SingleDetail]
  | WarningShape<ContextWindowClamped, "askedWindow" | "appliedWindow">
  | WarningShape<KnobDropped, "knob" | "partial" | "cause" | "wordListId">
  | WarningShape<KnobClamped, "knob" | "value">
  | WarningShape<KnobConflict, "knob" | "keptKnob">
  | ImageFeatureDroppedWarning
  | OwnServerFeaturesIgnoredWarning
  | WarningShape<UnmodelledField, "key" | "route">
  | WarningShape<RequestFieldDropped, "field" | "route">
  | WarningShape<ServiceTierPricedStandard, "value" | "route">
  // Its own arm, so a reader can set the code apart from the other `key` codes.
  | WarningShape<ServingTagUnknown, "key">;

/** A resolver emits only the structured detail its code describes. Wire readers preserve already-stored fields. */
export type ResolvedWarning = DetailedWarning | WarningShape<Exclude<WarningCode, DetailedCode>, never>;

const codesWithDetail: ReadonlySet<WarningCode> = new Set(Object.values(DETAIL_CODES).flat());
const plainCodes = Object.values(WARNING_CODE).filter((code): code is Exclude<WarningCode, DetailedCode> => !codesWithDetail.has(code));
const {
  message,
  knob,
  key,
  route,
  field,
  leaf,
  appliedBudget,
  appliedWindow,
  askedWindow,
  appliedEffort,
  partial,
  cause,
  wordListId,
  prefillHome,
  autoApi,
  keptKnob,
} = resolvedWarningSchema.shape;
const features = z.array(z.enum(OWN_SERVER_FEATURES)).min(1).readonly();

// One strict arm per droppable image field, total over {@link ImageDropField}: a field added to the tuple fails `tsc` here
// until it has its arm. The union below lists the arms by name, and `tests/contracts/inference/image-drop-arms.test-d.ts` fails
// when it leaves one out.
const IMAGE_FEATURE_DROPPED_ARMS = {
  aspectRatio: z.strictObject({
    code: z.literal(WARNING_CODE.imageFeatureDropped),
    message,
    field: z.literal("aspectRatio"),
    value: z.templateLiteral([z.number(), ":", z.number()]),
  }),
  seed: z.strictObject({ code: z.literal(WARNING_CODE.imageFeatureDropped), message, field: z.literal("seed"), value: z.int() }),
} satisfies { readonly [Field in ImageDropField]: z.ZodType<Extract<ImageFeatureDroppedWarning, { readonly field: Field }>> };

/** A live resolver output may carry only the detail defined for its warning code. */
export const emittedWarningSchema = z.discriminatedUnion("code", [
  z.strictObject({ code: z.enum(plainCodes), message }),
  z.strictObject({ code: z.literal(WARNING_CODE.samplingKnobDropped), message, knob, partial, cause, wordListId }),
  z.strictObject({ code: z.literal(WARNING_CODE.samplingKnobClamped), message, knob: knob.unwrap(), value: z.number() }),
  z.strictObject({ code: z.literal(WARNING_CODE.samplingKnobConflict), message, knob, keptKnob }),
  z.strictObject({ code: z.enum(KNOB_ONLY_CODES), message, knob }),
  z.strictObject({ code: z.enum(DETAIL_CODES.key), message, key }),
  z.strictObject({ code: z.enum(LEAF_CODES), message, leaf }),
  z.discriminatedUnion("field", [IMAGE_FEATURE_DROPPED_ARMS.aspectRatio, IMAGE_FEATURE_DROPPED_ARMS.seed]),
  z.strictObject({ code: z.literal(WARNING_CODE.unmodelledWireField), message, key, route }),
  z.strictObject({ code: z.literal(WARNING_CODE.requestFieldDropped), message, field, route }),
  z.strictObject({ code: z.literal(WARNING_CODE.serviceTierPricedStandard), message, value: z.string().min(1), route: routeKeySchema }),
  z.strictObject({ code: z.enum(DETAIL_CODES.appliedBudget), message, appliedBudget }),
  z.strictObject({ code: z.literal(WARNING_CODE.contextWindowClamped), message, askedWindow, appliedWindow }),
  z.strictObject({ code: z.enum(DETAIL_CODES.appliedEffort), message, appliedEffort }),
  z.strictObject({ code: z.literal(WARNING_CODE.pinnedRouteFellBack), message, autoApi }),
  z.strictObject({ code: z.literal(WARNING_CODE.toolsWithheldByRoute), message, autoApi }),
  z.strictObject({ code: z.literal(WARNING_CODE.tailPrefillSuppressedByTools), message, prefillHome }),
  z.strictObject({ code: z.literal(WARNING_CODE.ownServerFeaturesIgnored), message, features }),
]) satisfies z.ZodType<ResolvedWarning>;
