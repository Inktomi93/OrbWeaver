// The words for the fit's room: what bounds it, and what separates it from that limit. The Preview bar and
// the transcript divider both read these, so the two surfaces name the same numbers the same way.

import type { ContextFitPreview, ContextLimit, ReportedContextFill } from "@orb/contracts/chat";
import type { FactSource } from "@orb/contracts/inference";
import { groupThousands } from "@orb/kit/strings";
import { MAX_CONTEXT_NAME, REPORTED_CONTEXT_FILL_LABEL, TOKEN_COUNT_WORDS } from "#lib";

/** The limit when the reply reserve is at least it — no history fits beside the reply and only the newest
 *  message is sent — else `null`. */
export function limitOutgrownByReply(limit: ContextLimit | null, reserveOutputTokens: number): ContextLimit | null {
  return limit !== null && limit.tokens <= reserveOutputTokens ? limit : null;
}

/** The explainer under the bar: the room, the limit it comes from, the reply reserve and, on a model window, the
 *  safety margin for token-count error (the limit less the reserve and the room). */
export function roomExplainer(room: number, limit: ContextLimit, reserveOutputTokens: number): string {
  const head = `Room for prompt and history: ${groupThousands(room)}`;
  const reply = `${groupThousands(reserveOutputTokens)} are held for the reply`;
  if (limit.kind === "cap") {
    return `${head} of your ${presetWindowFigure(limit.tokens)}. ${reply}.`;
  }
  const margin = limit.tokens - reserveOutputTokens - room;
  const window = isPresetWindow(limit) ? `your ${presetWindowFigure(limit.tokens)}` : `this model's ${groupThousands(limit.tokens)} tokens`;
  return `${head} of ${window}. ${reply} and ${groupThousands(margin)} are a safety margin for token-count error.`;
}

/** Is the limit the window a preset's Max context set? The preset's number won the window's fact, so the room is the
 *  user's choice and not the model's statement. */
function isPresetWindow(limit: ContextLimit | null): boolean {
  return limit?.kind === "window" && limit.source === PRESET_WINDOW_SOURCE;
}

const PRESET_WINDOW_SOURCE = "preset-window" satisfies FactSource;

// The preset's own number beside the knob's name: the room is smaller than the window, so the name never sits on the room.
function presetWindowFigure(tokens: number): string {
  return `${groupThousands(tokens)} ${MAX_CONTEXT_NAME}`;
}

/** The no-room line, stated where a ratio would read "of 1". */
export function noRoomLine(limit: ContextLimit, reserveOutputTokens: number): string {
  return `No room for history: the reply (${groupThousands(reserveOutputTokens)}) is larger than the context limit (${groupThousands(limit.tokens)}). Only the newest message is sent.`;
}

/** The context-boundary divider's budget line, one string per segment: the system prompt plus kept history against the
 *  fit's room, the same pair the Preview bar draws. The divider keeps each segment whole when it wraps. A ratio is drawn
 *  ONLY against a real room: when the window is a fallback guess (`ceilingEstimated`) the line names the window unknown
 *  (D41 no-silent-degrade), and when the reply outgrows the limit it says only the newest message fits instead of a
 *  ratio against 1. When the runtime that ran the last reply reported its own context fill (a Claude subscription turn),
 *  the line draws that figure against the runtime's window and says it was reported, in place of the fit's count. */
export function contextFitSegments(fit: ContextFitPreview, reported: ReportedContextFill | null): readonly string[] {
  const reply = `${groupThousands(fit.reserveOutputTokens)} for the reply`;
  const counted = TOKEN_COUNT_WORDS[fit.countMechanism].label;
  const outgrown = limitOutgrownByReply(fit.limit, fit.reserveOutputTokens);
  if (outgrown !== null) {
    return ["Only the newest message fits", `reply ${groupThousands(fit.reserveOutputTokens)} > limit ${groupThousands(outgrown.tokens)}`];
  }
  if (reported !== null) {
    return [`${groupThousands(reported.used)} of ${groupThousands(reported.window)}`, REPORTED_CONTEXT_FILL_LABEL, reply];
  }
  if (fit.ceilingEstimated) {
    return [groupThousands(fit.usedTokens), "window unknown", counted, reply];
  }
  const used = `${groupThousands(fit.usedTokens)} of ${groupThousands(fit.ceilingTokens)}`;
  // The preset's own window, named by its figure, or nothing on any other limit.
  return fit.limit !== null && isPresetWindow(fit.limit)
    ? [used, `under your ${presetWindowFigure(fit.limit.tokens)}`, counted, reply]
    : [used, counted, reply];
}
