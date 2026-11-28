// The display pass's notice copy: one notice for every regex script stopped this session, and one for a
// browser that cannot run display scripts at all.

/** Why the display pass stopped a script. */
export const DISPLAY_STOP_REASONS = ["slow", "oversize"] as const;
export type DisplayStopReason = (typeof DISPLAY_STOP_REASONS)[number];

export function displayScriptsStoppedTitle(count: number): string {
  return count === 1 ? "A regex script was stopped" : `${count} regex scripts were stopped`;
}

/** What a stopped script did, as a clause after its name: the notice and the roster row say it the same way. */
export function displayStopWhat(reason: DisplayStopReason): string {
  return reason === "slow" ? "ran too long on a message" : "made too much text from a message";
}

/** `fix` is the reader's next step, which only the room can name. */
export function displayScriptsStoppedDescription(latestName: string, reason: DisplayStopReason, count: number, fix?: string): string {
  const what = displayStopWhat(reason);
  const who = count === 1 ? `"${latestName}"` : `The latest, "${latestName}",`;
  const stop = `${who} ${what}, so messages show without it. It is off on this device until you reload, and then it is tried again.`;
  return fix === undefined ? stop : `${stop} ${fix}`;
}

export const DISPLAY_SCRIPTS_UNAVAILABLE_TITLE = "Regex scripts cannot run here";
export const DISPLAY_SCRIPTS_UNAVAILABLE_DESCRIPTION = "This browser could not start them, so messages show without your on-screen regex scripts.";
