// The board's analysis view as a pure function: counts of the live items, their age from git history, and the
// landings per day. `ops/board.ts` gathers the items, the plan order and the history; this file only counts and
// renders. A landing is an item file git shows deleted that is not on the tree now; its day is the commit's.
import type { ChallengeAxis, ChallengeScores, ItemState, PlanState, WorkItem } from "../contract/types.ts";
import { CHALLENGE_AXES, CHALLENGE_RANKS, STATS_OLDEST_SHOWN } from "../contract/vocab.ts";
import { parseScores } from "./items.ts";
import { padId } from "./names.ts";
import { planOrder } from "./plan-order.ts";

/** The day each item id was first added under `docs/work/` and the day a landing commit last deleted it, `YYYY-MM-DD`. */
export interface ItemHistory {
  readonly added: ReadonlyMap<number, string>;
  readonly landed: ReadonlyMap<number, string>;
}

interface Count {
  readonly key: string;
  readonly count: number;
}

export interface AgedItem {
  readonly id: number;
  readonly title: string;
  readonly priority: string | null;
  /** The day the item's file first reached git; null for an item not committed yet. */
  readonly added: string | null;
  readonly days: number | null;
}

interface StatusRow {
  readonly status: ItemState;
  readonly byPriority: readonly Count[];
  readonly total: number;
}

export interface BoardStats {
  readonly live: number;
  readonly statusByPriority: readonly StatusRow[];
  readonly byPlan: readonly Count[];
  readonly byChallenge: readonly Count[];
  readonly byLane: readonly Count[];
  readonly unranked: number;
  /** Live items whose frontmatter carries the five axis scores. */
  readonly unscored: number;
  /** The mean of each axis over the scored items, to one decimal; null when nothing is scored. */
  readonly byAxis: readonly { readonly key: ChallengeAxis; readonly average: number | null }[];
  readonly oldestOpen: readonly { readonly priority: string; readonly items: readonly AgedItem[] }[];
  readonly age: { readonly oldest: AgedItem | null; readonly medianDays: number | null };
  readonly landings: { readonly days: number; readonly total: number; readonly perDay: readonly { readonly date: string; readonly count: number }[] };
}

/** The live states in column order; a done item is deleted, so none is counted. */
const LIVE_STATES = ["open", "doing", "blocked"] as const satisfies readonly ItemState[];
const PRIORITY_COLUMNS = ["P0", "P1", "P2", "P3"];
const TRIAGE = "triage";
const NO_PLAN = "none";
const OLDEST_PRIORITIES = ["P1", "P2"];
const MS_PER_DAY = 86_400_000;
const LABEL_WIDTH = 8;
const CELL_WIDTH = 7;

function dayNumber(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / MS_PER_DAY);
}

function isoDay(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, "YYYY-MM-DD".length);
}

function tally(keys: readonly string[], order: readonly string[]): readonly Count[] {
  const counts = new Map<string, number>();
  for (const key of keys) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rest = [...counts.keys()].filter((key) => !order.includes(key)).toSorted((left, right) => left.localeCompare(right));
  return [...order.filter((key) => counts.has(key)), ...rest].map((key) => ({ key, count: counts.get(key) ?? 0 }));
}

function aged(item: WorkItem, history: ItemHistory, today: string): AgedItem {
  const added = history.added.get(item.id) ?? null;
  return { id: item.id, title: item.title, priority: item.priority, added, days: added === null ? null : dayNumber(today) - dayNumber(added) };
}

/** Oldest first; an item with no commit yet is the newest. */
function byAge(left: AgedItem, right: AgedItem): number {
  return (right.days ?? -1) - (left.days ?? -1) || left.id - right.id;
}

function median(values: readonly number[]): number | null {
  const sorted = values.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle];
  const low = sorted[middle - 1];
  if (high === undefined) {
    return null;
  }
  return sorted.length % 2 === 1 || low === undefined ? high : Math.round((low + high) / 2);
}

function landings(live: ReadonlySet<number>, history: ItemHistory, today: string, days: number): BoardStats["landings"] {
  const landed = [...history.landed].filter(([id]) => !live.has(id)).map(([, date]) => date);
  const last = dayNumber(today);
  const perDay = Array.from({ length: days }, (_, back) => {
    const date = isoDay(last - (days - 1 - back));
    return { date, count: landed.filter((landedOn) => landedOn === date).length };
  });
  return { days, total: perDay.reduce((sum, day) => sum + day.count, 0), perDay };
}

/** What the counts read: the items, the plans for their order, git's history of the work tree, today's date and the landing window. */
export interface StatsInput {
  readonly items: readonly WorkItem[];
  readonly plans: readonly PlanState[];
  readonly history: ItemHistory;
  readonly today: string;
  readonly days: number;
}

export function computeStats({ items, plans, history, today, days }: StatsInput): BoardStats {
  const live = items.filter((item) => item.state !== "done");
  const priorityKey = (item: WorkItem): string => item.priority ?? TRIAGE;
  const everyColumn = [
    ...PRIORITY_COLUMNS,
    TRIAGE,
    ...[...new Set(live.flatMap((item) => item.priority ?? []))].filter((priority) => !PRIORITY_COLUMNS.includes(priority)).toSorted(),
  ];
  const statusByPriority = LIVE_STATES.map((status) => {
    const members = live.filter((item) => item.state === status);
    const counts = new Map(tally(members.map(priorityKey), everyColumn).map((count) => [count.key, count.count] as const));
    return { status, byPriority: everyColumn.map((key) => ({ key, count: counts.get(key) ?? 0 })), total: members.length };
  });
  const ages = live.map((item) => aged(item, history, today));
  const open = live.filter((item) => item.state === "open").map((item) => aged(item, history, today));
  const dated = ages.flatMap((entry) => (entry.days === null ? [] : [entry.days]));
  return {
    live: live.length,
    statusByPriority,
    byPlan: tally(
      live.map((item) => item.plan ?? NO_PLAN),
      [...planOrder(plans), NO_PLAN],
    ),
    byChallenge: CHALLENGE_RANKS.map((rank) => ({ key: rank, count: live.filter((item) => item.challenge === rank).length })),
    byLane: tally(
      live.flatMap((item) => item.lane ?? []),
      [],
    ),
    unranked: live.filter((item) => !CHALLENGE_RANKS.some((rank) => rank === item.challenge)).length,
    unscored: live.filter((item) => item.scores === null).length,
    byAxis: CHALLENGE_AXES.map((key, index) => {
      const axes = live
        .flatMap((item) => (item.scores === null ? [] : [parseScores(item.scores)]))
        .filter((scores): scores is ChallengeScores => scores !== null);
      const average = axes.length === 0 ? null : Math.round((axes.reduce((sum, scores) => sum + (scores[index] ?? 0), 0) / axes.length) * 10) / 10;
      return { key, average };
    }),
    oldestOpen: OLDEST_PRIORITIES.map((priority) => ({
      priority,
      items: open
        .filter((entry) => entry.priority === priority)
        .toSorted(byAge)
        .slice(0, STATS_OLDEST_SHOWN),
    })),
    age: { oldest: ages.toSorted(byAge)[0] ?? null, medianDays: median(dated) },
    landings: landings(new Set(live.map((item) => item.id)), history, today, days),
  };
}

function countLines(title: string, counts: readonly Count[]): readonly string[] {
  return [title, ...(counts.length === 0 ? [`  no ${title}`] : counts.map(({ key, count }) => `  ${key} ${String(count)}`))];
}

function agedLine(entry: AgedItem): string {
  const age = entry.days === null ? "not committed yet" : `${String(entry.days)}d, added ${entry.added ?? ""}`;
  return `  ${padId(entry.id)} (${age}) ${entry.title}`;
}

/** The stats as the lines `pnpm doc stats` prints. */
export function statsLines(stats: BoardStats): readonly string[] {
  const columns = stats.statusByPriority[0]?.byPriority.map(({ key }) => key) ?? [];
  const label = (text: string): string => text.padEnd(LABEL_WIDTH);
  const cell = (text: string): string => text.padStart(CELL_WIDTH);
  const header = `  ${label("status")}${columns.map(cell).join("")}${cell("total")}`;
  const rows = stats.statusByPriority.map(
    (row) => `  ${label(row.status)}${row.byPriority.map(({ count }) => cell(String(count))).join("")}${cell(String(row.total))}`,
  );
  const oldest = stats.oldestOpen.flatMap(({ priority, items }) => [
    `oldest open ${priority}`,
    ...(items.length === 0 ? [`  no open ${priority} item`] : items.map(agedLine)),
  ]);
  return [
    `live items ${String(stats.live)}`,
    "status by priority",
    header,
    ...rows,
    ...countLines("by plan, in work order", stats.byPlan),
    ...countLines("by challenge", stats.byChallenge),
    ...countLines("by lane", stats.byLane),
    `unranked ${String(stats.unranked)}`,
    `scores ${String(stats.live - stats.unscored)} scored, ${String(stats.unscored)} unscored`,
    `axes  ${stats.byAxis.map(({ key, average }) => `${key} ${average === null ? "none" : average.toFixed(1)}`).join(" · ")}`,
    ...oldest,
    "age from git history",
    stats.age.oldest === null ? "  no items" : `  oldest ${agedLine(stats.age.oldest).trim()}`,
    `  median ${stats.age.medianDays === null ? "none" : `${String(stats.age.medianDays)}d`}`,
    `landings, last ${String(stats.landings.days)} days: ${String(stats.landings.total)}`,
    ...stats.landings.perDay.map(({ date, count }) => `  ${date} ${String(count)}`),
  ];
}
