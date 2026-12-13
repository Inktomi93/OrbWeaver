// The accessible names the Insights leaderboard list prints, in one import-free module so a spec's node side can import them.

/** The Insights context pane's per-model tab, and the list of models inside it. */
export const ANALYTICS_MODELS_NAME = "Models";

/** The Insights context pane's per-persona tab, and the breakdown list inside it. */
export const ANALYTICS_PERSONAS_NAME = "Personas";

/** The Insights context pane's calendar tab. */
export const ANALYTICS_TIME_NAME = "Time";

/** The character leaderboard's list. */
export const ANALYTICS_LEADERBOARD_NAME = "Character leaderboard";

/** The Insights headings and chart names a spec locates a figure by. */
export const ANALYTICS_ALL_TIME_HEADING = "All-time totals";
export const ANALYTICS_ACTIVITY_HEADING = "Activity";
export const ANALYTICS_RHYTHM_HEADING = "Rhythm";
export const ANALYTICS_GENERATIONS_HEADING = "Generations";
export const ANALYTICS_GENERATIONS_BY_MODEL_NAME = "Generations by model";
export const ANALYTICS_EMBEDDING_CALLS_HEADING = "Embedding calls";
export const ANALYTICS_EMBEDDING_CALLS_NAME = "Recent embedding calls";
export const ANALYTICS_EMBEDDING_CALLS_READ_LABEL = "the embedding calls";
export const ANALYTICS_REPLY_SPEED_HEADING = "Reply speed (all models)";
export const ANALYTICS_TURNS_PER_DAY_NAME = "Assistant turns per day";
export const ANALYTICS_INPUT_TOKENS_PER_DAY_NAME = "Input tokens per day";
export const ANALYTICS_COST_PER_DAY_NAME = "Cost per day";
/** The word every cost figure's label opens with, before what share of it was estimated. */
export const ANALYTICS_COST_LABEL_LEAD = "Cost";

/** Names a recorded cost whose rollup predates the estimated share, so nothing says how much of it was priced from a route. */
export const ANALYTICS_COST_SHARE_UNKNOWN = "estimate share unknown";
export const ANALYTICS_TOKENS_PER_DAY_NAME = "Output tokens per day";

/** The daily charts' text-equivalent columns: the day, then what each chart counts on it. */
export const ANALYTICS_DAY_COLUMN = "Day";
export const ANALYTICS_REPLIES_COLUMN = "Replies";
export const ANALYTICS_TOKENS_COLUMN = "Tokens";
export const ANALYTICS_COST_COLUMN = "Cost";

/** A leaderboard sort segment, named for the order it picks. */
export function analyticsSortName(sort: string): string {
  return `Sort by ${sort}`;
}

/** What failed to load, said by the leaderboard's read. */
export const ANALYTICS_LEADERBOARD_READ_LABEL = "the leaderboard";

/** The note on a tab that cannot narrow to the opened character: the scope, then the tab's own reason. */
export function libraryScopeNotice(reason: string): string {
  return `Whole library: not just the character you opened. ${reason}`;
}

/** Why the Models tab reads the whole library. */
export const ANALYTICS_MODELS_SCOPE_REASON = "Model usage is rolled up per model, with no per-character breakdown to narrow to.";

/** The leaderboard's sort by total generation time. */
export const ANALYTICS_SORT_TIME_LABEL = "Time";
