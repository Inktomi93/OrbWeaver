// The chat `warning` seam as the bus reducer's three callbacks: every warning goes through the turn cadence,
// and what the cadence releases becomes a notice. One factory so the room and its CT drive the same path.
//
// A skipped host regex script names its script by id only, so the surface looks the id up in the host's own library
// before it speaks: the notice names it, and the stop store marks it on the room's roster by id and pattern. An id
// the library no longer holds is named as such and marks nothing. A turn's scripts past the server's naming cap arrive
// as one count with no id, so a later turn reports the same count again under a new seq: the notice shows the latest
// turn's count, never a sum, and a count raises it again only when it is above the last one shown. A script whose row is
// on screen reads its stop inline, so its report raises no notice.
//
// A turn's drops are said once per PRESET AND CONNECTION PAIR (`turn-warning-cadence.ts`). The turn runs the host's
// default preset, which only the host's client can read, so a member's pair carries no preset and a member's notice has
// no Params door. The room bus names the turn's provider and model and no connection row, so two rows on one provider
// and model are one connection here.
//
// A ban skipped as a name in the room names its library list by id, so for the host the surface reads the host's own
// library before it speaks, and the notice names the list. A member's notice names no list and gives no editing advice:
// the preset and the library are the host's. Only the notice's words wait on that read; the cadence has already decided.
//
// A response prefill the turn's tools stood down names where it was written: the host's notice opens the preset's Prompt
// view or the chat's Injections, and a home the warning does not name opens nothing. A member's notice has no door: the
// preset and the chat's injections are the host's to edit. The Continue's own notice has no prefill door either: the row
// it continues is the verb's, not a prefill anyone wrote.

import type { AdjustedKnob, ChatRegexNotAppliedWarning, ChatSettingsAdjustedWarning, ChatWarning, PrefillHome } from "@orb/contracts/chat";
import { OWN_SERVER_FEATURES_IGNORED_CODE, REGEX_NOT_APPLIED_OVERFLOW_CODE, REGEX_SCRIPT_NOT_APPLIED_CODE, SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { RegexScriptRow } from "@orb/contracts/regex";
import type { ChatId, PresetId, RegexScriptId, WordListId } from "@orb/kit/ids";
import type { ChatBusDeps } from "#data";
import type { NoticeReader, NotifyAction, NotifyNotice } from "#lib";
import { isStopRowShown, noteServerStoppedScript } from "#lib";
import type { PresetKnobTarget } from "#state";
import { createTurnWarningCadence } from "./turn-warning-cadence.ts";
import { isKeptPhrase, regexNotAppliedNotice, turnDropsNotice, warningNotice } from "./warning-notice.ts";

/** The next step a notice can offer, by what it is about: custom parameters are a connection property, and a
 *  Smart pick that fell back is fixed where its picker model is bound. */
export interface WarningSurfaceDeps {
  readonly warn: (notice: NotifyNotice) => void;
  readonly openConnections: NotifyAction;
  /** Opens the connection the host's turns run on at its own-server options, or `undefined` for a viewer who is not the
   *  host: the bus names no connection row, and a member cannot edit the host's. */
  readonly openOwnServerOptions: (chatId: ChatId) => NotifyAction | undefined;
  readonly openUtilityModel: NotifyAction;
  readonly openRerankModel: NotifyAction;
  /** Opens the room's This chat tab, whose Regex section lists a skipped script with its reason. */
  readonly openThisChat: NotifyAction;
  /** Lands on one script's row in that Regex section. */
  readonly openScriptRow: (scriptId: RegexScriptId) => NotifyAction;
  /** The preset the host's turns run (their default), or `null` for the built-in default or a viewer who is not the host. The
   *  bus carries neither the preset nor a connection row, and a member cannot read the host's preset. */
  readonly presetOf: (chatId: ChatId) => PresetId | null;
  /** Opens a preset's editor on its Params view, landing on `knob` when one is named. */
  readonly openParams: (presetId: PresetId, knob?: PresetKnobTarget) => NotifyAction;
  /** Opens a preset's editor on its Prompt view, where a section's row marks a tail prefill. */
  readonly openPrompt: (presetId: PresetId) => NotifyAction;
  /** Opens the room's This chat tab with its Injections section open. */
  readonly openInjections: NotifyAction;
  /** The host's own script with this id, or `null` when the library does not hold it or cannot be read. */
  readonly scriptOf: (scriptId: RegexScriptId) => Promise<Pick<RegexScriptRow, "id" | "name" | "findRegex"> | null>;
  /** Whether this viewer hosts the room, and so owns the preset and the word lists its turns run. */
  readonly viewerIsHost: (chatId: ChatId) => boolean;
  /** The viewer's own word lists by id, empty when the library cannot be read. */
  readonly wordListNames: () => Promise<ReadonlyMap<WordListId, string>>;
}

// Joins the preset and connection into the cadence's pair key; no id, provider or model holds a NUL.
const PAIR_SEPARATOR = "\u0000";

type WarningCallbacks = Required<Pick<ChatBusDeps, "onWarning" | "onTurnStarted" | "onTurnSettled">>;

export function createWarningSurface(deps: WarningSurfaceDeps): WarningCallbacks {
  const cadence = createTurnWarningCadence();
  const actionFor = new Map<ChatWarning["code"], NotifyAction>([
    ["custom_parameters_ignored", deps.openConnections],
    ["model_downgraded", deps.openConnections],
    ["service_tier_priced_standard", deps.openConnections],
    ["smart_arbitration_degraded", deps.openUtilityModel],
    ["speaker_rerank_unavailable", deps.openRerankModel],
  ]);
  // A dropped setting is the preset's: its notice offers the preset's Params, for the host who owns that preset. A setting
  // with a knob of its own is fixed there, so the door lands on that knob.
  const paramsDoor = (warnings: readonly ChatWarning[], chatId: ChatId): NotifyAction | undefined => {
    const presetId = deps.presetOf(chatId);
    if (presetId === null || !warnings.some(namesParamsSetting)) {
      return undefined;
    }
    return deps.openParams(
      presetId,
      warnings.map(knobToFix).find((knob) => knob !== undefined),
    );
  };
  // A prefill the tools stood down is fixed where it was written, by the host who wrote it.
  const prefillDoor = (warnings: readonly ChatWarning[], chatId: ChatId): NotifyAction | undefined => {
    const home = warnings.map(prefillHomeOf).find((found) => found !== undefined);
    if (home === undefined || !deps.viewerIsHost(chatId)) {
      return undefined;
    }
    if (home === "chat") {
      return deps.openInjections;
    }
    const presetId = deps.presetOf(chatId);
    return presetId === null ? undefined : deps.openPrompt(presetId);
  };
  // Own-server options a paid connection dropped are turned off where they are set: the host lands on them, and a member,
  // who cannot edit the host's connection, gets the plain connection door.
  const ownServerDoor = (warnings: readonly ChatWarning[], chatId: ChatId): NotifyAction | undefined =>
    warnings.some((warning) => warning.code === OWN_SERVER_FEATURES_IGNORED_CODE) ? (deps.openOwnServerOptions(chatId) ?? deps.openConnections) : undefined;
  // A tokenizer that could not answer is the connection's to fix, for the host and a member alike.
  const tokenizerDoor = (warnings: readonly ChatWarning[]): NotifyAction | undefined => (warnings.some(isUnansweredPhrases) ? deps.openConnections : undefined);
  const say = (notice: NotifyNotice, warnings: readonly ChatWarning[], chatId: ChatId): void => {
    const action =
      ownServerDoor(warnings, chatId) ??
      warnings.map((warning) => actionFor.get(warning.code)).find((found) => found !== undefined) ??
      tokenizerDoor(warnings) ??
      prefillDoor(warnings, chatId) ??
      paramsDoor(warnings, chatId);
    deps.warn(action === undefined ? notice : { ...notice, action });
  };
  // Words the reader's own library names wait on its read; every other notice is said at once.
  const raise = (noticeFor: (reader: NoticeReader) => NotifyNotice, warnings: readonly ChatWarning[], chatId: ChatId): void => {
    const host = deps.viewerIsHost(chatId);
    if (!(host && warnings.some(namesWordList))) {
      say(noticeFor({ host, wordLists: new Map<WordListId, string>() }), warnings, chatId);
      return;
    }
    // `wordListNames` settles to an empty map on a failed read, so a rejection here is this module's own defect.
    deps
      .wordListNames()
      .then((wordLists) => {
        say(noticeFor({ host, wordLists }), warnings, chatId);
      })
      .catch(globalThis.reportError);
  };
  // Each skipped script's latest report this session, by id, in the order first reported.
  const skipped = new Map<RegexScriptId, { readonly name: string | null } & Pick<ChatRegexNotAppliedWarning, "cause" | "pass">>();
  // The latest turn's count of scripts past the naming cap, and the count the notice last showed.
  let more = 0;
  let shownMore = 0;
  const raiseRegexNotice = (): void => {
    shownMore = more;
    // The notice names the newest script, so its action lands on that script's row; a script the library no longer
    // holds has no row, and a count alone names none.
    const [newest] = [...skipped].reverse();
    const action = newest === undefined || newest[1].name === null ? deps.openThisChat : deps.openScriptRow(newest[0]);
    deps.warn({ ...regexNotAppliedNotice([...skipped.values()], more), action });
  };
  const raiseSkipped = async (warning: ChatRegexNotAppliedWarning): Promise<void> => {
    const script = await deps.scriptOf(warning.scriptId);
    if (script !== null) {
      noteServerStoppedScript(script, warning.cause, warning.pass);
    }
    skipped.set(warning.scriptId, { name: script?.name ?? null, cause: warning.cause, pass: warning.pass });
    // A row on screen shows this stop inline, so a notice beside it would say it twice.
    if (script === null || !isStopRowShown(script)) {
      raiseRegexNotice();
    }
  };
  return {
    onTurnStarted: (chatId, turn): void => cadence.turnStarted(chatId, [deps.presetOf(chatId) ?? "", turn.provider, turn.model].join(PAIR_SEPARATOR)),
    onWarning: (warning, chatId): void => {
      const now = cadence.warning(chatId, warning);
      if (now === null) {
        return;
      }
      if (now.code === REGEX_NOT_APPLIED_OVERFLOW_CODE) {
        more = now.count;
        if (more > shownMore) {
          raiseRegexNotice();
        }
        return;
      }
      if (now.code === REGEX_SCRIPT_NOT_APPLIED_CODE) {
        // `scriptOf` settles to null on a failed read, so a rejection here is this module's own defect.
        raiseSkipped(now).catch(globalThis.reportError);
        return;
      }
      raise((reader) => warningNotice(now, reader), [now], chatId);
    },
    onTurnSettled: (chatId): void => {
      const drops = cadence.turnSettled(chatId);
      if (drops !== null) {
        raise((reader) => turnDropsNotice(drops, reader), drops, chatId);
      }
    },
  };
}

const BANNED_PHRASES_KNOB = "bannedStrings" satisfies AdjustedKnob;
const WORDS_TARGET = "wordLists" satisfies PresetKnobTarget;
const MAX_CONTEXT_KNOB = "maxContextTokens" satisfies PresetKnobTarget;

/** The preset place that is the way out of this drop, when it has one: a banned phrase the server cannot ban as written is
 *  reworded and a list the library does not hold is re-picked, both in the Words section, and a Max context past the
 *  model's window is lowered. */
function knobToFix(warning: ChatWarning): PresetKnobTarget | undefined {
  if (isUnbannablePhrases(warning) || isMissingList(warning) || isKeptPhrase(warning) || isNameInRoom(warning)) {
    return WORDS_TARGET;
  }
  return warning.code === SETTINGS_ADJUSTED_CODE && warning.adjustment === WARNING_CODE.contextWindowClamped ? MAX_CONTEXT_KNOB : undefined;
}

/** Banned phrases the server cannot ban as written: the preset's list is what to change. */
function isUnbannablePhrases(warning: ChatWarning): boolean {
  return warning.code === SETTINGS_ADJUSTED_CODE && warning.knob === BANNED_PHRASES_KNOB && warning.cause === "sequence";
}

/** A word list or slop list the preset names and the library does not hold. */
function isMissingList(warning: ChatWarning): boolean {
  return warning.code === SETTINGS_ADJUSTED_CODE && warning.cause === "missing-list";
}

/** A ban skipped because it names someone in the room: the preset's Words section holds it or the list it attaches. */
function isNameInRoom(warning: ChatWarning): boolean {
  return warning.code === SETTINGS_ADJUSTED_CODE && warning.cause === "name-in-room";
}

/** Where a stood-down response prefill was written, when the warning names it. */
function prefillHomeOf(warning: ChatWarning): PrefillHome | undefined {
  return warning.code === SETTINGS_ADJUSTED_CODE && warning.adjustment === WARNING_CODE.tailPrefillSuppressedByTools ? warning.prefillHome : undefined;
}

/** A warning that names a word list by id, which only the reader's library can name. */
function namesWordList(warning: ChatWarning): boolean {
  return warning.code === SETTINGS_ADJUSTED_CODE && warning.wordListId !== undefined;
}

/** Banned phrases the server's tokenizer could not check: the connection's tokenize endpoint is what to fix. */
function isUnansweredPhrases(warning: ChatWarning): boolean {
  return warning.code === SETTINGS_ADJUSTED_CODE && warning.knob === BANNED_PHRASES_KNOB && warning.cause === "tokenizer";
}

/** Does this warning name a setting the preset's Params holds? */
function namesParamsSetting(warning: ChatWarning): boolean {
  return warning.code === SETTINGS_ADJUSTED_CODE && adjustmentNamesParamsSetting(warning.adjustment);
}

/** Total over the adjustment classes, so a new class fails `tsc` until it says whether Params can fix it: the rest are
 *  tool, cache and prompt-shape facts of the connection or the turn. */
function adjustmentNamesParamsSetting(adjustment: ChatSettingsAdjustedWarning["adjustment"]): boolean {
  switch (adjustment) {
    case WARNING_CODE.samplingKnobDropped:
    case WARNING_CODE.samplingKnobConflict:
    case WARNING_CODE.samplingKnobClamped:
    case WARNING_CODE.effortDropped:
    case WARNING_CODE.effortClamped:
    case WARNING_CODE.adaptiveBudgetDropped:
    case WARNING_CODE.displayDropped:
    case WARNING_CODE.verbosityDropped:
    case WARNING_CODE.reasoningModeDropped:
    case WARNING_CODE.reasoningMandatoryClamp:
    case WARNING_CODE.reasoningBudgetClamped:
    case WARNING_CODE.effortMayFillOutputCap:
    case WARNING_CODE.contextWindowClamped:
    case WARNING_CODE.carryReasoningDowngraded:
    case "provider_compatibility_mode":
    case WARNING_CODE.toolCallCutByOutputCap:
      return true;
    case WARNING_CODE.dynamicContextDemoted:
    case WARNING_CODE.toolResultErrorDropped:
    case WARNING_CODE.reasoningDroppedForPrefill:
    case WARNING_CODE.prefillReasoningDropped:
    case WARNING_CODE.prefillSuppressedByTools:
    case WARNING_CODE.tailPrefillSuppressedByTools:
    case WARNING_CODE.prefillContinuationLost:
    case WARNING_CODE.toolChoiceDowngraded:
    case WARNING_CODE.toolsWithheldByRoute:
    case WARNING_CODE.cacheControlAdjusted:
    case WARNING_CODE.pinnedRouteFellBack:
    case WARNING_CODE.rowReattachSkipped:
    case WARNING_CODE.historyReshapedForRoleFloor:
      return false;
    default:
      return assertNeverAdjustment(adjustment);
  }
}

function assertNeverAdjustment(adjustment: never): never {
  throw new Error(`namesParamsSetting: unhandled adjustment ${JSON.stringify(adjustment)}`);
}
