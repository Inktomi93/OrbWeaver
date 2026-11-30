// The log viewer's names. A zero-import leaf, so a spec's node side reads them without loading the primitive.

/** The log region's name when its surface gives it none. */
export const UNNAMED_LOG_NAME = "Log entries";

/** The lines an output line shows before it folds: tool and code output collapses past this, prose never does. */
export const LOG_FOLD_LINES = 12;

/** The control that unfolds an output line, with how many lines it holds. */
export function logUnfoldName(lines: number): string {
  return `Show all ${String(lines)} lines`;
}

/** The control that folds an unfolded output line again. */
export const LOG_FOLD_NAME = "Show fewer lines";
