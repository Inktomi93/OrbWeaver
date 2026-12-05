// The words for the fit's room: what bounds it, and what separates it from that limit. The Preview bar and
// the transcript divider both read these, so the two surfaces name the same numbers the same way.

import type { ContextFitPreview, ContextLimit } from "@orb/contracts/chat";
import type { FactSource } from "@orb/contracts/inference";
import { groupThousands } from "@orb/kit/strings";
import type { TokenCountMechanism } from "@orb/kit/tokens";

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
    return `${head} of your ${groupThousands(limit.tokens)}-token cap. ${reply}.`;
  }
  const margin = limit.tokens - reserveOutputTokens - room;
  const window = isPresetWindow(limit) ? `the ${presetWindowFigure(limit.tokens)} your preset sets` : `this model's ${groupThousands(limit.tokens)} tokens`;
  return `${head} of ${window}. ${reply} and ${groupThousands(margin)} are a safety margin for token-count error.`;
}

/** Is the limit the window a preset's Max context set? The preset's number won the window's fact, so the room is the
 *  user's choice and not the model's statement. */
function isPresetWindow(limit: ContextLimit | null): boolean {
  return limit?.kind === "window" && limit.source === PRESET_WINDOW_SOURCE;
}

const PRESET_WINDOW_SOURCE = "preset-window" satisfies FactSource;

/** The preset knob that set the window, named after its figure wherever a readout states it. */
export const PRESET_WINDOW_NAME = "Max context tokens";

// The preset's own number beside the knob's name: the room is smaller than the window, so the name never sits on the room.
function presetWindowFigure(tokens: number): string {
  return `${groupThousands(tokens)} ${PRESET_WINDOW_NAME}`;
}

/** The no-room line, stated where a ratio would read "of 1". */
export function noRoomLine(limit: ContextLimit, reserveOutputTokens: number): string {
  return `No room for history: the reply (${groupThousands(reserveOutputTokens)}) is larger than the context limit (${groupThousands(limit.tokens)}). Only the newest message is sent.`;
}

/** What a count is called beside its figure. Total over the mechanisms, so a new one fails `tsc` until it has words. */
const COUNT_NAMES: Readonly<Record<TokenCountMechanism, string>> = { endpoint: "measured count", "quad-chars": "estimated count" };

/** The label that sits beside a figure, saying whether the connection's tokenizer measured it or it is the estimate. */
export function countName(mechanism: TokenCountMechanism): string {
  return COUNT_NAMES[mechanism];
}

/** The Preview's line on how its figures were counted: the history is the row a tokenizer can measure, and every other
 *  source is always the estimate. */
export function countGloss(mechanism: TokenCountMechanism): string {
  switch (mechanism) {
    case "endpoint":
      return "The history is counted by this connection's tokenizer. Every other source is an estimate.";
    case "quad-chars":
      return "These counts are estimates, about four characters to a token. This connection has no tokenizer to measure them with.";
    default:
      return assertNeverMechanism(mechanism);
  }
}

function assertNeverMechanism(mechanism: never): never {
  throw new Error(`countGloss: unhandled count mechanism ${JSON.stringify(mechanism)}`);
}

// The divider's segment naming the preset's window by its own figure, or nothing on any other limit.
function presetWindowSegment(limit: ContextLimit | null): string {
  return limit !== null && isPresetWindow(limit) ? ` · under your ${presetWindowFigure(limit.tokens)}` : "";
}

/** The context-boundary divider's budget line: the system prompt plus kept history against the fit's room, the
 *  same pair the Preview bar draws. A ratio is drawn ONLY against a real room: when the window is a fallback
 *  guess (`ceilingEstimated`) the line names the window unknown (D41 no-silent-degrade), and when the reply
 *  outgrows the limit it says only the newest message fits instead of a ratio against 1. */
export function contextFitLabel(fit: ContextFitPreview): string {
  const reply = `${groupThousands(fit.reserveOutputTokens)} for the reply`;
  const counted = countName(fit.countMechanism);
  const outgrown = limitOutgrownByReply(fit.limit, fit.reserveOutputTokens);
  if (outgrown !== null) {
    return `Only the newest message fits · reply ${groupThousands(fit.reserveOutputTokens)} > limit ${groupThousands(outgrown.tokens)}`;
  }
  return fit.ceilingEstimated
    ? `${groupThousands(fit.usedTokens)} · window unknown · ${counted} · ${reply}`
    : `${groupThousands(fit.usedTokens)} of ${groupThousands(fit.ceilingTokens)}${presetWindowSegment(fit.limit)} · ${counted} · ${reply}`;
}
