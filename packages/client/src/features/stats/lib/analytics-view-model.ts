// Pure view-model helpers for the Analytics (stats domain) surfaces — number/duration formatting and
// the chart-family adapters (raw stats rows → @orb/ui BarListItem / HistogramBucket). Split out here,
// free of React and tRPC, so the non-trivial shaping (duration buckets, hour-of-day aggregation,
// weekday labelling) is unit-testable without a mounted surface. Params are inline structural shapes
// (the FacetChips precedent) so the lib never re-spells a stats contract type.
//
// THE NULLABLE FAMILY IS THE HONESTY SEAM (side-eye rail-analytics 2026-08-19). `null` off a stats verb
// means UNRECORDED, never zero (server `substrate/rates.ts`), and every formatter here that can receive
// one renders the em dash — the shape `formatMs` has always had, extended to counts, costs and rates.
// @orb/ui takes PRE-FORMATTED strings by design ("no Intl/number logic in ui"), so the provenance
// decision cannot live in `StatFigure`; it lives in the data and dies here, one layer below the tile.
// A `?? 0` on the way into one of these is the exact defect the seam exists to stop.

import type { TokenProvenance } from "@orb/contracts/chat";
import type { EmbeddingCallTask, EmbeddingInvocationOutcome } from "@orb/contracts/embeddings";
import type { TokenDetails } from "@orb/contracts/inference";
import type { CharacterRowIdentity, EmbeddingCallRow } from "@orb/contracts/stats";
import type { CharacterId, PersonaId } from "@orb/kit/ids";
import { modelDisplayName } from "@orb/kit/model-name";
import { formatUsd, NO_VALUE } from "@orb/kit/strings";
import type { TimeLib } from "@orb/kit/time";
import { MS_PER_HOUR, MS_PER_MINUTE, MS_PER_SECOND } from "@orb/kit/time";
import type { BarListItem } from "@orb/ui/bar-list";
import type { HeatmapMatrix } from "@orb/ui/heatmap";
import type { HistogramBucket } from "@orb/ui/histogram";
import { qualifiedTitleName } from "@orb/ui/list-row";
import { characterRowQualifier, ESTIMATE_MARK, estimateLabel, markEstimate, PROVIDER_WIRE_LABELS } from "#lib";
import { approxDateLabel } from "./analytics-copy.ts";
import { ANALYTICS_COST_LABEL_LEAD, ANALYTICS_COST_SHARE_UNKNOWN, ANALYTICS_SORT_TIME_LABEL } from "./analytics-names.ts";

/** Sun..Sat, index 0 = Sunday — matches the server's `dayOfWeek` / heatmap row ordering.
 *
 */
export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** The leaderboard sort axes — ids MIRROR the server `LEADERBOARD_SORTS` tuple
 * (domain/stats/contract/params), the wire enum `leaderboard.sort` validates against; labels are the
 * client-facing names. One home for both the LIST surface's toggle and the header's shared-cache count key. */
export const ANALYTICS_SORT_OPTIONS = [
  { id: "assistantTurns", label: "Replies" },
  { id: "totalGenTimeMs", label: ANALYTICS_SORT_TIME_LABEL },
  { id: "swipes", label: "Swipes" },
  { id: "lastActivityAt", label: "Recent" },
] as const;

/** The default leaderboard sort — the count header shares this cache key with the list surface's initial
 * query, so the band count never triggers an extra fetch. (The sort-id UNION is derived locally at each
 * consumer via `(typeof ANALYTICS_SORT_OPTIONS)[number]["id"]` — a non-exported alias, per §7.4:
 * an exported type alias belongs in a contract home, but this list-only vocabulary has no cross-boundary
 * consumer.) */
export const ANALYTICS_DEFAULT_SORT = "assistantTurns" as const;

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const THOUSAND = 1000;
const MILLION = 1_000_000;
const PERCENT = 100;
const SECONDS_PRECISION = 1;
const COMPACT_PRECISION = 1;
const HOURS_PER_DAY = 24;
/** `YYYY` is the first four characters of a `YYYY-MM-DD` calendar day. */
const YEAR_KEY_LENGTH = 4;

/** Shared legend for absent accounting and estimates; missing totals are not measured zeros. */
export const UNRECORDED_NOTE = `A dash means unavailable or not applicable. ${ESTIMATE_MARK} marks estimates. Token totals omit missing usage. Mixing available subscription-notional and API prices makes the cost subtotal unavailable.`;

/** Imported transcript activity can be rebuilt; missing provider telemetry cannot. */
export const IMPORTED_ACTIVITY_NOTE =
  "Imported transcripts can appear in Explore before Insights has a rollup. Recompute includes retained chat activity, but imports may not contain tokens, generation time or provider cost; missing telemetry is not zero.";

export const REASONING_LABEL = "Reasoning (of replies + swipes)";
export const THROUGHPUT_LABEL = "Speed (tokens per second)";

/** The latency figures, named in plain words; they sit under Details on both stats surfaces. */
export const LATENCY_LABELS = {
  avgGen: "Average reply time",
  p50Gen: "Median reply time",
  p90Gen: "Slowest 10% of replies",
  avgTtft: "Average wait for the first word",
  p50Ttft: "Median wait for the first word",
  p90Ttft: "Slowest 10% of waits",
} as const;

const ACCOUNTING_ORIGINS = { measured: "Recorded", estimated: "Estimated", unrecorded: "Not recorded" } satisfies Record<TokenProvenance, string>;

/** Accounting labels name token/time provenance, not the origin of a dollar amount. */
export function formatAccountingLabel(label: string, value: number | null, provenance?: TokenProvenance): string {
  const origin = value === null ? "unrecorded" : (provenance ?? "measured");
  return `${label} · ${ACCOUNTING_ORIGINS[origin]}`;
}

/** A cost total, marked as an estimate when any part of it was priced from a route's price rather than reported by the provider. */
export function formatCost(value: number | null, estimatedUsd: number | null): string {
  return markEstimate(formatUsd(value), value !== null && (estimatedUsd ?? 0) > 0);
}

/** The cost label names how much of the total is estimated: all of it, a stated share, none, or unknown for a rollup that
 *  predates the share (a recorded cost with no estimated figure). */
export function formatCostLabel(value: number | null, estimatedUsd: number | null): string {
  if (value === null) {
    return `${ANALYTICS_COST_LABEL_LEAD} · Unavailable`;
  }
  if (estimatedUsd === null) {
    return `${ANALYTICS_COST_LABEL_LEAD} · ${ANALYTICS_COST_SHARE_UNKNOWN}`;
  }
  if (estimatedUsd <= 0) {
    return ANALYTICS_COST_LABEL_LEAD;
  }
  return estimatedUsd >= value
    ? `${ANALYTICS_COST_LABEL_LEAD} · ${ACCOUNTING_ORIGINS.estimated}`
    : `${ANALYTICS_COST_LABEL_LEAD} · includes ${estimateLabel(formatUsd(estimatedUsd), true)}`;
}

/** A human duration: `340ms` · `1.2s` · `3m 20s` · `2h 5m`. Rounding at a unit boundary CARRIES into the
 *  next unit — a value that rounds to 60s reads `1m 0s`, not `60.0s`; 60s-of-remainder reads `Nm+1 0s`, not
 *  `Nm 60s`; 60m-of-remainder reads `Nh+1 0m`. Each tier rounds to its own precision first, then promotes
 *  when the rounded component reaches the next unit, so no out-of-range component is ever printed. */
export function formatDurationMs(ms: number): string {
  if (ms < MS_PER_SECOND) {
    return `${Math.round(ms)}ms`;
  }
  if (ms < MS_PER_MINUTE) {
    const seconds = Number((ms / MS_PER_SECOND).toFixed(SECONDS_PRECISION));
    // A value like 59_999 rounds to 60.0s — fall through to the m/s tier so it reads `1m 0s`.
    if (seconds < SECONDS_PER_MINUTE) {
      return `${seconds.toFixed(SECONDS_PRECISION)}s`;
    }
  }
  if (ms < MS_PER_HOUR) {
    // Round to whole seconds ONCE, then split — a remainder rounding to 60s carries a whole minute.
    const totalSeconds = Math.round(ms / MS_PER_SECOND);
    const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
    const seconds = totalSeconds % SECONDS_PER_MINUTE;
    // A remainder rounding to 60m (e.g. 3_599_999) carries a whole hour — fall through to the h/m tier.
    if (minutes < MINUTES_PER_HOUR) {
      return `${minutes}m ${seconds}s`;
    }
  }
  // Round to whole minutes ONCE, then split — a remainder rounding to 60m carries a whole hour.
  const totalMinutes = Math.round(ms / MS_PER_MINUTE);
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const minutes = totalMinutes % MINUTES_PER_HOUR;
  return `${hours}h ${minutes}m`;
}

/** A nullable millisecond figure — `—` when the metric has no samples yet. */
export function formatMs(ms: number | null): string {
  return ms === null ? NO_VALUE : formatDurationMs(ms);
}

/** A compact count with its noun, singular at exactly one: `1 reply` · `842 replies` · `1.2k replies`. */
export function formatCompactNoun(n: number, one: string, many: string): string {
  return `${formatCompact(n)} ${n === 1 ? one : many}`;
}

/** Compact count: `842` · `1.2k` · `3.4M` (trailing `.0` trimmed). */
export function formatCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs < THOUSAND) {
    return String(Math.round(n));
  }
  if (abs < MILLION) {
    return trimZero((n / THOUSAND).toFixed(COMPACT_PRECISION), "k");
  }
  return trimZero((n / MILLION).toFixed(COMPACT_PRECISION), "M");
}

function trimZero(fixed: string, suffix: string): string {
  return `${fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed}${suffix}`;
}

/** A ratio with one decimal: `1.4` · `0` (trailing `.0` trimmed). */
export function formatDecimal(n: number): string {
  return trimZero(n.toFixed(COMPACT_PRECISION), "");
}

/** A nullable count — `—` when the metric was never recorded (an ST-imported or agent-sdk rollup carries
 *  no token accounting at all, and a `0 tok` there asserts a measurement that never happened). */
export function formatCount(n: number | null, provenance?: TokenProvenance): string {
  if (n === null || provenance === "unrecorded") {
    return NO_VALUE;
  }
  return markEstimate(formatCompact(n), provenance === "estimated");
}

/** A token count WITH its unit, or a bare `—` — the trailing-meta form the dense rows use. The unit rides
 *  inside so an unrecorded row reads `—` and not the nonsense `— tok`. */
export function formatTokens(n: number | null, provenance: TokenProvenance): string {
  if (n === null || provenance === "unrecorded") {
    return NO_VALUE;
  }
  return markEstimate(`${formatCompact(n)} tok`, provenance === "estimated");
}

/** A 0..1 rate as a whole percent: `0.45` → `45%`; `—` when the rate has no measurement behind it, and
 *  `<1%` for a real-but-tiny rate that would otherwise round to the `0%` that reads as "never". */
export function formatPercent(rate: number | null, provenance?: TokenProvenance): string {
  if (rate === null || provenance === "unrecorded") {
    return NO_VALUE;
  }
  const whole = Math.round(rate * PERCENT);
  const value = whole === 0 && rate > 0 ? "<1%" : `${whole}%`;
  return markEstimate(value, provenance === "estimated");
}

/** Throughput's own provenance. It divides output tokens by recorded generation time, so with no recorded
 *  time there is no measurement: the server's `0` there is a division guard. */
export function throughputProvenance(totalGenTimeMs: number, tokensOutProvenance: TokenProvenance): TokenProvenance {
  return totalGenTimeMs > 0 ? tokensOutProvenance : "unrecorded";
}

/** Token-derived throughput with the same provenance spelling as the total it divides. */
export function formatThroughput(rate: number | null, provenance: TokenProvenance): string {
  if (rate === null || provenance === "unrecorded") {
    return NO_VALUE;
  }
  return markEstimate(`${rate.toFixed(1)} t/s`, provenance === "estimated");
}

interface MomentumBarRow extends Readonly<CharacterRowIdentity> {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly delta: number;
}

/** Rising / falling momentum rows → ranked bars (magnitude of the swing; the label carries the sign). A shared name
 *  carries the handle the library row shows, so two characters that share a name read apart in one column or across both. */
export function momentumBarItems(momentum: { readonly rising: readonly MomentumBarRow[]; readonly falling: readonly MomentumBarRow[] }): {
  readonly rising: BarListItem[];
  readonly falling: BarListItem[];
} {
  const bars = (rows: readonly MomentumBarRow[]): BarListItem[] =>
    rows.map((row) => ({ id: row.characterId, label: qualifiedTitleName(row.name, characterRowQualifier(row)), value: Math.abs(row.delta) }));
  return { rising: bars(momentum.rising), falling: bars(momentum.falling) };
}

/** The 7-slot weekday activity vector → labelled bars, Sun..Sat in calendar order. */
export function weekdayBarItems(dayOfWeek: readonly number[]): BarListItem[] {
  return WEEKDAY_LABELS.map((label, index) => ({ label, value: dayOfWeek[index] ?? 0 }));
}

/** The server's 7×24 activity matrix → a `<Heatmap>` matrix: weekday rows (Sun..Sat), hour columns
 * (`00`..`23`). Rows come straight from `dayOfWeek` order; cols are the two-digit hour labels. */
export function activityHeatmapMatrix(matrix: readonly (readonly number[])[]): HeatmapMatrix {
  return {
    rows: [...WEEKDAY_LABELS],
    cols: Array.from({ length: HOURS_PER_DAY }, (_unused, hour) => String(hour).padStart(2, "0")),
    values: WEEKDAY_LABELS.map((_label, dayIndex) => Array.from({ length: HOURS_PER_DAY }, (_hour, hour) => matrix[dayIndex]?.[hour] ?? 0)),
  };
}

/** The time seam's two day forms a daily axis label picks between. */
type DayLabelFormat = Pick<TimeLib, "formatDate" | "formatMonthDay">;

// A viewer-local day as an axis label through the time seam: `Jul 13`, EXCEPT the first bucket of a year,
//  which keeps its year (`Jan 4, 2027`) — a ~1,100-day axis otherwise wraps `Nov 22 → Jan 24` with no mark
//  that a year turned over. `day` is the local `YYYY-MM-DD` key and `start` an instant on it; `prevDay` is
//  the preceding point's key in series order, and its absence (the first bucket) counts as a crossing.

function formatDayLabel(point: { readonly day: string; readonly start: number }, prevDay: string | undefined, format: DayLabelFormat): string {
  const crossesYear = prevDay === undefined || point.day.slice(0, YEAR_KEY_LENGTH) !== prevDay.slice(0, YEAR_KEY_LENGTH);
  return crossesYear ? format.formatDate(point.start) : format.formatMonthDay(point.start);
}

/** The axis label of a point, marked when its day holds approximate message dates. */
function markedDayLabel(
  point: { readonly day: string; readonly start: number; readonly approx: boolean },
  prevDay: string | undefined,
  format: DayLabelFormat,
): string {
  return approxDateLabel(formatDayLabel(point, prevDay, format), point.approx);
}

/** One day of the shared daily axis: what its label needs. */
interface CalendarPoint {
  readonly day: string;
  readonly start: number;
  readonly approx: boolean;
}

/** The calendar → an assistant-turn histogram over the shared day axis. A day without replies is a gap, so the text
 *  equivalent lists the days that had some. */
export function dailyTurnBuckets(calendar: readonly (CalendarPoint & { readonly assistantTurns: number })[], format: DayLabelFormat): HistogramBucket[] {
  return calendar.map((point, index) => ({
    label: markedDayLabel(point, calendar[index - 1]?.day, format),
    count: point.assistantTurns === 0 ? null : point.assistantTurns,
  }));
}

/** The two sides of a call's token count a daily chart draws. */
const TOKEN_SIDES = ["in", "out"] as const;
export type TokenSide = (typeof TOKEN_SIDES)[number];

interface DayTokenCounts {
  readonly tokensIn: number | null;
  readonly tokensInProvenance: TokenProvenance;
  readonly tokensOut: number | null;
  readonly tokensOutProvenance: TokenProvenance;
}

const SIDE_COUNT: Readonly<Record<TokenSide, (point: DayTokenCounts) => { readonly tokens: number | null; readonly provenance: TokenProvenance }>> = {
  in: (point) => ({ tokens: point.tokensIn, provenance: point.tokensInProvenance }),
  out: (point) => ({ tokens: point.tokensOut, provenance: point.tokensOutProvenance }),
};

/** The calendar → one side's token histogram over the shared day axis. A day whose tokens went unrecorded is a gap,
 *  never a zero bar, and only a day whose own count was estimated reads as an estimate (D167). */
export function dailyTokenBuckets(calendar: readonly (CalendarPoint & DayTokenCounts)[], side: TokenSide, format: DayLabelFormat): HistogramBucket[] {
  return calendar.map((point, index) => {
    const { tokens, provenance } = SIDE_COUNT[side](point);
    const label = markedDayLabel(point, calendar[index - 1]?.day, format);
    return tokens === null || provenance === "unrecorded"
      ? { label, count: null }
      : { label, count: tokens, valueLabel: estimateLabel(formatCompact(tokens), provenance === "estimated") };
  });
}

/** The calendar → a cost histogram over the shared day axis. A day with no recorded cost is a gap, and only a day whose
 *  own cost holds an estimated share reads as an estimate (D167). */
export function dailyCostBuckets(
  calendar: readonly (CalendarPoint & { readonly costUsd: number | null; readonly estimatedCostUsd: number | null })[],
  format: DayLabelFormat,
): HistogramBucket[] {
  return calendar.map((point, index) => {
    const label = markedDayLabel(point, calendar[index - 1]?.day, format);
    if (point.costUsd === null) {
      return { label, count: null };
    }
    const valueLabel =
      point.estimatedCostUsd === null
        ? `${formatUsd(point.costUsd)} · ${ANALYTICS_COST_SHARE_UNKNOWN}`
        : estimateLabel(formatUsd(point.costUsd), point.estimatedCostUsd > 0);
    return { label, count: point.costUsd, valueLabel };
  });
}

/** Whether a chart's buckets recorded anything at all, so an all-gap chart gives way to its empty line. */
export function recordsAnyBucket(buckets: readonly HistogramBucket[]): boolean {
  return buckets.some((bucket) => bucket.count !== null);
}

/** Per-model rows → ranked generation-count bars. The axis paints the readable name, which drops the vendor
 *  prefix every model of one provider shares; the whole id stays the tooltip and text-equivalent name. Two
 *  ids that read the same (one model through two routes, two builds of one basename) paint their whole ids
 *  instead, since the readable name would draw them as one bar. */
export function byModelBarItems(rows: readonly { readonly model: string; readonly generations: number }[]): BarListItem[] {
  const readings: Record<string, number> = {};
  for (const row of rows) {
    const reading = modelDisplayName(row.model);
    readings[reading] = (readings[reading] ?? 0) + 1;
  }
  return rows.map((row) => {
    const reading = modelDisplayName(row.model);
    return { label: row.model, ...((readings[reading] ?? 0) > 1 ? {} : { shortLabel: reading }), value: row.generations };
  });
}

/** Persona-usage rows → ranked message-count bars. A shared name carries the qualifier the persona list gives it
 *  (`personaRowQualifiers` over the whole list), so two personas that share a name draw distinct bars. */
export function personaBarItems(
  rows: readonly { readonly personaId: PersonaId; readonly name: string; readonly messageCount: number }[],
  qualifiers: ReadonlyMap<PersonaId, string>,
): BarListItem[] {
  return rows.map((row) => ({ label: qualifiedTitleName(row.name, qualifiers.get(row.personaId)), value: row.messageCount }));
}

/** The heatmap peak cell as a `Tue 21:00` label, or `null` when there's no activity. */
export function formatPeak(peak: { readonly dayOfWeek: number; readonly hour: number } | null): string | null {
  if (peak === null) {
    return null;
  }
  return `${WEEKDAY_LABELS[peak.dayOfWeek] ?? "?"} ${String(peak.hour).padStart(2, "0")}:00`;
}

/** What each paid call was for, in a reader's words. A new task is a `tsc` error here. */
const EMBEDDING_CALL_TASK_LABELS = {
  embed: "Text embedding",
  imageEmbed: "Image embedding",
  rerank: "Rerank",
} as const satisfies Record<EmbeddingCallTask, string>;

/** How a paid call ended. A call recorded before outcomes were kept has none. */
const EMBEDDING_CALL_OUTCOME_LABELS = {
  completed: "Completed",
  failed: "Failed",
} as const satisfies Record<EmbeddingInvocationOutcome, string>;

/** The note on a call whose connection has since been deleted. */
const EMBEDDING_CALL_CONNECTION_GONE = "connection removed";

/** One call's detail line: its task, how many inputs it carried and what kind, the connection it ran under, the provider behind it
 *  and the backend the call ran over. */
export function embeddingCallSubtitle(
  call: Pick<EmbeddingCallRow, "task" | "inputCount" | "inputModalities" | "connectionLabel" | "provider" | "wire">,
): string {
  const count = `${call.inputCount} ${call.inputCount === 1 ? "input" : "inputs"}`;
  const inputs = call.inputModalities.length === 0 ? count : `${count} (${call.inputModalities.join(", ")})`;
  return `${EMBEDDING_CALL_TASK_LABELS[call.task]} · ${inputs} · ${call.connectionLabel ?? EMBEDDING_CALL_CONNECTION_GONE} · ${call.provider} · ${PROVIDER_WIRE_LABELS[call.wire]}`;
}

/** The provider's token split by kind of input, or `null` when it reported none. The lists may be partial, so no total is derived. */
export function embeddingCallTokenSplit(details: TokenDetails | null): string | null {
  if (details === null) {
    return null;
  }
  const sides = [
    { label: "In", entries: details.input ?? [] },
    { label: "Out", entries: details.output ?? [] },
  ].filter((side) => side.entries.length > 0);
  if (sides.length === 0) {
    return null;
  }
  return sides.map((side) => `${side.label}: ${side.entries.map((entry) => `${entry.modality} ${entry.tokens}`).join(", ")}`).join(" · ");
}

/** One call's outcome, or the plain statement that none was kept. */
export function embeddingCallOutcome(outcome: EmbeddingInvocationOutcome | null): string {
  return outcome === null ? "Outcome not recorded" : EMBEDDING_CALL_OUTCOME_LABELS[outcome];
}
