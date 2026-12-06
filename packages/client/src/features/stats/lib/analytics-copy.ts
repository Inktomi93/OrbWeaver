// The Insights words a spec locates by, in one leaf that imports only the import-free estimate mark, so a spec's node side
// can import them.

import { ESTIMATE_MARK } from "#src/lib/estimate-mark.ts";

/** Follows a day built from messages with approximate dates. It differs from the estimate mark, because a daily chart
 *  carries both and one glyph must mean one thing there. */
export const APPROX_DATE_MARK = "*";

/** A day's name, marked when its activity includes messages with approximate dates. */
export function approxDateLabel(date: string, approx: boolean): string {
  return approx ? `${date}${APPROX_DATE_MARK}` : date;
}

/** Explains the mark and the aggregates that count approximate messages without a per-bucket mark. */
export const APPROX_DATES_NOTE = `${APPROX_DATE_MARK} marks days with approximate dates. Imported chats can date messages long after the chat began. The rhythm, weekday and hour figures count those messages too.`;

/** The Daily cost chart's key: which days its estimate mark sits on, and that the Familiar's spend is in the bars, so a day can show cost with no replies. */
export const ANALYTICS_COST_PER_DAY_NOTE = `${ESTIMATE_MARK} marks days whose cost includes spend estimated from configured prices. Cost includes the Familiar's spend, so a day with no replies can still show cost.`;

/** The Daily tokens charts' key: what a missing bar means. */
export const ANALYTICS_TOKENS_PER_DAY_NOTE = "Aggregate only. A gap marks a day whose tokens went unrecorded.";

/** The accounting boundary notice every pane keeps visible: its lead, its summary and its disclosure's name. */
export const ACCOUNTING_IDENTITY_TEXT = "Partial accounting: not your provider bill";
export const ACCOUNTING_SUMMARY_TEXT = "Missing prices are omitted; some costs are estimates.";
export const ACCOUNTING_COVERAGE_NAME = "Accounting coverage";

/** The disclosure's paragraphs, in the order they read. The scope paragraph is the library's or one character's. */
export const ACCOUNTING_PRICES_TEXT =
  "Costs sum available compatible prices and omit missing prices. They may include provider-reported prices, configured-rate estimates or subscription-notional estimates, not invoice charges.";

/** The work whose cost the figures count, and the work they leave out, each a short list under its own name. */
export const ACCOUNTING_COUNTED_NAME = "Counted";
export const ACCOUNTING_COUNTED_ITEMS = [
  "Message generations",
  "Image generations",
  "Embedding batches",
  "Compaction",
  "Prompt extraction",
  "Picture captioning",
  "Familiar spend",
] as const;
export const ACCOUNTING_NOT_COUNTED_NAME = "Not counted";
export const ACCOUNTING_NOT_COUNTED_ITEMS = [
  "Memory digests",
  "Generated greetings",
  "Theme naming",
  "Refinery runs",
  "Discovery analysis and distillation",
  "Search-index image analysis",
  "Plugin and automation model calls",
] as const;

export const ACCOUNTING_LIBRARY_TEXT = "Image costs may lack counted samples.";
export const ACCOUNTING_CHARACTER_TEXT = "Character costs cover recorded message generations only; image generation and compaction are library-level activity.";
export const ACCOUNTING_RETENTION_TEXT =
  "Backup and restore keep every counted cost except embedding history. Deleted images can lose their cost records on Recompute.";
export const ACCOUNTING_AVERAGES_TEXT = "Generation averages do not cover every operation. Last active can include chat-setting changes, not just replies.";

/** The scope paragraph, by whether the pane is one character's. */
export function accountingScopeText(characterOnly: boolean): string {
  return characterOnly ? ACCOUNTING_CHARACTER_TEXT : ACCOUNTING_LIBRARY_TEXT;
}

/** The note under a character's name: its figures are aggregates, not a transcript. */
export const ANALYTICS_CHARACTER_IDENTITY_TEXT = "This character · Aggregate only";

/** The Rhythm figures' sentence names the busiest day after this lead. */
export const ANALYTICS_BUSIEST_DAY_LEAD = "Your busiest day was";

/** The analytics list's empty state before any rolled-up activity exists. */
export const ANALYTICS_NO_ACTIVITY_TEXT = "No characters have any rolled-up activity yet.";

/** The foot of the leaderboard while ranked rows remain unloaded: how far the walk has got of the whole ranking. */
export function leaderboardProgressText(loaded: number, total: number): string {
  return `${String(loaded)} of ${String(total)} ranked characters loaded`;
}

/** Said when the next page of the leaderboard fails to load. */
export const ANALYTICS_LEADERBOARD_LOAD_MORE_FAILED_TEXT = "Couldn't load more characters.";
