// The notice copy of a `settings_adjusted` chat warning: what the provider did with a setting the turn stated, in the user's
// own words. A clamp or a drop is worded twice: the room's notice (`features/chat/lib/warning-notice.ts`) says what a turn
// that ran did, and the preset readout's line (`resolvedWarningText`) says what a turn not yet sent will do. Both live here
// because one feature may not import another's copy.

import type { AdjustedKnob, ChatSettingsAdjustedWarning, KnobDropCause } from "@orb/contracts/chat";
import { ADJUSTED_KNOB_NAMES, PROVIDER_ADJUSTMENT_KINDS, settingsAdjustedOf } from "@orb/contracts/chat";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { NATIVE_BAN_LIMITS } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { groupThousands } from "@orb/kit/strings";
import { CHAT_CONTINUE_REPLY_NAME } from "./chat-continue-names.ts";
import { MAX_CONTEXT_NAME, MAX_OUTPUT_NAME } from "./context-names.ts";
import { RESPONSE_PREFILL_NAME } from "./injection-copy.ts";
import type { NotifyNotice } from "./notify.ts";
import { CHAT_API_LABELS } from "./provider-labels.ts";

/** Who reads a room's notice: the host, whose preset and library the turn ran, or a member, who can change neither and
 *  so gets no editing advice. `wordLists` names the host's library lists by id; a member's is empty. */
export interface NoticeReader {
  readonly host: boolean;
  readonly wordLists: ReadonlyMap<WordListId, string>;
}

/** The host with no library read: a notice that names no list reads the same for every host. */
export const HOST_READER: NoticeReader = { host: true, wordLists: new Map<WordListId, string>() };

/** The notice a pinned Protocol raises when it gave up a setting that another Protocol of the connection would have kept. */
const PINNED_ROUTE_FELL_BACK_TITLE = "Another protocol could send this turn whole";
/** That notice's line; `auto` is the picker name of the Protocol Auto would send the turn with, or `null` when unnamed. */
function pinnedRouteFellBackDescription(auto: string | null): string {
  const instead = auto ?? "another protocol";
  return `This connection's Protocol gave up a setting for this reply. Auto would send it with ${instead} and keep every setting.`;
}

/** A resolver warning worded as a preview, for a place that lists what a turn on a route would warn about. A class the
 *  room has copy for reads in the present or future tense, because that turn has not run; any other keeps the resolver's
 *  text. The room's own notice, in the past tense, is {@link settingsAdjustedNotice}. */
export function resolvedWarningText(warning: ResolvedWarning): string {
  const adjustment = PROVIDER_ADJUSTMENT_KINDS.find((kind) => kind === warning.code);
  return adjustment === undefined ? warning.message : previewAdjustmentText(settingsAdjustedOf(adjustment, warning));
}

function knobLabel(knob: AdjustedKnob | undefined, fallback: string): string {
  return knob === undefined ? fallback : ADJUSTED_KNOB_NAMES[knob].label;
}

/** One sentence per `settings_adjusted` class, in the tense of a turn not yet sent. Exhaustive by `assertNever`, so a new class
 *  fails `tsc` until the preview has words for it. */
function previewAdjustmentText(warning: ChatSettingsAdjustedWarning): string {
  const kind = warning.adjustment;
  switch (kind) {
    case WARNING_CODE.cacheControlAdjusted:
      return "This connection can't apply all your cache controls. Provider-managed caching may still run.";
    case WARNING_CODE.samplingKnobDropped:
      return knobDropPreview(warning);
    case WARNING_CODE.samplingKnobConflict:
      return `${knobLabel(warning.knob, "A generation setting")} conflicts with ${knobLabel(warning.keptKnob, "another setting")}; this model takes only one of them, so ${knobLabel(warning.keptKnob, "the other")} is kept.`;
    case WARNING_CODE.samplingKnobClamped:
      return `${knobLabel(warning.knob, "A generation setting")} is outside what this server takes, so ${warning.appliedValue === undefined ? "the nearest value it takes" : String(warning.appliedValue)} is sent.`;
    case WARNING_CODE.effortDropped:
      return "This model doesn't offer that effort level, so it reasons at its own.";
    case WARNING_CODE.effortClamped:
      return `This model doesn't offer that effort level, so it reasons at ${warning.appliedEffort ?? "the nearest level it has"}.`;
    case WARNING_CODE.adaptiveBudgetDropped:
      return "This model decides its own thinking budget, so yours isn't sent.";
    case WARNING_CODE.displayDropped:
      return "This model can't show its reasoning that way, so the display setting isn't sent.";
    case WARNING_CODE.verbosityDropped:
      return "This model doesn't offer a verbosity level, so its replies run at their usual length.";
    case WARNING_CODE.reasoningModeDropped:
      return "This model doesn't offer that reasoning mode, so it reasons its own way.";
    case WARNING_CODE.dynamicContextDemoted:
      return "This model can't take updates mid-conversation, so they go into the system prompt instead.";
    case WARNING_CODE.reasoningMandatoryClamp:
      return warning.appliedEffort === undefined
        ? "Reasoning can't be switched off on this model, so the setting to turn it off isn't used."
        : `Reasoning can't be switched off on this model, so the effort rises to ${warning.appliedEffort}.`;
    case WARNING_CODE.reasoningBudgetClamped:
      return warning.appliedBudget === undefined
        ? "A budget that large leaves the reply no room, so it is reduced for the turn."
        : `A budget that large leaves the reply no room, so it is cut to ${groupThousands(warning.appliedBudget)} tokens.`;
    case WARNING_CODE.effortMayFillOutputCap:
      return `This model's thinking counts toward ${MAX_OUTPUT_NAME}, and at this effort it can use all of them, which leaves the reply empty. Raise ${MAX_OUTPUT_NAME} or pick a lower effort.`;
    case WARNING_CODE.contextWindowClamped:
      return `${MAX_CONTEXT_NAME} is larger than this model's context window, so the window is used instead.`;
    case WARNING_CODE.toolResultErrorDropped:
      return "This connection can't mark a tool result as failed, so the model may read it as one that worked.";
    case WARNING_CODE.reasoningDroppedForPrefill:
      return "Text for the model to continue can't go with reasoning, so the model continues your text and skips reasoning.";
    case WARNING_CODE.prefillReasoningDropped:
      return "Thinking you write rides only a reply you leave half-finished, so on this turn it isn't sent.";
    case WARNING_CODE.prefillSuppressedByTools:
      return `A reply the model continues can't also call a tool, so ${CHAT_CONTINUE_REPLY_NAME} sends the text as a finished message and the model writes a new reply.`;
    case WARNING_CODE.tailPrefillSuppressedByTools:
      return `A reply can't start from a ${RESPONSE_PREFILL_NAME} while tools are offered, so the one at the end of the prompt goes as an ordinary message and the model writes its own reply.`;
    case WARNING_CODE.prefillContinuationLost:
      return `This connection can't continue a reply, so ${CHAT_CONTINUE_REPLY_NAME} sends the text as a finished message and the model writes a new reply.`;
    case WARNING_CODE.toolChoiceDowngraded:
      return "This model can't be made to call a tool, so the tools are offered and it chooses whether to use one.";
    case WARNING_CODE.toolsWithheldByRoute:
      return warning.autoApi === undefined
        ? "This connection can't take these tools as they are written, so the turn runs without them."
        : `This connection's Protocol can't take these tools as they are written, so the turn runs without them. Auto would send them with ${CHAT_API_LABELS[warning.autoApi]}.`;
    case WARNING_CODE.carryReasoningDowngraded:
      return "This connection can't protect a reply from an earlier edit, so the model keeps its thinking only within a reply's tool calls.";
    case WARNING_CODE.rowReattachSkipped:
      return "The connection's message converter changes how many messages it sends, so speaker names and the attachments of earlier replies stay off the request.";
    case WARNING_CODE.historyReshapedForRoleFloor:
      return "This model needs the conversation to take turns, so messages in a row from one side are joined and system notes go as user text.";
    case WARNING_CODE.toolCallCutByOutputCap:
      return `A tool call that reaches ${MAX_OUTPUT_NAME} is dropped and the reply ends where it stops. Raise ${MAX_OUTPUT_NAME} to let it finish.`;
    case "provider_compatibility_mode":
      return warning.knob === undefined
        ? "This model spells one of your settings differently, so the provider uses its own value."
        : `This model spells ${ADJUSTED_KNOB_NAMES[warning.knob].label} differently, so the provider uses its own value.`;
    case WARNING_CODE.pinnedRouteFellBack:
      return `This connection's Protocol gives up a setting for this reply. Auto would send it with ${warning.autoApi === undefined ? "another protocol" : CHAT_API_LABELS[warning.autoApi]} and keep every setting.`;
    default:
      return assertNeverAdjustment(kind);
  }
}

const SLOP_NEEDS_NAMES_PREVIEW = "sent only in chats that name a character or persona.";

// A dropped knob in the preview's tense. A slop list that needs names is sent where a chat names someone, so its line
// says where, not that it is not sent.
function knobDropPreview(warning: ChatSettingsAdjustedWarning): string {
  const partial = partialDropOf(warning);
  if (partial !== undefined) {
    return `${ADJUSTED_KNOB_NAMES[partial.knob].label}: this model takes only ${String(partial.sent)} of the entries, so the rest are left out.`;
  }
  if (warning.knob === "slopList" && warning.cause === "no-names") {
    return `${ADJUSTED_KNOB_NAMES.slopList.label}: ${SLOP_NEEDS_NAMES_PREVIEW}`;
  }
  if (warning.cause === "name-in-room") {
    return `A banned phrase in ${banHome(warning.knob)} names someone in this chat, so that ban is skipped here. Names are never banned.`;
  }
  return `${knobLabel(warning.knob, "A generation setting")} isn't sent: ${samplingDropPreview(warning.knob, warning.cause)}`;
}

// Why the slop list does not ride, in the preview's tense. A list that needs names is worded where it does ride.
function slopDropPreview(cause: KnobDropCause | undefined): string {
  if (cause === "missing-list") {
    return "your Word lists library has no list by that name.";
  }
  return cause === "no-names" ? SLOP_NEEDS_NAMES_PREVIEW : "this connection is a hosted service, or its model takes neither word bias nor a slop list.";
}

// Why the slop list did not ride on a sent reply.
function slopDropDescription(cause: KnobDropCause | undefined): string {
  if (cause === "missing-list") {
    return "Your Word lists library has no list by the slop list's name, so it wasn't used. Pick a list in the preset's Words section.";
  }
  return cause === "no-names"
    ? "This server pushes the slop list's phrases down only where a character or persona is named, and this reply named none, so it wasn't used."
    : "This connection is a hosted service, or its model takes neither word bias nor a slop list, so it wasn't used.";
}

/** Why a knob does not ride, in the preview's tense: the same two honest answers as the room's sentence. */
function samplingDropPreview(knob: AdjustedKnob | undefined, cause: KnobDropCause | undefined): string {
  switch (knob) {
    case "thinkingBudgetTokens":
      return "this model reasons by effort level and has no thinking-budget setting.";
    case "replyMedia":
      return "this model writes text only.";
    case "carryReasoning":
      return "either the model won't take earlier thinking back, or thinking is off.";
    case "logprobs":
      return "either this model doesn't return token scores, or only does with thinking off.";
    case "parallelToolCalls":
      return "this connection's runtime has no parallel tool call setting.";
    case "providerContextCompression":
      return "this route can't ask the provider to shorten the chat, so the whole chat goes out.";
    case "bannedStrings":
      return "this connection doesn't take banned phrases, or this server can't ban them as written.";
    case "wordLists":
      return cause === "missing-list"
        ? "the preset attaches a list your Word lists library doesn't hold."
        : "this connection is a hosted service, and word lists run only on your own server.";
    case "slopList":
      return slopDropPreview(cause);
    case "slopStrength":
      return "only an antislop proxy takes it, and this connection uses none.";
    case "temperature":
    case "topP":
    case "topK":
    case "frequencyPenalty":
    case "presencePenalty":
    case "repetitionPenalty":
    case "minP":
    case "topA":
    case "repetitionPenaltyRange":
    case "typicalP":
    case "topNSigma":
    case "xtcProbability":
    case "xtcThreshold":
    case "dryMultiplier":
    case "dryBase":
    case "dryAllowedLength":
    case "dryPenaltyLastN":
    case "mirostatMode":
    case "mirostatTau":
    case "mirostatEta":
    case "dynatempRange":
    case "dynatempExponent":
    case "smoothingFactor":
    case "smoothingCurve":
    case "adaptiveTarget":
    case "adaptiveDecay":
    case "minKeep":
    case "banEos":
    case "seed":
    case "logitBias":
    case "stop":
    case "drySequenceBreakers":
    case "samplerOrder":
    case undefined:
      return "this model doesn't offer the setting, so the reply uses the model's own value.";
    default:
      return assertNeverKnob(knob);
  }
}

export interface PartialDrop {
  readonly knob: AdjustedKnob;
  readonly dropped: number;
  readonly sent: number;
}

/** A list setting that partly rode: which one, how many entries did not, and how many did. */
export function partialDropOf(warning: ChatSettingsAdjustedWarning): PartialDrop | undefined {
  const { knob, droppedCount, sentCount } = warning;
  return warning.adjustment === WARNING_CODE.samplingKnobDropped && knob !== undefined && droppedCount !== undefined && sentCount !== undefined
    ? { knob, dropped: droppedCount, sent: sentCount }
    : undefined;
}

export function sentClause(sent: number): string {
  return sent === 1 ? "The other one was sent." : `The other ${String(sent)} were sent.`;
}

// The count ceiling on the stop list: the first `sent` of the `sent + dropped` the user wrote rode, so the notice states
// both numbers instead of the banned-phrase reason, which is not why a stop list was cut.
function stopClipDescription(dropped: number, sent: number): string {
  const lastClause = dropped === 1 ? "the last 1 was" : `the last ${String(dropped)} were`;
  return `This model takes at most ${String(sent)} stop sequences, so ${String(sent)} of your ${String(sent + dropped)} were sent and ${lastClause} left out. Remove some to use them all.`;
}

// A list setting the server took in part: how many entries did not ride, why, and that the rest did. The phrases
// themselves never reach the bus, so the reason is a closed cause and the way out is a place, not a phrase.
function partialDropNotice({ knob, dropped, sent }: PartialDrop, cause: KnobDropCause | undefined): NotifyNotice {
  const droppedClause = dropped === 1 ? "1 wasn't" : `${String(dropped)} weren't`;
  if (knob === "stop") {
    return { description: stopClipDescription(dropped, sent), title: `${ADJUSTED_KNOB_NAMES[knob].label}: ${droppedClause} used for this reply` };
  }
  const one = dropped === 1;
  const cannot =
    cause === "tokenizer"
      ? `This server's tokenizer couldn't check ${one ? "that one" : "those"}.`
      : `This server can't ban ${one ? "that one" : "those"} mid-sentence the way ${one ? "it was" : "they were"} written.`;
  const way =
    cause === "tokenizer"
      ? "Check this connection's tokenize endpoint."
      : `Reword ${one ? "it" : "them"}, or turn on Orbweaver's own phrase ban in this connection's Advanced settings.`;
  return {
    description: `${cannot} ${sentClause(sent)} ${way}`,
    title: `${ADJUSTED_KNOB_NAMES[knob].label}: ${droppedClause} used for this reply`,
  };
}

// The level rides the title, so a grouped notice keeps it.
function effortClampedNotice(appliedEffort: ChatSettingsAdjustedWarning["appliedEffort"]): NotifyNotice {
  return {
    description: "This model doesn't offer that effort level, so it reasoned at the nearest level it has.",
    title: appliedEffort === undefined ? "Your reasoning effort was limited" : `Reasoning effort sent as ${appliedEffort}`,
  };
}

// The knob-less title must differ from `sampling_knob_dropped`'s (`tests/client/features/chat/lib/warning-notice.test.ts`
// refuses a shared title, and "wasn't used" hides that the cause was a CONFLICT the user can resolve).
function knobConflictNotice({ knob, keptKnob }: ChatSettingsAdjustedWarning): NotifyNotice {
  const kept = keptKnob === undefined ? undefined : ADJUSTED_KNOB_NAMES[keptKnob].label;
  return {
    description:
      kept === undefined
        ? "This model rejects that setting together with another one you set, so the other one was kept."
        : `This model rejects that setting together with ${kept}, so ${kept} was kept.`,
    title: knob === undefined ? "Two generation settings conflicted" : `${ADJUSTED_KNOB_NAMES[knob].label} conflicted with ${kept ?? "another setting"}`,
  };
}

/** The ten provider-degradation classes, each in the user's own words. The turn STILL RAN — every notice
 *  says what the provider did instead, because "we ignored your setting" without the substitute reads as a
 *  fault rather than a degrade.
 *
 *  Exhaustive by `assertNever` like its parent: a new `PROVIDER_ADJUSTMENT_KINDS` member fails `tsc` here
 *  until it is given copy, which is the whole point of surfacing the classes as data rather than as prose. */
export function settingsAdjustedNotice(warning: ChatSettingsAdjustedWarning, reader: NoticeReader = HOST_READER): NotifyNotice {
  const kind = warning.adjustment;
  switch (kind) {
    case WARNING_CODE.cacheControlAdjusted:
      return {
        title: "Cache controls changed for this reply",
        description: "This connection couldn't apply all your requested cache controls. Check its cache settings; provider-managed caching may still run.",
      };
    case WARNING_CODE.samplingKnobDropped:
      return knobDroppedNotice(warning, reader);
    case WARNING_CODE.samplingKnobConflict:
      return knobConflictNotice(warning);
    case WARNING_CODE.samplingKnobClamped: {
      const label = warning.knob === undefined ? "A generation setting" : ADJUSTED_KNOB_NAMES[warning.knob].label;
      return {
        description: "Your value is outside what this server takes, so the nearest value it takes was sent.",
        // The figure rides the title, so a grouped notice keeps it.
        title: warning.appliedValue === undefined ? `${label} was limited` : `${label} sent as ${String(warning.appliedValue)}`,
      };
    }
    case WARNING_CODE.effortDropped:
      return {
        description: "This model doesn't offer that effort level, so it reasoned at its own.",
        title: "Your reasoning effort wasn't used",
      };
    case WARNING_CODE.effortClamped:
      return effortClampedNotice(warning.appliedEffort);
    case WARNING_CODE.adaptiveBudgetDropped:
      return { description: "This model decides its own thinking budget.", title: "Your thinking budget wasn't used" };
    case WARNING_CODE.displayDropped:
      return { description: "This model can't show its reasoning that way.", title: "Your reasoning display setting wasn't used" };
    case WARNING_CODE.verbosityDropped:
      return {
        description: "This model doesn't offer a verbosity level, so its replies run at their usual length.",
        title: "Your verbosity setting wasn't used",
      };
    case WARNING_CODE.reasoningModeDropped:
      return {
        description: "This model doesn't offer that reasoning mode, so this reply ran at its own mode.",
        title: "Your reasoning mode wasn't used",
      };
    case WARNING_CODE.dynamicContextDemoted:
      return {
        description: "This model can't take updates mid-conversation, so they were folded into the system prompt instead.",
        title: "Per-turn context moved into the system prompt",
      };
    case WARNING_CODE.reasoningMandatoryClamp:
      return {
        // The model reasons whether or not it shows its thinking, so the notice never claims that reasoning appeared.
        description:
          warning.appliedEffort === undefined
            ? "Reasoning can't be switched off on this model, so your setting to turn it off wasn't used. Whether you see its thinking is up to the model."
            : `Reasoning can't be switched off on this model, so the effort was raised to ${warning.appliedEffort} for this reply.`,
        title: "This model always reasons",
      };
    case WARNING_CODE.reasoningBudgetClamped:
      return {
        description: "A budget that large leaves the reply itself no room, so it was reduced for this turn.",
        // The figure rides the title, so a grouped notice keeps it.
        title:
          warning.appliedBudget === undefined ? "Your thinking budget was reduced" : `Thinking budget cut to ${groupThousands(warning.appliedBudget)} tokens`,
      };
    case WARNING_CODE.effortMayFillOutputCap:
      return {
        description: `This model's thinking counts toward ${MAX_OUTPUT_NAME}, and at this effort it can use all of them, which leaves the reply empty. Raise ${MAX_OUTPUT_NAME} or pick a lower effort.`,
        title: "The reply may run out of room",
      };
    case WARNING_CODE.contextWindowClamped:
      return {
        description: `Your ${MAX_CONTEXT_NAME} is larger than this model's context window, so the window was used instead.`,
        title: clampTitle(warning.askedWindow, warning.appliedWindow),
      };
    case WARNING_CODE.toolResultErrorDropped:
      return {
        description: "This connection can't mark a tool result as failed, so the model may read it as one that worked.",
        title: "A failed tool result was sent as an ordinary one",
      };
    case WARNING_CODE.reasoningDroppedForPrefill:
      return {
        description: "You gave the model text to continue, which it can't do while reasoning, so it continued your text instead.",
        title: "Reasoning was skipped for this reply",
      };
    case WARNING_CODE.prefillReasoningDropped:
      return {
        description: "The thinking you wrote can ride only a reply you left half-finished for the model, and this turn had none, so it was not sent.",
        title: "Your written thinking wasn't used",
      };
    // The two causes differ in their remedy, so each title carries its own: a grouped notice lists titles alone.
    case WARNING_CODE.prefillSuppressedByTools:
      return {
        description: `This turn also runs a tool, and a reply the model continues can't stop and call one at the same time. So ${CHAT_CONTINUE_REPLY_NAME} sent the text as a finished message, and the model wrote a new reply.`,
        title: "Tools were on, so the reply wasn't continued",
      };
    case WARNING_CODE.tailPrefillSuppressedByTools:
      return tailPrefillNotice(reader);
    case WARNING_CODE.prefillContinuationLost:
      return {
        description: `So ${CHAT_CONTINUE_REPLY_NAME} sent the text as a finished message, and the model wrote a new reply.`,
        title: "This connection can't continue a reply",
      };
    case WARNING_CODE.toolChoiceDowngraded:
      return {
        description: "This model can't be made to call a tool, so the tools were offered and it chose whether to use one.",
        title: "A required tool call became optional",
      };
    case WARNING_CODE.toolsWithheldByRoute:
      return {
        description:
          warning.autoApi === undefined
            ? "This connection can't take these tools as they are written, for example more strict tools than it allows, so the turn ran without them."
            : `This connection's Protocol can't take these tools as they are written, so the turn ran without them. Auto would send them with ${CHAT_API_LABELS[warning.autoApi]}.`,
        title: "The tools weren't sent",
      };
    case WARNING_CODE.carryReasoningDowngraded:
      return {
        description:
          "This model's earlier thinking stays valid only while the conversation before it is unchanged, and this connection can't protect a reply from an earlier edit. So the model kept its thinking only within this reply's tool calls.",
        title: "Reasoning carry was limited to this reply",
      };
    case WARNING_CODE.rowReattachSkipped:
      return {
        description:
          "The connection's message converter changed how many messages it sent, so the speaker names and the pictures or files of earlier replies were left off this request rather than put on the wrong messages.",
        title: "Speaker names and earlier reply attachments weren't sent",
      };
    case WARNING_CODE.historyReshapedForRoleFloor:
      return {
        description:
          "This model needs the conversation to take turns, so messages in a row from one side were joined, and system notes it doesn't take were sent as user text.",
        title: "The conversation was reshaped for this model",
      };
    case WARNING_CODE.toolCallCutByOutputCap:
      return {
        description: `The model reached ${MAX_OUTPUT_NAME} while writing a tool call, so the call was dropped and the reply ends where it stopped. Raise ${MAX_OUTPUT_NAME}, or use ${CHAT_CONTINUE_REPLY_NAME} to let the model carry on.`,
        title: "A tool call was cut off",
      };
    // NOT a "wasn't used" sentence: the setting DID apply, with the provider's own value in place of the one
    // this model spells differently. Naming the knob when it is known keeps the notice actionable.
    case "provider_compatibility_mode":
      return {
        description:
          warning.knob === undefined
            ? "This model spells one of your settings differently, so the provider used its own value for this reply."
            : `This model spells ${ADJUSTED_KNOB_NAMES[warning.knob].label} differently, so the provider used its own value for this reply.`,
        title: "The provider adjusted a setting for this model",
      };
    // The pin still sent the turn; the notice names the Protocol that would have kept every setting.
    case WARNING_CODE.pinnedRouteFellBack:
      return {
        description: pinnedRouteFellBackDescription(warning.autoApi === undefined ? null : CHAT_API_LABELS[warning.autoApi]),
        title: PINNED_ROUTE_FELL_BACK_TITLE,
      };
    default:
      return assertNeverAdjustment(kind);
  }
}

// A plain send that offered tools stood the prompt's tail prefill down. Tools are only offered, so the copy claims no
// tool ran, and it never speaks of continuing: that is the Continue notice's. The prompt is the host's, so only the
// host is told how to keep the prefill.
function tailPrefillNotice(reader: NoticeReader): NotifyNotice {
  const whose = reader.host ? "Your" : "The host's";
  const fix = reader.host ? ` To use the ${RESPONSE_PREFILL_NAME}, turn this chat's tools off. To stop this notice, remove the ${RESPONSE_PREFILL_NAME}.` : "";
  return {
    description: `${whose} prompt ends with a ${RESPONSE_PREFILL_NAME}, and a reply can't start from one while tools are offered. So it was sent as an ordinary message, and the model wrote its own reply.${fix}`,
    title: `Tools were on, so the reply didn't start from the ${RESPONSE_PREFILL_NAME}`,
  };
}

function knobDroppedNotice(warning: ChatSettingsAdjustedWarning, reader: NoticeReader): NotifyNotice {
  // NO FALLBACK LABEL: `knob` is absent only if a producer ever raises this class without saying which
  // setting it dropped, and naming an arbitrary knob there would be a lie about the user's own settings.
  const knob = warning.knob;
  // A partial drop: the rest of the list DID ride, so the notice must not read as the setting having failed.
  const partial = partialDropOf(warning);
  if (partial !== undefined) {
    return partialDropNotice(partial, warning.cause);
  }
  const retries = retriesKeptNotice(knob, warning.cause);
  if (retries !== undefined) {
    return retries;
  }
  if (warning.cause === "name-in-room") {
    return nameInRoomNotice(knob, warning.wordListId === undefined ? undefined : reader.wordLists.get(warning.wordListId), reader.host);
  }
  return {
    description: samplingDropDescription(knob, warning.cause),
    title:
      knob === undefined
        ? "A generation setting wasn't used for this reply"
        : `${ADJUSTED_KNOB_NAMES[knob].label} ${ADJUSTED_KNOB_NAMES[knob].plural ? "weren't" : "wasn't"} used for this reply`,
  };
}

/** WHY a knob didn't reach the model. Two honest answers, not one: the sampling knobs are capability-gated, and
 *  the thinking budget is a reasoning-MODE mismatch (there IS somewhere else to set it). Flattening them to one
 *  line would put a false reason on one of them.
 *
 *  Every member is listed rather than grouped under a `default`, so a new `ADJUSTED_KNOBS` member has to be
 *  classified into one of the answers instead of silently inheriting the capability one. */
function samplingDropDescription(knob: AdjustedKnob | undefined, cause: KnobDropCause | undefined): string {
  switch (knob) {
    case "thinkingBudgetTokens":
      return "This model reasons by effort level and has no thinking-budget setting. Set the effort dial instead.";
    case "replyMedia":
      return "This model writes text only, so it couldn't add pictures to its reply.";
    case "carryReasoning":
      // Two causes, one honest sentence: the model refuses replayed thinking, or thinking was off this turn.
      // Naming which would take a second structured field on the warning; "it wasn't used" is true of both.
      return "This reply didn't get the model's earlier thinking back. Either the model won't take it, or thinking was off.";
    case "logprobs":
      // Two causes, one sentence, the same way as `carryReasoning`: the route returns none, or only with thinking off.
      return "No token scores were saved for this reply. Either this model doesn't return them, or only does with thinking off.";
    case "parallelToolCalls":
      return "This connection's runtime has no parallel tool call setting, so it decided on its own how to call tools.";
    case "providerContextCompression":
      return "This reply went out on a route that can't ask the provider to shorten the chat, so the whole chat was sent.";
    case "bannedStrings":
      return bannedPhrasesDropDescription(cause);
    case "wordLists":
      return cause === "missing-list"
        ? "The preset attaches a list your Word lists library doesn't hold, so its phrases weren't used. Pick a list in the preset's Words section."
        : "This connection is a hosted service, and word lists run only on your own server, so none were used.";
    case "slopList":
      return slopDropDescription(cause);
    case "slopStrength":
      return "Only an antislop proxy takes this, and this connection doesn't use one, so nothing was sent.";
    case "temperature":
    case "topP":
    case "topK":
    case "frequencyPenalty":
    case "presencePenalty":
    case "repetitionPenalty":
    case "minP":
    case "topA":
    case "repetitionPenaltyRange":
    case "typicalP":
    case "topNSigma":
    case "xtcProbability":
    case "xtcThreshold":
    case "dryMultiplier":
    case "dryBase":
    case "dryAllowedLength":
    case "dryPenaltyLastN":
    case "mirostatMode":
    case "mirostatTau":
    case "mirostatEta":
    case "dynatempRange":
    case "dynatempExponent":
    case "smoothingFactor":
    case "smoothingCurve":
    case "adaptiveTarget":
    case "adaptiveDecay":
    case "minKeep":
    case "banEos":
    case "seed":
    case "logitBias":
    case "stop":
    case "drySequenceBreakers":
    case "samplerOrder":
    // An unnamed drop reads the same way: the model didn't take the setting. It is the TITLE that must not
    // invent a name, and it doesn't.
    case undefined:
      return "This model doesn't offer this setting, so the reply used the model's own value.";
    default:
      return assertNeverKnob(knob);
  }
}

/** Orbweaver's own phrase ban cut a reply for a listed phrase and kept it after its retries ran out. The phrase rode and
 *  the ban ran, so this is never the drop of a setting: it says what was kept, after how many tries, and where to change
 *  the list. */
function retriesKeptNotice(knob: AdjustedKnob | undefined, cause: KnobDropCause | undefined): NotifyNotice | undefined {
  const what = knob === "logitBias" ? "A pushed-down phrase" : "A banned phrase";
  const way = "To make it rarer, ban it or reword the phrases around it in the preset's Words section.";
  switch (cause) {
    case "kept-after-retries": {
      const tries = String(NATIVE_BAN_LIMITS.maxCutsPerPosition);
      return {
        description: `Orbweaver cut this reply where the model wrote a listed phrase and asked again ${tries} times. The model wrote it every time, so the last try was kept. ${way}`,
        title: `${what} was kept after ${tries} tries`,
      };
    }
    case "reply-out-of-retries": {
      const tries = String(NATIVE_BAN_LIMITS.maxCuts);
      return {
        description: `Orbweaver cut this reply ${tries} times for listed phrases, the most one reply gets, so the rest was kept as the model wrote it. ${way}`,
        title: `${what} was kept: the reply used its ${tries} tries`,
      };
    }
    case "sequence":
    case "tokenizer":
    case "missing-list":
    case "no-names":
    case "name-in-room":
    case undefined:
      return undefined;
    default:
      return assertNeverCause(cause);
  }
}

// Where a skipped ban lives, so its copy points at the place to change it: a Word list, or the preset's own phrases.
function banHome(knob: AdjustedKnob | undefined): string {
  return knob === "wordLists" ? "a word list the preset attaches" : "the preset's own phrases";
}

/** A ban the host set was skipped because its phrase is the name of someone in this chat: names are never banned
 *  (D358), so the ban gives way rather than cut a name out of every reply. The title names where the ban lives: the
 *  list by its name when the host's library holds it, else a word list, or the preset's own phrases. Only the host can
 *  remove the ban, so only the host is told where. `listName` is the host's own library name, never a bus field. */
function nameInRoomNotice(knob: AdjustedKnob | undefined, listName: string | undefined, host: boolean): NotifyNotice {
  const { where, remove } = knob === "wordLists" ? listBanHome(listName) : { where: "the preset's own phrases", remove: "the preset's Words section" };
  return {
    description: `Names of the people in this chat are never banned, so that ban was skipped for this reply.${host ? ` If you don't need it, remove it from ${remove}.` : ""}`,
    title: `A ban in ${where} was skipped: it names someone here`,
  };
}

// A library list by its name, or unnamed where the reader's library does not hold it.
function listBanHome(listName: string | undefined): { readonly where: string; readonly remove: string } {
  return listName === undefined
    ? { where: "a word list", remove: "its list in your Word lists library" }
    : { where: `the list "${listName}"`, remove: `"${listName}" in your Word lists library` };
}

/** Every banned phrase went unsent: the server's own rule, its tokenizer, or a connection that states no phrase ban. */
function bannedPhrasesDropDescription(cause: KnobDropCause | undefined): string {
  switch (cause) {
    case "sequence":
      return "This server can't ban phrases mid-sentence the way you wrote them, so none were sent. Reword them, or turn on Orbweaver's own phrase ban in this connection's Advanced settings.";
    case "tokenizer":
      return "This server's tokenizer couldn't check the phrases, so none were sent. Check this connection's tokenize endpoint.";
    // A missing list is a drop of the lists, never of the phrases the turn expanded. A kept phrase never reaches here:
    // `retriesKeptNotice` says it first.
    case "missing-list":
    case "kept-after-retries":
    case "reply-out-of-retries":
    case "no-names":
    case "name-in-room":
    case undefined:
      return "This connection doesn't take banned phrases, so none were sent.";
    default:
      return assertNeverCause(cause);
  }
}

function assertNeverCause(cause: never): never {
  throw new Error(`warningNotice: unhandled KnobDropCause ${JSON.stringify(cause)}`);
}

function assertNeverKnob(knob: never): never {
  throw new Error(`warningNotice: unhandled AdjustedKnob ${JSON.stringify(knob)}`);
}

function assertNeverAdjustment(kind: never): never {
  throw new Error(`warningNotice: unhandled ProviderAdjustmentKind ${JSON.stringify(kind)}`);
}

/** The clamp's title carries both windows when the server sent them, so a grouped notice, which lists titles alone, keeps them. */
function clampTitle(asked: number | undefined, applied: number | undefined): string {
  if (applied === undefined) {
    return `${MAX_CONTEXT_NAME} cut to the model's window`;
  }
  return asked === undefined
    ? `${MAX_CONTEXT_NAME} cut to ${groupThousands(applied)}`
    : `${MAX_CONTEXT_NAME} cut from ${groupThousands(asked)} to ${groupThousands(applied)}`;
}
