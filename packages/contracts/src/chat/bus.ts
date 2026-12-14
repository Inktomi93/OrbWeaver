// @orb/contracts/chat/bus — the chat stream delta + the room-public `ChatBusEvent` union, the domain warning-code
// taxonomy (D41), the turn-origin/initiator vocabulary, and the D50 synchronous PromptTransform seam.
//
// LAWS honored here:
//   • Turn identity (D19): no bus event carries a caller id — turn attribution rides the turn path
//     (`triggeredBy`/`runAsUserId`), never the public bus.
//   • Bus-payload allowlist: every `ChatBusEvent` member is a closed object literal of
//     branded ids, enum literals, plain scalars, and `MessageView` — credentials/secrets/baseUrls are
//     TYPE-LEVEL UNREPRESENTABLE (no member declares a field to carry one).

import type { CharacterId, ChatId, ChatTurnId, MessageId, MessageVariantId, PersonaId, RegexScriptId, UserId, WordListId, WorldEntryId } from "@orb/kit/ids";
import type { ImageAspectRatio } from "#imagery";
import type { ChatApi, EffortLevel, ModelDelta, OwnServerFeature, ProviderId } from "#inference";
import type { WiBusEvent } from "#world-info";
import { WARNING_CODE } from "../inference/warnings.ts";
import type { AdjustedKnob, KnobDropCause, PrefillHome } from "./adjusted-knobs.ts";

import type { MessageView } from "./messages.ts";
import type { ReactionEmoji } from "./reactions.ts";

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════
// THE CHAT STREAM DELTA + THE CHAT BUS UNION
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════

/** A {@link ModelDelta} wrapped inside a `ChatBusEvent` of `type: "delta"`.
 *
 *  The room's correlation key is the ONE thing the bus adds to the provider-level chunk: a backend has no room to
 *  name, and every plain chat turn passes both a chat id and a sink, so the engine stamps the id once at its emit
 *  site. The D16 classification anchor (`messages.seq`) is NOT here and must never be: a provider has no
 *  concept of a canon slot, so a `seq` on this type could only be fabricated. The anchor rides the BUS member
 *  instead (`ChatBusEvent`'s `delta` arm → `slotSeq`), stamped by the ONE domain emit site that knows it. */
export type ChatDeltaEvent = ModelDelta & { readonly chatId: ChatId };

// The warning codes whose user-facing notice is written from the CODE ALONE — every degrade except the
//  `settings_adjusted` carrier, which needs its payload. Its own tuple rather than an
//  `Exclude<ChatWarningCode, …>` for a measured reason: biome's type service does not evaluate a conditional
//  type, so an `Exclude`-typed field makes it call every arm of the client's copy switch unreachable
//  (`noUnnecessaryConditions` (off in `tooling/src/biome-config/policy.config.ts`)) while `tsc` is fine — the cross-module-union family. A tuple
//  it can read keeps the switch legible to BOTH checkers.
/** A committed reply holds a hidden tag so broken that members lose the rest of the body (D285). HOST-ONLY: unlike every
 *  other warning it is about content a member may not reason about, so `stripChatEventForMember` withholds it. */
export const HIDDEN_TAG_BROKEN_CODE = "hidden_tag_broken";

const PLAIN_CHAT_WARNING_CODES = [
  // Image parts were stripped because the resolved model's `input.vision` isn't true (D45).
  "image_dropped",
  // Video parts (mp4/webm/animated-gif attachments) were stripped because the resolved model's
  // `input.video` isn't true — the video twin of `image_dropped`, emitted from the same engine seam.
  "video_dropped",
  // A recording (wav/mp3 attachment) was stripped because the resolved model's `input` lacks `audio`.
  "audio_dropped",
  // A document (pdf/text attachment) was stripped because the resolved model's `input` lacks `file`.
  "file_dropped",
  // A prior reply's picture or recording was not sent back: the route takes no media inside an assistant turn. The model can see
  // such input; it is the reply's own output the wire cannot carry, so this is not the `<kind>_dropped` sentence.
  "prior_reply_media_dropped",
  // A document was left out because the model reads one only by upload, and the connection has no saved key to upload under.
  WARNING_CODE.documentNeedsKey,
  // An attachment was stripped because it alone costs more than the history the model's window can hold.
  "attachment_too_large",
  // Tools were attached but the route the turn is sent on carries no offered tools → dropped; the turn proceeds
  // tool-less (D48; the domain-side gate per D51's rule — the emit site is the engine's attach gate).
  "tools_unsupported",
  // The post-turn memory build (fire-and-forget) threw — group/scoped digests did NOT build this turn
  // (a summarizer outage, a store failure, a mint failure). Emitted from the engine's memory-trigger catch so
  // the silent-failure black hole is observable; the turn's reply is unaffected.
  "memory_build_failed",
  // mixC recall's cross-encoder reranker failed after vector retrieval had already succeeded. The turn keeps
  // the exact mixB/vector order and emits once for the whole turn's round + per-speaker recall episode.
  "memory_rerank_unavailable",
  // The `{{databank}}` slot's cross-encoder reranker failed after the documents were retrieved. The slot keeps
  // the vector order, the turn is unaffected, and it emits once per turn.
  "databank_rerank_unavailable",
  // THE OWNER'S VECTOR SPACE WAS NOT QUERYABLE THIS TURN, so a retrieval-backed prompt slot ran without its
  // content — `{{memory}}` recall, the `{{databank}}` slot, or both. One sentence to the user for each cause:
  // their embedding index is building or mid-move (`search_space_indexing`, `search_space_reindexing`) or no
  // embed connection is bound (`search_no_space`). The turn is UNAFFECTED apart from the missing slot.
  // WHY IT EXISTS: a half-migrated geometry ranks dimensionally-valid nonsense, so vector retrieval refuses;
  // a turn's retrieval is an ENHANCEMENT to the turn, so the compose bindings degrade those codes to
  // "nothing retrieved" and raise this instead. Degraded-and-loud
  // (D41); every OTHER search failure still propagates and still faults the turn.
  // ONE PER TURN, never one per slot or per speaker: the shared `TurnRetrievalWarningEpisode` collapses the
  // round-level recall, every per-speaker recall, and the databank gather into a single notice.
  "retrieval_index_unavailable",
  // A registered `PromptTransform` (automation `transform_draft` / a plugin) threw or blew its 250 ms deadline
  // → the draft passed through UNCHANGED (D53 — a broken transform never eats a turn).
  // Emitted from the registry's apply pass so a host sees a misbehaving rule/plugin without losing the reply.
  "prompt_transform_skipped",
  // An image generation dropped its edit/avatar-reference input because the resolved image model lacks
  // `image.edit` (the domain gate drops-with-warning, or the runner belt strips
  // a stale-capability edit). Emitted from `chat.generateImage`, mapping `GeneratedPicture.warnings` onto the
  // one chat `warning` surface so the user sees "generated without the avatar reference (model can't edit)".
  WARNING_CODE.imageEditDropped,
  // The resolved image wire cannot carry the requested picture count or size, so the picture posted without it.
  WARNING_CODE.imageCountDropped,
  WARNING_CODE.imageSizeDropped,
  // Managed compaction (the post-turn LINEAR-marker refresh) FAILED — the quiet marker generation threw or
  // returned empty, so the EXISTING marker is untouched (never a half-written marker). Emitted from the engine's
  // compaction-trigger catch (the mirror of memory_build_failed) so the silent-failure black hole is observable;
  // the turn's reply is unaffected.
  "compaction_failed",
  // THE NO-WALL BELT (owner ruling — compaction is a safety property): the pre-turn arm found the context
  // at/over the effective window AND no usable marker materialized (compaction kept failing/empty), so the turn
  // was DEGRADED — the session was force-reseeded (drop-oldest fit-trim, the turn survives) WITHOUT a summary.
  // Degraded-and-loud, never error-and-dead. The client warning-notice mapper is a rotation-4 restoration; the
  // server emits this now so the pickup lands later.
  "context_trimmed_no_summary",
  "context_tokenizer_trimmed",
  "context_tokenizer_unavailable",
  // The `smart` group policy's side-LLM turn arbiter was unusable this round — the summarize role threw
  // (unwired/offline backend, HTTP error) or its reply named nobody on the eligible roster — so the speaking
  // order fell back to the deterministic `natural` arbitration. Emitted from the turn
  // verb's arbitrate step: the round still happens, but the user is told the MATH picked, not the model.
  "smart_arbitration_degraded",
  // The `smart` policy's default pick (the funder's bound rerank role) was unusable this round — the role is
  // unbound or refused, the call threw, or it ranked nobody eligible — so `natural` picked instead. The
  // reranker sibling of `smart_arbitration_degraded`: the fix is a Reranker binding, not a Utility model.
  "speaker_rerank_unavailable",
  // A BACKGROUND task (summaries, captions, digests) could not run for this turn's funder — no binding, or the
  // bound row has `allowBackground` off (the background tasks share ONE degrade
  // notice so "nothing ran" is never the whole signal). The turn itself is unaffected.
  WARNING_CODE.backgroundTaskDegraded,
  // A `system`-placement guided steer FELL BACK to a depth-0 injection because the active preset's template
  // lacks (or disabled) the `{{guided_instruction}}` marker. The steer still lands — via
  // the ChatInjection channel — instead of vanishing behind the config-editor's marker chip. Degraded-and-loud
  // (D41): emitted from the engine's capability-drop pass off the assembled `guidedPlacedAsInjection` flag.
  "guided_placed_as_injection",
  // The preset's `customParameters` escape-hatch blob did NOT reach the wire: it is BYOK/custom-byo-only and
  // OpenRouter's own knobs are the modeled sampling surface (the anti-sprawl design), so both OR chat runners
  // drop it. The INFRA runner raises this as its own `WARNING_CODE` member; the compose bridge re-maps it onto
  // this chat vocabulary — the same infra→chat hop the IMAGE role uses for `image_edit_dropped`
  // (`entry/compose/imagery.ts` narrows, `chat/verbs/generate-image.ts` re-maps). Spelled IDENTICALLY in both
  // tuples so the map is a MATCH, never a re-spell. Dropped-and-loud (D41), never silently swallowed.
  WARNING_CODE.customParametersIgnored,
  // THE PROVIDER DECLINED THIS REPLY — the wire came back with a content-filter finish rather than prose
  // (Anthropic's `stop_details` refusal, the agent-sdk's own refusal channel). Degraded-and-loud (D41):
  // without it a refusal reads to the author as an empty or truncated reply with no reason given.
  // CODE-ALONE by necessity, not by preference: the provider's `category`/`explanation`/`fallbackModel` are
  // raw upstream strings, and a `warning` bus member may carry only enum literals and plain scalars (the
  // bus-payload allowlist + the `index.test-d.ts` anchor pins). That detail stays on the infra `refusal`
  // ChatEvent and the wire-outcome record, and this is the user's half.
  "provider_refused",
  // The model declined and the provider answered with its own fallback model instead, so the reply stands but
  // another model wrote it. Its own code because the reader's next step differs: nothing was lost, and a swipe asks
  // the chosen model again. The fallback model's name is a raw upstream string and stays on the outcome record.
  "provider_refused_fallback",
  // The provider billed a model other than the one the connection names: a silent downgrade. The billed names
  // are raw upstream strings and stay on the outcome record.
  "model_downgraded",
  // The provider reported a rejected rate limit during a turn that still finished: the account is at its plan limit,
  // so the next turns may be refused. The limit type and reset moment are raw upstream values and stay on the
  // outcome record.
  "rate_limit_rejected",
  // A service tier other than the standard one served the turn, so its recorded cost is the standard rate. Spelled
  // like the infra `WARNING_CODE` member, so the map is a match; the tier name stays on the outcome record.
  WARNING_CODE.serviceTierPricedStandard,
  // The runtime denied a tool call on a turn that offered the model no such tool, so a tool reached the model past
  // the tool-less discipline. Never silent; the tool names stay on the outcome record.
  "tool_permission_denied",
  // The model DID emit a picture inside its reply and we could not keep it: the provider's payload
  // carried neither bytes nor a URL, the URL was refused by the SSRF-safe egress belt, the bytes were not a
  // real image, or they blew the per-image cap. The PROSE still committed (the reply is the product), and no
  // `asset:` span was written, so canon never names a blob that does not exist. Degraded-and-loud (D41):
  // without it a captioned-but-pictureless reply reads as the model babbling about an image nobody sent.
  // COUNT-FREE like every other plain code — one notice per turn, not one per lost picture.
  "reply_image_failed",
  // The turn's text read or set a global variable in a room another human has held a seat in, so the reads gave
  // nothing and the writes were dropped (the plane is `held`). The reply is unaffected.
  "global_variables_held",
  // A `{{setglobalvar}}` write this reply made was refused by a cap (key or value size, a NUL, the per-turn
  // key count or the owner's key total) and not stored; the reply and the other writes committed.
  "global_variable_dropped",
  HIDDEN_TAG_BROKEN_CODE,
] as const;
export type PlainChatWarningCode = (typeof PLAIN_CHAT_WARNING_CODES)[number];

/** Why the engine dropped content from a turn (the domain-originated `warning` bus event — distinct from the
 *  infra runner's `ResolvedWarning`/`WARNING_CODE`, which report resolve/wire drops). One home; the union is
 *  derived from this tuple (no inline re-spell), and the tuple COMPOSES the plain codes above with the one
 *  detail-bearing carrier so neither list can drift from the other.
 *
 *  THE PROVIDER-ADJUSTMENT CARRIER (owner ruling). Ten resolve/wire degradation classes share a single
 *  user sentence — "the provider did not do what you asked, here is what it did instead" — so they surface
 *  as ONE code carrying STRUCTURED detail rather than ten members: the thing that differs is DATA (which
 *  knob, which value), not copy structure. Filtering them instead would let a user believe a requested
 *  knob/budget/tool result applied when the provider had ignored or clamped it. The detail rides
 *  `adjustment` (+ `knob`/`appliedBudget`/`appliedEffort`/`appliedWindow`/`askedWindow`); the client renders one notice per class. */
export const SETTINGS_ADJUSTED_CODE = "settings_adjusted";

/** A host regex script a server pass did not apply (D53). HOST-ONLY: a script's existence and name are its owner's,
 *  and every server leg runs the host's scripts, so `stripChatEventForMember` withholds it from a member on the live
 *  fan, the durable replay and a late join. It names the script by id only. A script name is free text, and an
 *  imported one is hostile, so the host's client reads it from the host's own script library. */
export const REGEX_SCRIPT_NOT_APPLIED_CODE = "regex_script_not_applied";

/** Why a pass did not apply a script. `row_deadline`: stopped at the per-text deadline. `pass_budget`: not run, the
 *  pass's CPU budget was spent. `substitution_too_long`: raw macro substitution added too much to the find pattern.
 *  `output_too_long`: the replacement would have grown the text past the pass's output bound. `did_not_compile`: the
 *  find pattern would not compile, or failed in a way none of the others name. */
const REGEX_NOT_APPLIED_CAUSES = ["row_deadline", "pass_budget", "substitution_too_long", "output_too_long", "did_not_compile"] as const;
export type RegexNotAppliedCause = (typeof REGEX_NOT_APPLIED_CAUSES)[number];

/** The server pass a script was skipped on: the four persist-time legs, the prompt-history leg, and the re-apply an
 *  edit runs. */
const REGEX_SERVER_PASSES = ["user_input", "ai_output", "reasoning", "world_info", "prompt_history", "edit_reapply"] as const;
export type RegexServerPass = (typeof REGEX_SERVER_PASSES)[number];

/** The most {@link REGEX_SCRIPT_NOT_APPLIED_CODE} warnings one turn or edit writes, the first in pass order. Each is a
 *  durable row any member's turn can cause, so a host library of broken scripts must not grow the room's log per
 *  script. */
export const REGEX_NOT_APPLIED_NAMED_MAX = 8;

/** The script-and-cause notices one turn or edit raised past {@link REGEX_NOT_APPLIED_NAMED_MAX}, as one count. HOST-ONLY
 *  on the same arm and for the same reason as {@link REGEX_SCRIPT_NOT_APPLIED_CODE}; it carries no id or cause. */
export const REGEX_NOT_APPLIED_OVERFLOW_CODE = "regex_not_applied_overflow";

/** The wire has no channel for a picture's aspect ratio or seed, so it was made without it. One warning per picture: it
 *  names every field the wire dropped and the value asked for each, so a picture that lost both raises one notice. */
export const IMAGE_FEATURE_DROPPED_CODE = WARNING_CODE.imageFeatureDropped;

/** The connection is a metered provider and declared features meant for the user's own server (the vLLM sampler
 *  envelope, an antislop proxy): the turn sent the stock body without them. Spelled as the infra code, a MATCH. It names
 *  the features it dropped, so the notice tells the user to turn off only what they set. */
export const OWN_SERVER_FEATURES_IGNORED_CODE = WARNING_CODE.ownServerFeaturesIgnored;

export const CHAT_WARNING_CODES = [
  ...PLAIN_CHAT_WARNING_CODES,
  SETTINGS_ADJUSTED_CODE,
  IMAGE_FEATURE_DROPPED_CODE,
  OWN_SERVER_FEATURES_IGNORED_CODE,
  REGEX_SCRIPT_NOT_APPLIED_CODE,
  REGEX_NOT_APPLIED_OVERFLOW_CODE,
] as const;
export type ChatWarningCode = (typeof CHAT_WARNING_CODES)[number];

// The provider ran the turn in a compatibility mode: it substituted its own value where this model spells a setting
// differently, or accepted a deprecated spelling. The setting did apply, just not as asked, so it is not a drop.
const PROVIDER_COMPATIBILITY_MODE = "provider_compatibility_mode";

/** WHICH provider degradation a `settings_adjusted` warning reports. The drop classes are the infra runners' own
 *  {@link WARNING_CODE} members, read from that one home so the domain map in `toChatWarning` is a match and a rename
 *  carries through. Chat still classifies a drop itself: the SDK's own gate re-voices as the funnel's class, and the
 *  compatibility kind is chat's own sentence for the SDK's compatibility code. */
export const PROVIDER_ADJUSTMENT_KINDS = [
  WARNING_CODE.samplingKnobDropped,
  WARNING_CODE.samplingKnobConflict,
  WARNING_CODE.samplingKnobClamped,
  WARNING_CODE.effortDropped,
  WARNING_CODE.effortClamped,
  WARNING_CODE.adaptiveBudgetDropped,
  WARNING_CODE.displayDropped,
  WARNING_CODE.verbosityDropped,
  WARNING_CODE.reasoningModeDropped,
  WARNING_CODE.dynamicContextDemoted,
  WARNING_CODE.reasoningMandatoryClamp,
  WARNING_CODE.reasoningBudgetClamped,
  WARNING_CODE.effortMayFillOutputCap,
  WARNING_CODE.contextWindowClamped,
  WARNING_CODE.toolResultErrorDropped,
  WARNING_CODE.reasoningDroppedForPrefill,
  WARNING_CODE.prefillReasoningDropped,
  WARNING_CODE.prefillSuppressedByTools,
  WARNING_CODE.tailPrefillSuppressedByTools,
  WARNING_CODE.prefillContinuationLost,
  WARNING_CODE.toolChoiceDowngraded,
  WARNING_CODE.toolsWithheldByRoute,
  WARNING_CODE.carryReasoningDowngraded,
  WARNING_CODE.cacheControlAdjusted,
  WARNING_CODE.pinnedRouteFellBack,
  WARNING_CODE.toolCallCutByOutputCap,
  WARNING_CODE.rowReattachSkipped,
  WARNING_CODE.historyReshapedForRoleFloor,
  PROVIDER_COMPATIBILITY_MODE,
] as const;
type ProviderAdjustmentKind = (typeof PROVIDER_ADJUSTMENT_KINDS)[number];

/** The PAYLOAD half of a `warning` bus event — the shape a client's copy mapper dispatches on.
 *  `settings_adjusted` ALWAYS carries its `adjustment`; every other code carries none, and `tsc` enforces
 *  both directions.
 *
 *  DECLARED, not derived, and the two arms below are spelled a second time on the bus union — deliberately,
 *  against this repo's own no-doubling instinct, because BOTH readers have a hard constraint:
 *    • biome's type service cannot see through a distributive-conditional `Omit` of the bus union: every
 *      `case` of the client's copy switch reads `noUnnecessaryConditions` (off in `tooling/src/biome-config/policy.config.ts`) "unreachable"
 *      while tsc is fine (the cross-module-union family — declare the type, never re-derive it).
 *    • the bus union must stay a set of PLAIN OBJECT LITERALS: `index.test-d.ts` walks its members' keys
 *      with a mapped type, and an intersection or a conditional arm hides keys from that walk (a false
 *      clean on the D16 anchor allowlist), while `bus-payload-allowlist` refuses an unmodelled shape kind.
 *  The doubling is therefore ENFORCED rather than trusted: `index.test-d.ts` pins that the bus's `warning`
 *  members and this type are the same set, so a field added to one and not the other fails `tsc`. */
export type ChatWarning =
  | { code: PlainChatWarningCode }
  | ChatSettingsAdjustedWarning
  | ChatImageFeatureDroppedWarning
  | ChatOwnServerFeaturesIgnoredWarning
  | ChatRegexNotAppliedWarning
  | ChatRegexNotAppliedOverflowWarning;

/** The own-server arm on its own, named for the same reason as {@link ChatSettingsAdjustedWarning}. `features` is
 *  every feature the turn dropped, never empty. */
export interface ChatOwnServerFeaturesIgnoredWarning {
  code: typeof OWN_SERVER_FEATURES_IGNORED_CODE;
  features: OwnServerFeature[];
}

/** The image arm on its own, named for the same reason as {@link ChatSettingsAdjustedWarning}. Each field is present
 *  when the wire dropped it, and carries the value the picture asked for; neither is present when the drop came through the
 *  chat turn's runner, which reports the value as text only. */
export interface ChatImageFeatureDroppedWarning {
  code: typeof IMAGE_FEATURE_DROPPED_CODE;
  aspectRatio?: ImageAspectRatio | undefined;
  seed?: number | undefined;
}

/** The regex arm on its own, named for the same reason as {@link ChatSettingsAdjustedWarning}. One warning per
 *  script and cause per turn or edit; `pass` is where it was first seen. */
export interface ChatRegexNotAppliedWarning {
  code: typeof REGEX_SCRIPT_NOT_APPLIED_CODE;
  scriptId: RegexScriptId;
  cause: RegexNotAppliedCause;
  pass: RegexServerPass;
}

/** The overflow arm on its own, named for the same reason. `count` is a positive integer: the distinct
 *  script-and-cause notices the turn or edit left unnamed. */
export interface ChatRegexNotAppliedOverflowWarning {
  code: typeof REGEX_NOT_APPLIED_OVERFLOW_CODE;
  count: number;
}

/** The detail-bearing arm on its own — a NAMED type rather than an `Extract<ChatWarning, …>` at each reader,
 *  for the same measured reason the code tuple is split: biome does not evaluate a conditional type, so a copy
 *  mapper whose parameter is an `Extract<>` has every arm of its `adjustment` switch called unreachable. */
export interface ChatSettingsAdjustedWarning {
  code: "settings_adjusted";
  adjustment: ProviderAdjustmentKind;
  knob?: AdjustedKnob | undefined;
  appliedBudget?: number | undefined;
  appliedEffort?: EffortLevel | undefined;
  /** The context window that ran and the Max context the preset asked for, in tokens (`context_window_clamped`). */
  appliedWindow?: number | undefined;
  askedWindow?: number | undefined;
  /** The sampler value that rode in place of the preset's (`sampling_knob_clamped`). */
  appliedValue?: number | undefined;
  /** A list setting that partly rode (`sampling_knob_dropped`): how many entries were dropped, and how many sent. */
  droppedCount?: number | undefined;
  sentCount?: number | undefined;
  /** Why banned phrases did not ride, when the user can act on it: a closed union, never the phrases. */
  cause?: KnobDropCause | undefined;
  /** The library list that held a ban skipped as a name in the room (`name-in-room`), by id: the host's client names it. */
  wordListId?: WordListId | undefined;
  /** Where the response prefill the tools stood down was written (`tail_prefill_suppressed_by_tools`): the host's door. */
  prefillHome?: PrefillHome | undefined;
  /** The route `auto` would have sent a pinned turn on (`pinned_route_fell_back`, `tools_withheld_by_route`). */
  autoApi?: ChatApi | undefined;
  /** The setting a `sampling_knob_conflict` kept, beside the `knob` it dropped. */
  keptKnob?: AdjustedKnob | undefined;
}

// The turn kinds a lifecycle bus event reports. One home (no inline re-spell across the three members).
const TURN_INTENTS = ["send", "swipe", "continue", "generate", "impersonate"] as const;
export type TurnIntent = (typeof TURN_INTENTS)[number];

/** Why a turn aborted. `shutdown` is the server closing under the turn: no member asked for it to end. */
export const TURN_ABORT_REASONS = ["user", "error", "stale", "shutdown"] as const;
export type TurnAbortReason = (typeof TURN_ABORT_REASONS)[number];

// The pre-provider `{{memory}}` recall phase the header brain-icon reflects (the `memoryRecall` bus member).
//  `"recalling"` is stamped the instant recall begins for a turn (memory on) — the embed → cosine → CSLS →
//  optional rerank window that runs BEFORE the provider streams, so it doubles as the "is my request hanging?"
//  tell; `"recalled"` carries the surfaced count once that window closes. Memory OFF emits neither (the icon
//  stays idle — an absent event, never a lying "recalled 0"). `"downloading"` replaces `"recalling"` while recall waits
//  out the first download of a built-in model it runs on. One vocabulary; each event arm pairs its phase with the count witness.
const MEMORY_RECALL_PHASES = ["recalling", "downloading", "recalled"] as const;
export type MemoryRecallPhase = (typeof MEMORY_RECALL_PHASES)[number];

// What the pending row says the provider is doing before the first token (the `providerWait` bus member). `"waiting"`
//  is stamped when a dispatched request has answered nothing for a short while, so a large local model still loading
//  reads as a wait rather than a hang. `"compacting"`, `"retrying"` and `"rateLimited"` are the runner's own reports of
//  why nothing has come back: it is compacting the context, retrying a failed request, or held by the provider's rate
//  limit. `"started"` follows on the first chunk after any of them. A fast provider emits none.
const PROVIDER_WAIT_PHASES = ["waiting", "compacting", "retrying", "rateLimited", "started"] as const;
export type ProviderWaitPhase = (typeof PROVIDER_WAIT_PHASES)[number];
/** A phase that holds the pending row's note: every phase but the one that ends it. */
export type ProviderStatusPhase = Exclude<ProviderWaitPhase, "started">;

/** The `DomainOperationError.code` a lock-loss / cancel / fault turn abort surfaces to an AWAITING caller —
 *  the wire-vocabulary home the client keys on off a tRPC error's `data.reason` (the seat-refusal precedent:
 *  reason codes live ONCE in contracts, and the server's `CHAT_OP_CODES` derives this literal). A turn that
 *  dies to a stale lock rejects the awaited verb with this code; the client suppresses its generic
 *  "couldn't send" toast for it so the honest bus notice (`turnAbortNotice`) is the single stale surface. */
export const TURN_ABORTED_OP_CODE = "aborted" as const;

/** The `DomainOperationError.code` a turn requested while the per-chat lock is HELD surfaces to the caller —
 *  the same wire-vocabulary home, for the same reason as the twin above: the client keys on `data.reason`,
 *  never on message text, and the server's `CHAT_OP_CODES.locked` derives this literal. The refusal is total
 *  (no turn ran, nothing was written), and it is the ONE turn error whose cause the user can act on — so the
 *  client maps it to honest copy naming the other turn instead of its generic "couldn't swipe" toast
 *  (`packages/client/src/lib/turn-abort-notice.ts`). */
export const TURN_LOCKED_OP_CODE = "locked" as const;

/** The `DomainOperationError.code` a turn surfaces when it meets its room being removed (a husk reap holds the
 *  room closed for its delete): the same wire-vocabulary home as `locked`, so the client can tell "the chat is
 *  going away" from "another reply is generating". Nothing was written, and the room will not come back. */
export const TURN_ROOM_CLOSING_OP_CODE = "room_closing" as const;

/** The `DomainOperationError.code` a turn surfaces when the room's host is outside its consent set (disabled, or
 *  gone from the room). Only a caller who holds a present seat reads it; everyone else reads the leak-free not
 *  found. It names no account state: a member is told the host is unavailable, never why. */
export const TURN_HOST_UNAVAILABLE_OP_CODE = "host_unavailable" as const;

/** The `DomainOperationError.code` of a turn a registered prompt transform ended on purpose, before the provider call. The
 *  server's `CHAT_OP_CODES.promptTransformAborted` derives this literal; the message names the transform and carries its reason. */
export const PROMPT_TRANSFORM_ABORTED_OP_CODE = "prompt_transform_aborted" as const;

/** The `DomainOperationError.code` of a turn whose generation ended with no prose. The server's
 *  `CHAT_OP_CODES.emptyGeneration` derives this literal. Its `detail.cause` is one of {@link EMPTY_GENERATION_CAUSE}, so a
 *  client names the cause, and the setting that fixes it, without reading the message. */
export const EMPTY_GENERATION_OP_CODE = "empty_generation" as const;

/** Why a generation ended with no prose: the model spent its whole output limit before writing any (on a reasoning wire
 *  the limit covers its thinking too), it answered with tool calls only, or it returned nothing. */
export const EMPTY_GENERATION_CAUSE = { outputLimit: "output_limit", toolCalls: "tool_calls", noText: "no_text" } as const;

/** The `data.reason` prefix every provider failure rides on a tRPC error, followed by the provider's failure kind
 *  (`provider_auth_failed`). The server's error mapping spells the reason from this constant. */
export const PROVIDER_FAILURE_REASON_PREFIX = "provider_";

/** A provider failure's `data.reason`: the prefix and one of `@orb/inference`'s failure kinds, which contracts cannot
 *  import (it sits below inference). */
export type ProviderFailureReason = `${typeof PROVIDER_FAILURE_REASON_PREFIX}${string}`;

/** The `data.detail` key a `provider_rate_limit` failure states its reset moment under, in epoch milliseconds. Present
 *  only when the provider reported when the limit lifts. */
export const RATE_LIMIT_RESETS_AT_DETAIL_KEY = "resetsAt";

/** The provider failure of a turn no route of the connection composes: its `data.detail` states the turn
 *  (`uncomposableDetail` in `@orb/contracts/inference`), and the host's client words it from there. */
export const UNCOMPOSABLE_FAILURE_REASON = "provider_uncomposable" satisfies ProviderFailureReason;

/** The provider failures the connection's owner fixes under Connections: a rejected key, the account's balance, a
 *  model the provider does not serve, or a turn no route of the connection composes. A failed reply offers that door for
 *  these alone. Each member must name one of those failure kinds. */
export const CONNECTION_FIXABLE_FAILURE_REASONS = [
  "provider_auth_failed",
  "provider_billing",
  "provider_model_unavailable",
  UNCOMPOSABLE_FAILURE_REASON,
] as const satisfies readonly ProviderFailureReason[];

/** The `DomainOperationError.code` `chat.setUserMacroValues` refuses an off-vocabulary select pick with
 * — the same wire-vocabulary home as the two twins above, for the same reason: the picks pane keys
 *  on `data.reason` rather than on message text, and the server's `CHAT_OP_CODES.unknownMacroPick` derives
 *  this literal. The refusal is total (the flush is a whole-column write, so nothing was stored) and it is
 *  ACTIONABLE — the knob the user just moved names a value its preset no longer declares — so the pane
 *  renders it beside that control instead of letting it read as a server fault. */
export const USER_MACRO_UNKNOWN_PICK_OP_CODE = "unknown_macro_pick" as const;

/** The `DomainOperationError.code` a host-only chat verb refuses a member with; the server's `CHAT_OP_CODES.notHost`
 *  derives this literal. A surface that offered a host control to a viewer who is no longer host keys on it. */
export const CHAT_NOT_HOST_OP_CODE = "not_host" as const;

/** The `DomainOperationError.code` a member's picture or prompt preview of a seated character refuses with while the
 *  host's member-pictures switch (`ChatMetadata.memberCharacterPictures`) is off. The server's
 *  `CHAT_OP_CODES.memberCharacterPicturesOff` derives this literal, and the imagine dialog names the switch on it. */
export const MEMBER_CHARACTER_PICTURES_OFF_OP_CODE = "member_character_pictures_off" as const;

// ── Turn origin — who/what started a turn + its cascade depth ──
// TURN-PATH STATE, never a bus-event field: the D19/D50 allowlist forbids attribution on the public bus, so
// this rides the committed reply SLOT (`messages.initiator`/`.automationDepth`) and is read back by the ONE
// narrow `getTurnOrigin` op — the automation cascade guard's depth source. Human turns are born
// `"human"`/depth 0 (the column defaults); a NON-HUMAN `requestTurn` stamps its initiator + the parent
// depth + 1. `"automation"` = an automation rule's `trigger_turn` arm; `"plugin"` = a Tier-2 plugin membrane
// host-fn's turn.trigger (both funded by + consent-gated on the responsible human, depth-capped). `"import"` =
// a slot the bulk-import seam wrote (a user's imported history, the seeded example rooms): nobody typed it in
// this app, so the viewer's "where you left off" reads skip it, and no turn is ever requested with it. The cascade
// guard treats every non-`"human"` initiator identically (depth is the lever, not the label). A new initiator
// fails `tsc` at the `messages.initiator` CHECK derive until the enum learns it.
export const TURN_INITIATORS = ["human", "automation", "plugin", "import"] as const;
export type TurnInitiator = (typeof TURN_INITIATORS)[number];

/** The hard cascade-depth cap — nothing fires at `automationDepth >= cap`, opt-in or
 *  not, and a `requestTurn` may not stamp a reply DEEPER than it. ONE home for the magic bound: the automation
 *  dispatch gate reads it (the READ side) and chat's `requestTurn` self-refuses `> cap` (the WRITE-side belt for
 *  the plugin path, which has no dispatch gate above it). Homed in `contracts/chat` beside `TurnOrigin` because
 *  it is turn-origin-depth vocabulary shared by two domains that cannot import each other (chat ↮ automation). */
export const AUTOMATION_DEPTH_HARD_CAP = 3;

/** A turn's origin classification — the metadata automation rules gate on (the cascade guard's depth counter).
 *  Read back through `getTurnOrigin`; stamped on the reply slot at commit. */
export interface TurnOrigin {
  /** 0 for a human turn; parentDepth + 1 for an automation-triggered turn (hard cap 3). */
  readonly automationDepth: number;
}

// ── The D50 PromptTransform seam ──
// The ONE synchronous hook onto the turn pipeline: an ordered, bounded transform over a turn's draft text,
// applied at exactly TWO fixed points (never anywhere else). Automation's `transform_draft` arm and the
// plugin host are its only two REGISTRARS; chat owns the pipeline points + the deadline/skip discipline.
// D50's ruling: ST's mutable-prompt interceptor cluster is NEVER a bus effect — by the time a bus subscriber
// runs, the prompt has shipped; a synchronous transform is this ordered step instead.
export const PROMPT_TRANSFORM_POINTS = [
  // SEND, after the macro pass, before USER_INPUT regex (the author-side transform order — D51).
  "user_input",
  // End of BUILD, over the DYNAMIC half only — the static (cache-stable) half is untransformable (the
  // per-turn-cache-bill argument); a rule wanting static content uses `insert_world_info_entry` instead.
  "assembled_dynamic",
] as const;
export type PromptTransformPoint = (typeof PROMPT_TRANSFORM_POINTS)[number];

/** The read-only env a transform sees. `vars` is a snapshot of the chat's runtime fold cache — mutation goes
 *  through actions (`set_variable`), NEVER a transform (a transform only rewrites the draft it's handed).
 *  `automationDepth` is the cascade depth of the turn the transform runs in (0 for a human turn): a plugin transform's
 *  guest call runs at it, so what the guest writes stamps one deeper. It never reaches a guest as a field. */
export interface PromptTransformEnv {
  readonly chatId: ChatId;
  readonly vars: Record<string, string>;
  readonly automationDepth: number;
}

/** The maximum length of a transform's ABORT reason — the string a refused turn tells its author. Capped
 *  because it is untrusted text (a guest writes it) that reaches a refusal surface. */
export const PROMPT_TRANSFORM_ABORT_REASON_MAX = 200;

// A transform's deliberate ABORT of the generation. It is NOT the D53 skip:
//  a skip means "this transform did not run, keep the draft"; an abort means "this transform ran and says
//  the turn must not happen". The two are different outcomes and the shape makes them un-confusable — a
//  timeout can never be mistaken for a refusal, and a transform can never abort by returning nothing.
interface PromptTransformAbort {
  /** The author-facing reason, capped at {@link PROMPT_TRANSFORM_ABORT_REASON_MAX}. */
  readonly abort: string;
}

/** What ONE transform's `apply` may answer: the rewritten draft, or an abort. */
export type PromptTransformOutcome = string | PromptTransformAbort;

/** Who registered a transform: the name the person it stops is told, and the account that owns it. Only that owner reads
 *  the name and the reason of a refusal; anyone else in the room reads that the room's transform stopped the turn
 *  (`promptTransformRefusalSentence`). */
export interface PromptTransformSource {
  readonly name: string;
  readonly ownerId: UserId;
}

/** What the REGISTRY's fold answers for a whole point — the transformed text, or the first abort with the
 *  transform that raised it (the fold stops there; later transforms never see an aborted turn). The transform's
 *  process-local id stays on the registry's abort log line and never reaches the result or the wire. */
export type PromptTransformResult =
  | { readonly aborted: false; readonly text: string }
  | { readonly aborted: true; readonly source: PromptTransformSource; readonly reason: string };

/** The abort reason a caller gives a guest invocation it stopped waiting for after logging the overrun itself, so
 *  the invocation's late rejection still counts a crash but is not logged a second time. */
export const DEADLINE_ABORT_REASON = "deadline-reported";

/** An ordered, bounded, synchronous-per-call transform over a turn's draft text. Registered at
 *  `entry/compose` into the pipeline's transform list; applied in ascending `order` (automation registers
 *  0–999, plugins 1000+ — host policy wraps guest). Each `apply` is deadline-bounded by the CALLER (250 ms);
 *  a timeout or throw SKIPS it (draft unchanged) + emits a `prompt_transform_skipped` warning (D53). A
 *  transform that instead returns a {@link PromptTransformAbort} REFUSES the generation — the deliberate
 *  outcome, distinct from the skip in both shape and consequence. `Signal` is the runtime's abort type, which this
 *  isomorphic package cannot name: the registry aborts it at the deadline, and the server binds `AbortSignal`. */
export interface PromptTransform<Signal> {
  /** The registry's key and the log line's name for this transform. It carries internal counters and a plugin's slug,
   *  so no person is ever shown it. */
  readonly id: string;
  readonly source: PromptTransformSource;
  readonly point: PromptTransformPoint;
  readonly order: number;
  readonly apply: (draft: string, env: PromptTransformEnv, signal: Signal) => Promise<PromptTransformOutcome>;
  /** The transform logs its own thrown failures, so the registry's skip warning does not repeat a throw. */
  readonly logsOwnFailures?: true;
}

/** The entity kinds whose OWNER-PLANE edits reach a room's member-visible projections (the entity→room
 *  member-freshness bridge). ONE axis, keyed on
 *  by three places that must never disagree: the `roomEntityChanged` member below, the composition root's
 *  `ROOM_REACH` resolver table (`entry/compose/room-reach.ts` — a `satisfies Record<RoomEntityKind, …>`, so
 *  a new kind cannot ship unresolved), and the client's `BUS_FILTERS.roomEntityChanged` Record. Presets are
 *  deliberately ABSENT (owner word): members never fetch a preset — the server assembles per turn.
 *
 *  `regex` is a member (the prerequisite of the Regex section). It is the one kind whose
 *  fan is raised DIRECTLY by a verb rather than resolved from an entity id: a host's `attachToChat` /
 *  `detachFromChat` / chat-arm `applyScopeOrder` already knows its `chatId`, and the member-visible
 *  consequence is in THAT room. Before it, those three verbs emitted a `regexChanged` USER event only — the
 *  host's own devices repainted and every other member of the room kept a stale rack until they reloaded. The
 *  reach table's `regex` resolver serves the OTHER half (a library row's `enabled`/name changing under every
 *  room that attaches it), which is the same staleness one plane up.
 *
 *  `databank` is a member: a chat rack has both inputs, so it takes BOTH `regex` shapes,
 *  because the per-chat document rack has both inputs: the ROOM's own junction moved (`attachToChat` /
 *  `detachFromChat` — the verb already holds the `chatId`), or a LIBRARY row / a non-chat D85 scope junction
 *  moved under every room that credits it (`rename`, the character- and global-scope attach/detach, and a
 *  document DELETE, whose junctions cascade and therefore needs the pre-write capture). Before it, all of
 *  those emitted a per-person `databankChanged` only: the host's own devices repainted and every co-member's
 *  rack stayed pre-attach until an unrelated `chatUpdated` happened to land. */
export const ROOM_ENTITY_KINDS = ["character", "persona", "world-info", "regex", "databank"] as const;
export type RoomEntityKind = (typeof ROOM_ENTITY_KINDS)[number];

/** The chat bus union — the room-public event stream (the `chat` ROOM fans these out; the durable log
 *  replays them). It EMBEDS `WiBusEvent` (`#world-info`) so the WI domain emits without importing chat.
 *
 *  BUS-PAYLOAD ALLOWLIST: every member is a closed object literal of branded ids, enum
 *  literals, plain scalars, and `MessageView` — there is NO `unknown`/`Record`/index field. Credentials /
 *  secrets / baseUrls are therefore TYPE-LEVEL UNREPRESENTABLE: a producer cannot place an `apiKey` into a
 *  bus event because no member declares a field to carry it. (The `.contract.test` pins this.) No member
 *  carries a caller id — turn attribution lives on the turn path (`triggeredBy`/`runAsUserId`), never the
 *  public bus (D19). */
export type ChatBusEvent =
  // `slotSeq` = the `messages.seq` of the canon slot these tokens are being streamed INTO — the D16
  // classification anchor that makes a raw-text delta decidable by `substrate/auth::isBelowHistoryFloor`
  // exactly like a `view`-carrying member (a delta below a caller's join floor is withheld; one at/above it
  // streams). Without it every delta was unclassifiable and had to be withheld from EVERY clamped member,
  // which killed token streaming for every `from-join` member in a room with prior canon (back when
  // `from-join` was the column DEFAULT — it now costs only host-restricted members, and is still wrong:
  // streaming is the product). Stamped by the ONE emit site (`domain/chat/engine/engine.ts`, the turn pipeline's
  // `onDelta`) from the target it already resolved: the loaded slot's own `seq` for swipe/continue, the
  // allocated tail seq (`maxSeq + 1`) for a new slot. NEVER client-supplied, never defaulted; on the
  // new-slot seq-race retry the real row lands at a HIGHER seq than announced, which errs toward
  // withholding, never toward leaking.
  // `memberText` = the MEMBER PROJECTION of this tick's `text` bytes, STAMPED AT THE PRODUCER
  // (`domain/chat/bus::createChatBus`, via `substrate/member-visibility::createMemberDeltaStamper`).
  // WHY IT LIVES ON THE EVENT: the hidden-span scrub is STATEFUL across a slot's whole delta stream (a
  // `<lie …/>` opener is withheld until its `/>` arrives) and VIEWER-INDEPENDENT (every non-host member is
  // owed identical bytes). Holding that state per-SUBSCRIBER was a leak: a subscription that starts — or
  // RESUMES — while a span is open cold-starts mid-tag, finds no `<` in `1234"/> …`, calls the whole tail
  // safe, and hands the member the secret's last bytes (and the withheld open makes the ghost visibly
  // stall, which tells the member exactly when to reconnect). So the state lives ONCE, on the write side,
  // warm from the slot's first byte; every read seam (the live fan-out, the durable replay, a future room
  // source) is then a STATELESS field read that cannot cold-start.
  //   • `undefined` ⇒ NOT stamped ⇒ a member receives NOTHING for this tick. FAIL-CLOSED by construction: a
  //     producer that bypasses the bus can only under-deliver, never leak.
  //   • `null`      ⇒ stamped and byte-identical to `delta.text` (the overwhelming majority of ticks) — the
  //     durable row and the host's wire carry a marker instead of a second copy of every token.
  //   • a string    ⇒ exactly the bytes a member may see this tick; `""` ⇒ withhold the whole row.
  // It is free text, but never UNANCHORED free text: it rides the same member as `slotSeq`, so the D16
  // clamp (`substrate/auth::isBelowHistoryFloor`) covers it exactly as it covers `delta`.
  | { type: "delta"; chatId: ChatId; turnId: ChatTurnId; slotSeq: number; delta: ChatDeltaEvent; memberText?: string | null }
  // ── Canon mutations (view = the no-refetch carrier; absent only if the row raced a delete) ──
  // `turnId` is the generating turn, absent on a row no turn wrote.
  | { type: "messageCommitted"; chatId: ChatId; messageId: MessageId; view?: MessageView; turnId?: ChatTurnId }
  | { type: "messageEdited"; chatId: ChatId; messageId: MessageId; view?: MessageView }
  // A slot's `excludedFromPrompt` flag flipped (hidden from assembly / restored) — a pure slot-flag change,
  // no content edit; the fresh view carries the flag (the dedicated carrier, not `messageEdited`).
  // `messageHidden`, `messagesDeleted` and `chatUpdated` are automation triggers, so each carries the cascade
  // depth of the ACT (0 = a human act; a rule's own write stamps its child depth). The slot's own depth is not
  // the act's: a rule that hides or deletes must not re-enter its peers as a depth-0 human act.
  | { type: "messageHidden"; chatId: ChatId; messageId: MessageId; view?: MessageView; automationDepth: number }
  | { type: "variantSelected"; chatId: ChatId; messageId: MessageId; view?: MessageView }
  | { type: "messagesDeleted"; chatId: ChatId; messageIds: MessageId[]; automationDepth: number }
  | { type: "messagesReordered"; chatId: ChatId }
  | { type: "reasoningEdited"; chatId: ChatId; messageId: MessageId; view?: MessageView }
  | { type: "reasoningCleared"; chatId: ChatId; messageId: MessageId; view?: MessageView }
  | { type: "reasoningStreamDone"; chatId: ChatId }
  // ── Turn lifecycle (the extensibility seam) ─────────────────────────────────
  // Emitted the instant a turn is ACCEPTED — before arbitration, before the engine's `turnStarted`. It exists
  // so the client can open its turn slot (→ render Stop) during a hung smart arbitration, which runs BEFORE
  // `turnStarted` and would otherwise leave the user with no Stop affordance at all. Carries no speaker: the group
  // arbitration that picks the speaker has not run yet, so `speakerCharacterId` is null on accept and the
  // later `turnStarted` re-opens the slot with the resolved speaker. An auxiliary turn (swipe / continue /
  // generate) accepts for the same reason at a different wall: its `turnStarted` lands only after the
  // room/connection resolve, the context assembly and MEMORY RECALL (unbounded), and without it the reader
  // sees the OLD variant with no feedback. `targetMessageId` is the ghost-slot a
  // swipe/continue rerolls/extends (null for a fresh reply) — the client renders its ghost over that message.
  //
  // Every acceptance is TOTAL-RESOLVED — a `turnAccepted` slot never strands open. The arbitration path emits
  // `turnStarted`→`turnCompleted`/`turnAborted` on the speaking path, `turnAborted` on a cancelled
  // arbitration, and `turnCompleted`(messageId:null) when arbitration yields no eligible speaker; an auxiliary
  // turn emits `turnAborted` when its resolve/validation throws; and for EVERY accepted turn the engine's
  // PRE-START refusals (lock contention · consent · budget · a missing persist target) emit `turnAborted` too
  // (`TurnPrep.acceptedTurnId` — the engine is the only party that knows `turnStarted` never fired).
  //
  // `turnId` NAMES THE TURN. Turns are not sequential per chat: a `generate` runs beside a locked send, and a send
  // refused by the lock still accepts, commits its user row and aborts while the first turn streams. Every member
  // of a turn's lifecycle carries the id its acceptance minted, so a terminal closes that turn and no other. A
  // round's speakers share their acceptance's id, one after another.
  | {
      type: "turnAccepted";
      chatId: ChatId;
      turnId: ChatTurnId;
      intent: TurnIntent;
      /** Null on accept — the group arbitration that resolves the speaker has not run yet; `turnStarted`
       *  carries the resolved speaker once it does. */
      speakerCharacterId: CharacterId | null;
      /** For a swipe/continue, the message this turn rerolls/extends (the ghost-slot id). Null otherwise. */
      targetMessageId: MessageId | null;
    }
  | {
      type: "turnStarted";
      chatId: ChatId;
      turnId: ChatTurnId;
      intent: TurnIntent;
      api: ChatApi | null;
      /** The provider REGISTRY id the turn resolved to — the source axis is retired. */
      provider: ProviderId;
      model: string;
      /** The roster character speaking this turn (group "whose turn is it" automation; ST GROUP_MEMBER_DRAFTED).
       *  Null for a single-character chat or a non-character turn. */
      speakerCharacterId: CharacterId | null;
      /** For swipe/continue, the message this turn rerolls/extends (the ghost-slot id). Null otherwise. */
      targetMessageId: MessageId | null;
    }
  | { type: "turnCompleted"; chatId: ChatId; turnId: ChatTurnId; intent: TurnIntent; messageId: MessageId | null }
  // An aborted turn commits NO reply slot, so its cascade depth cannot be read back
  // through `getTurnOrigin` (there is no message to read). It therefore rides HERE as a plain scalar so the
  // automation fact-resolver can gate the cascade: an aborted automation turn (depth ≥ 1) must NOT re-trigger
  // non-opted `turnAborted` rules — a "retry on failure" rule at depth 0 self-loops otherwise. This is turn-
  // path DEPTH, not attribution: no caller id, no secret (the allowlist bans those, not a counter). 0 = a
  // human-plane turn (the `TurnPrep.automationDepth` default).
  | { type: "turnAborted"; chatId: ChatId; turnId: ChatTurnId; intent: TurnIntent; reason: TurnAbortReason; automationDepth: number }
  // ── Pre-provider MEMORY RECALL phase (the header brain-icon's live feed) ──────────────
  // The one signal that surfaces the `{{memory}}` recall WINDOW to a viewer: `phase:"recalling"` the instant
  // recall starts for a turn (memory on), `phase:"recalled"` with the surfaced `count` once it closes. Stamped
  // at the SINGLE recall convergence (`domain/chat/memory/recall/recall.ts::finish` + its start), so both the
  // round-level and the per-speaker witnessed recall feed it with no second emit site. Memory OFF emits
  // NEITHER — an absent event is the idle icon, never a lying "recalled 0". Allowlist-clean:
  // a branded id, an enum phase, and a plain-scalar count — it carries NO digest content or scores (that detail
  // is host-only and stays off the room-public bus; the header popover reads it from the host-gated assembly
  // preview). LIVE-ONLY (see LIVE_ONLY_CHAT_EVENT_TYPES): the phase is EPHEMERAL per-turn state — replaying a
  // stale "recalling" from a prior subscription would be a lie, and there is nothing to persist.
  // `count` is null on `"recalling"` (not known yet) and the surfaced block count on `"recalled"`.
  | { type: "memoryRecall"; chatId: ChatId; phase: "recalling"; count: null }
  | { type: "memoryRecall"; chatId: ChatId; phase: "downloading"; count: null }
  | { type: "memoryRecall"; chatId: ChatId; phase: "recalled"; count: number }
  // ── The provider's FIRST-TOKEN WAIT (the pending row's live feed) ──────────────
  // A turn's request reached the provider and nothing has come back past a short delay: the pending row says the
  // provider is starting. It is a phase, never a deadline: the idle window alone ends a stalled request, so a large
  // local model's cold start keeps its turn. Stamped at the ONE dispatch seam (`domain/chat/engine/provider-wait.ts`),
  // at most once per phase per turn. LIVE-ONLY by SEMANTICS, like `memoryRecall`: replaying a stale "waiting" would
  // be a lie, and the turn's own first token or terminal ends the state on every device that saw it.
  | { type: "providerWait"; chatId: ChatId; turnId: ChatTurnId; phase: ProviderWaitPhase }
  // ── Turn warning (domain-originated; e.g. image parts dropped for a non-vision model, D45) ──
  //    TWO ARMS, and the split is the enforcer: `settings_adjusted` is the only code whose notice
  //    cannot be written from the code alone, so it is the only arm that carries detail — and it carries it
  //    REQUIRED, so an emit site cannot ship the carrier without saying what the provider actually did.
  //    Every field is an enum literal or a plain number: no structured carrier (the D16 anchor allowlist
  //    admits only `view`/`delta`) and no raw string (the two anchored free-text keys are spoken for), so
  //    both `index.test-d.ts` pins hold BY CONSTRUCTION rather than by exemption.
  | { type: "warning"; chatId: ChatId; code: PlainChatWarningCode }
  | {
      type: "warning";
      chatId: ChatId;
      code: "settings_adjusted";
      /** WHICH degradation class — the dispatch axis the client's copy switch is total over. */
      adjustment: ProviderAdjustmentKind;
      /** The setting a `sampling_knob_dropped` names; absent on every class that names itself. */
      knob?: AdjustedKnob | undefined;
      /** The reasoning budget, IN TOKENS, that actually ran (`reasoning_budget_clamped`). Named
       *  `appliedBudget` rather than `appliedTokens` deliberately: the bus payload type test
       *  (`tests/contracts/events/bus-payload-safety.test-d.ts`) reads `token` as a credential word, and it is right to — a name is the honest fix here, never a
       *  sanctioned-field row for a field that only looks like auth by accident. */
      appliedBudget?: number | undefined;
      /** The reasoning effort that actually ran (`reasoning_mandatory_clamp`). */
      appliedEffort?: EffortLevel | undefined;
      /** The context window, in tokens, that ran, and the Max context the preset asked for (`context_window_clamped`). */
      appliedWindow?: number | undefined;
      askedWindow?: number | undefined;
      /** The sampler value that rode in place of the preset's (`sampling_knob_clamped`). */
      appliedValue?: number | undefined;
      /** A list setting that partly rode: the entries dropped and the entries sent. Counts, never the entries: they
       *  are the host's preset text and this bus is the room's. */
      droppedCount?: number | undefined;
      sentCount?: number | undefined;
      /** Why banned phrases did not ride, when the user can act on it: a closed union, never the phrases. */
      cause?: KnobDropCause | undefined;
      /** The library list that held a ban skipped as a name in the room: an id, never the list's name, which is the
       *  host's free text. The host's client names it from its own library; a member's names nothing. */
      wordListId?: WordListId | undefined;
      /** Where the response prefill the tools stood down was written: an enum literal, never the section's key. */
      prefillHome?: PrefillHome | undefined;
      /** The route `auto` would have sent a pinned turn on (`pinned_route_fell_back`, `tools_withheld_by_route`): an enum
       *  literal, never a URL. */
      autoApi?: ChatApi | undefined;
      /** The setting a `sampling_knob_conflict` kept, beside the `knob` it dropped. */
      keptKnob?: AdjustedKnob | undefined;
    }
  | { type: "warning"; chatId: ChatId; code: "image_feature_dropped"; aspectRatio?: ImageAspectRatio | undefined; seed?: number | undefined }
  // Enum literals only. Optional HERE alone: a durable row stored before the list rode has none, so the wire shape says
  // so, and the client's reducer reads an absent list as every own-server feature before any notice sees it.
  | { type: "warning"; chatId: ChatId; code: "own_server_features_ignored"; features?: OwnServerFeature[] | undefined }
  // Host-only (see {@link REGEX_SCRIPT_NOT_APPLIED_CODE}): ids and enum literals, no name and no pattern text.
  | { type: "warning"; chatId: ChatId; code: "regex_script_not_applied"; scriptId: RegexScriptId; cause: RegexNotAppliedCause; pass: RegexServerPass }
  // Host-only (see {@link REGEX_NOT_APPLIED_OVERFLOW_CODE}): one count, nothing else.
  | { type: "warning"; chatId: ChatId; code: "regex_not_applied_overflow"; count: number }
  // ── World-info ACTIVATION (which entries FIRED during this turn's assembly — distinct from the
  //    attachment changes in WiBusEvent; ST WORLD_INFO_ACTIVATED — the "what lore fired" automation hook) ──
  //    `automationDepth` is the cascade depth of the GENERATING turn (the same plain scalar `turnAborted`
  //    carries, and for the same reason): the activation is emitted DURING assembly, BEFORE this turn's reply
  //    slot commits, so its depth cannot be read back through `getTurnOrigin` — there is no message yet. It
  //    rides HERE so the automation fact-resolver can bound the cascade: a turn-generating rule on this trigger
  //    (the reactToLoreActivation family) re-runs assembly and can RE-activate the same lore, a self-chain the
  //    depth cap must catch. 0 = a human-plane turn (the `TurnPrep.automationDepth` default). This is turn-path
  //    DEPTH, not attribution — no caller id, no secret (the allowlist bans those, not a counter).
  | { type: "worldInfoActivated"; chatId: ChatId; entryIds: WorldEntryId[]; automationDepth: number }
  | { type: "personaSwitched"; chatId: ChatId; from: PersonaId | null; to: PersonaId | null }
  // ── A message reaction was added or removed. CANON, not per-viewer: every member of the room sees the same
  //    reaction set, so a toggle by one member must reach every other member's open transcript — which is the
  //    whole reason this member exists rather than the writing tab reconciling alone.
  //    DURABLE (absent from `LIVE_ONLY_CHAT_EVENT_TYPES`): the reaction it announces is canon that survives
  //    the fan, so a device dark through the toggle must learn about it on replay like any other canon
  //    mutation — the `roomEntityChanged` live-only ECONOMY argument does not apply, because there is no
  //    attach synthesis that re-reads reactions. Emitted AFTER the durable write commits.
  //    NO VIEW CARRIER, deliberately: the pill row is a SEPARATE bounded room-scoped read the client indexes
  //    by `variantId` (`chat.listReactions`), not a field of `MessageView` — folding reactions into the view
  //    would put a join on every canon read and every bus carrier for an ornament most rows never carry.
  //    `emoji` + `added` ride the event so an automation predicate can say WHAT happened without a re-read.
  //    `emoji` is the CLOSED `ReactionEmoji` union, not a raw `string`: `index.test-d.ts` pins the only
  //    raw-string keys on this bus, and a string-literal union does not satisfy `string extends T`, so this
  //    member stays outside that pin BY CONSTRUCTION. No caller id (D19) — the REACTOR is a participant SEAT,
  //    which is room-public roster data, and the grouped re-read is what tells a client who reacted.
  | { type: "reactionsChanged"; chatId: ChatId; messageId: MessageId; variantId: MessageVariantId; emoji: ReactionEmoji; added: boolean }
  // ── World-info attachment changes (chat-surface only; embedded from #world-info) ──
  | WiBusEvent
  | { type: "chatCreated"; chatId: ChatId }
  // ── The room DIED. LIVE-ONLY (see LIVE_ONLY_CHAT_EVENT_TYPES), and it is the one member for which that
  //    lane is not an optimisation but the only correct shape: `chat_events.chat_id` FKs to `chats` with
  //    ON DELETE CASCADE, so a durable `chatDeleted` row either FK-fails (appended after the delete) or is
  //    cascaded away by the very delete it announces — no `chatDeleted` was EVER replayable. Being
  //    append-free is what lets both delete paths run the DELETE FIRST and fan only on `RETURNING` rows, so a
  //    raced reap cannot announce the death of a room that survived. The pump delivers this one GATE-FREE to
  //    every attached subscriber, because after the row is gone the member probe can only answer "not a member".
  | { type: "chatDeleted"; chatId: ChatId }
  // ── Chat session open (subscription-synthesized at participant stream-attach, like `historyTruncated`;
  //    per-viewer, NOT a canon mutation, never logged — the ST CHAT_CHANGED automation trigger: "on chat
  //    open, set POV / run setup") ──
  // `openTurnIds` is the room's turns in flight as of this attach, when the room stamps them. A device closes any
  // live slot outside the set: the process that ran that turn is gone, and no terminal will ever arrive.
  | { type: "chatOpened"; chatId: ChatId; openTurnIds?: readonly ChatTurnId[] }
  // ── Resume control (subscription-synthesized; never emitted by domain code, never logged) ──
  | { type: "historyTruncated"; chatId: ChatId }
  // ── Catch-all for low-payload chat-row changes (starred/archive/title/variables/injections/compact) ──
  | { type: "chatUpdated"; chatId: ChatId; automationDepth: number }
  // ── The entity→room member-freshness bridge. An OWNER-PLANE entity edit (a card, a persona,
  //    a lorebook) moved something this room's MEMBER-VISIBLE projections read, so every member re-READS
  //    through the already-clamped verbs. LIVE-ONLY (see LIVE_ONLY_CHAT_EVENT_TYPES): never appended to
  //    `chat_events`, so it is never replayed — the heal for a device that was dark is the attach synthesis
  //    (`chatOpened`, whose invalidate row is DERIVED over `ROOM_ENTITY_KINDS`: one arm per kind naming the
  //    member-visible room read a missed fan would strand, `client/src/data/invalidation-reads.ts`'s
  //    `ROOM_ENTITY_HEAL_FILTERS` — one arm per kind, never the member card alone).
  //    ID-FREE BY DESIGN: the entity's own id is deliberately absent. The client's filters key on the ROOM
  //    or on a whole path, never on the entity row, so an id would buy no narrower targeting and would add
  //    a leak surface — a room member would learn the id of an owner-plane row they may not read. `entity`
  //    is the dispatch axis: ONE member with an enum, never three members (design F-C).
  | { type: "roomEntityChanged"; chatId: ChatId; entity: RoomEntityKind };

/** Valid bus discriminators, derived from the union. The `satisfies Record<ChatBusEvent["type"], true>`
 *  makes `tsc` error if a member is added without a matching entry — keeping the replay guard exhaustive
 *  (the durable log is untyped JSON; corrupt/legacy rows are filtered against this set before re-emit).
 *
 *  ADDING A MEMBER IS A COUPLED-SITE CHANGE — the union + this map are the two `tsc` forces the rest, and
 *  the rest fail at RUNTIME or in a suite nobody associates with the change:
 *    • `packages/db/src/schema/chat.ts` — the `chat_events.type` CHECK constraint DERIVES from this map
 *      minus `LIVE_ONLY_CHAT_EVENT_TYPES`, so the live schema drifts from the committed baseline and
 *      `schema-baseline-parity` reds until the baseline is regenerated.
 *    • the client's central invalidation seam (`packages/client/src/data/invalidation.ts`) + the landing
 *      switch (`data/bus/apply-chat-bus-event.ts`) — a member with no filter row is a wire that reaches the
 *      device and refreshes nothing.
 *    • a server emit site, or the stream source's attach synthesis for `chatOpened` and `historyTruncated` — declared, never
 *      emitted, is dead wire (review holds this; no check claims it).
 *    • a DURABLE member needs its row in `DROPPED_APPEND_FANS` (below; `tsc` forces it), which decides whether a
 *      dropped append still fans live. */
export const CHAT_BUS_EVENT_TYPES = {
  delta: true,
  messageCommitted: true,
  messageEdited: true,
  messageHidden: true,
  variantSelected: true,
  messagesDeleted: true,
  messagesReordered: true,
  reasoningEdited: true,
  reasoningCleared: true,
  reasoningStreamDone: true,
  turnAccepted: true,
  turnStarted: true,
  turnCompleted: true,
  turnAborted: true,
  memoryRecall: true,
  providerWait: true,
  warning: true,
  worldInfoActivated: true,
  personaSwitched: true,
  reactionsChanged: true,
  wiBookAttached: true,
  wiBookDetached: true,
  wiEntryAttached: true,
  wiEntryDetached: true,
  wiEntryScopeChanged: true,
  chatCreated: true,
  chatDeleted: true,
  chatOpened: true,
  historyTruncated: true,
  chatUpdated: true,
  roomEntityChanged: true,
} satisfies Record<ChatBusEvent["type"], true>;

/** THE LIVE-ONLY LANE. These members are fanned on the room's live channel WITHOUT a
 *  `chat_events` append — they carry no canon and have nothing to replay, so paying a durable row per fan
 *  would pollute the log and cost an INSERT per seated room per edit.
 *
 *  The tuple is the lane's PHYSICS, not a note: `DurableChatBusEvent` subtracts these members, and both
 *  durable emit surfaces (`domain/chat/bus::emit`, `entry/compose/services::emitChatEvent`) narrow to it —
 *  so appending a live-only member is a COMPILE ERROR, not a review catch. The db CHECK derives from the
 *  same durable subset (`packages/db/src/schema/chat.ts`), so the column can never hold one either.
 *
 *  Consequence a member of this tuple accepts: no replay (a device dark through the fan never receives it —
 *  the heal is the attach synthesis). Its frame carries `seq: null`, which the client seq guard admits without
 *  moving its high-water mark.
 *
 *  THE MEMBERS JOIN FOR DIFFERENT REASONS, and each is stated so the next one is classified rather than
 *  guessed: `roomEntityChanged` is live-only as an ECONOMY (a durable row per seated room per card edit buys
 *  nothing — the heal is the attach synthesis, and it is DERIVED over `ROOM_ENTITY_KINDS` so it cannot fall
 *  behind the kinds this economy applies to); `chatDeleted` is live-only by PHYSICS (its log row cascades
 *  away with the very chat it announces, so it was never replayable at all), and being
 *  append-free is precisely what lets its two producers DELETE FIRST and fan only what `RETURNING` proves
 *  gone; `memoryRecall` is live-only by SEMANTICS — it is an EPHEMERAL per-turn phase feeding the
 *  header brain-icon, so replaying a stale "recalling" from a prior subscription would be a lie, and there is
 *  no state to persist (the icon idles from an absent event); `providerWait` joins for the same SEMANTICS, the
 *  pending row's per-turn wait phase. Only `roomEntityChanged` is quiet-coalescable
 *  (`transport/trpc/quiet-fanout.ts`): a room death is one terminal event per room, never a storm, and
 *  silencing it would strand an open room on a dead chat — and `memoryRecall` must NOT coalesce either, since
 *  its "recalling"→"recalled" transition IS the signal (its volume is already bounded: at most one pair per
 *  scoped speaker per turn), and `providerWait` must not coalesce for the same reason. */
export const LIVE_ONLY_CHAT_EVENT_TYPES = ["roomEntityChanged", "chatDeleted", "memoryRecall", "providerWait"] as const;
export type LiveOnlyChatEventType = (typeof LIVE_ONLY_CHAT_EVENT_TYPES)[number];

/** A `ChatBusEvent` that MAY be appended to the durable `chat_events` log — the union minus the live-only
 *  lane. The type both durable emit surfaces accept (see {@link LIVE_ONLY_CHAT_EVENT_TYPES}). */
export type DurableChatBusEvent = Exclude<ChatBusEvent, { type: LiveOnlyChatEventType }>;

/** The complement: a `ChatBusEvent` fanned WITHOUT a durable append — what
 *  `entry/compose/services::emitChatEventLive` accepts. */
export type LiveOnlyChatBusEvent = Extract<ChatBusEvent, { type: LiveOnlyChatEventType }>;

/** The `providerWait` member on its own: the one shape the engine's dispatch seam builds. */
export type ProviderWaitBusEvent = Extract<ChatBusEvent, { type: "providerWait" }>;

/** Whether a durable event whose append the bus dropped still fans live with `seq: null` (D342). `true` unless a row
 *  below says why not: a dropped event that does not fan leaves an attached device or an automation rule (the watcher
 *  reads this same live fan) wrong, with nothing to recover it. `messageCommitted` carries a committed canon row, never
 *  token text, and outside a turn nothing else tells other devices. */
const DROPPED_APPEND_FANS = {
  // Token text the log never held would break replay-equals-live; the turn's terminal invalidates canon instead.
  delta: false,
  messageCommitted: true,
  messageEdited: true,
  messageHidden: true,
  variantSelected: true,
  messagesDeleted: true,
  messagesReordered: true,
  reasoningEdited: true,
  reasoningCleared: true,
  // The client no-ops on it and no rule keys on it, so nothing reads it live.
  reasoningStreamDone: false,
  // `turnStarted` opens the same slot and the terminal closes it; no rule keys on it.
  turnAccepted: false,
  turnStarted: true,
  turnCompleted: true,
  turnAborted: true,
  // A notice the user would never see: warnings are not canon, so no read brings one back.
  warning: true,
  worldInfoActivated: true,
  personaSwitched: true,
  reactionsChanged: true,
  wiBookAttached: true,
  wiBookDetached: true,
  wiEntryAttached: true,
  wiEntryDetached: true,
  wiEntryScopeChanged: true,
  // No audience: a fork announces its new room through `emit` before any device attaches to it or any rule can be
  // scoped to it (a global rule watches no chat event), and its list row rides `emitChatChanged`. `startChat`
  // appends it in the creation batch, which never fans a failure.
  chatCreated: false,
  // Attach syntheses: the pump yields them per subscription and never appends them.
  chatOpened: false,
  historyTruncated: false,
  chatUpdated: true,
} as const satisfies Record<DurableChatBusEvent["type"], boolean>;

type DroppedAppendFanType = {
  [Type in keyof typeof DROPPED_APPEND_FANS]: (typeof DROPPED_APPEND_FANS)[Type] extends true ? Type : never;
}[keyof typeof DROPPED_APPEND_FANS];

/** A durable event that still fans live when its append was dropped (see {@link DROPPED_APPEND_FANS}). */
export type DroppedAppendFanEvent = Extract<DurableChatBusEvent, { type: DroppedAppendFanType }>;

/** Narrow a dropped event to one that still fans live, read off {@link DROPPED_APPEND_FANS}. */
export function fansWhenDropped(event: DurableChatBusEvent): event is DroppedAppendFanEvent {
  return DROPPED_APPEND_FANS[event.type];
}
