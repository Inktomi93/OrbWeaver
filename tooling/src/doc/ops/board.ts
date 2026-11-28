// The read verbs over the items: `overview` (the column view, every state named with its count so an
// empty column is a fact and not an omission), `overview --by <field>` (the same live items grouped by one
// field, every group named with its count), `search` (the filter's items as lines or JSON), `next` (the open ranked
// items to build, in plan order), `stats` (counts, ages and landings, the last two read from git history) and `drift`
// (the orchestrator nag over resolved git facts, the plans' lifecycle included).
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { ChallengeRank, DriftFacts, DriftMode, OverviewFilter, OverviewGroup, PlanState, WorkItem } from "../contract/types.ts";
import { CHALLENGE_RANKS, PARKED, PLAN_KIND } from "../contract/vocab.ts";
import { closesTrailer, driftLines, driftSummaryLines, planWakeConditions, wakeConditions } from "../lib/drift.ts";
import { splitDocument } from "../lib/frontmatter-write.ts";
import { parseRank, planSlugOf } from "../lib/indexes.ts";
import { isChallengeRank } from "../lib/items.ts";
import { basenameOf, padId } from "../lib/names.ts";
import { planOrder } from "../lib/plan-order.ts";
import type { BoardStats } from "../lib/stats.ts";
import { computeStats } from "../lib/stats.ts";
import { templateItemFlags } from "../lib/templates.ts";
import { loadItems } from "./items.ts";
import { closingCommits, governedPaths, itemHistory, pathExists, readDoc, root, today, unmergedBranches, workFileNamesAt, worktreeBranches } from "./tree.ts";

refuseDirectInvocation(import.meta.url, "pnpm doc <overview|drift>");

const STATES: readonly WorkItem["state"][] = ["open", "doing", "blocked", "done"];

function tail(item: WorkItem): string {
  if (item.state === "doing") {
    return item.lane ?? "";
  }
  if (item.state === "blocked") {
    return item.blocked ?? "";
  }
  return item.area ?? "";
}

/** Open items sort triage (no priority) first, then by priority, then by id; the rest by id. */
function ordered(items: readonly WorkItem[]): readonly WorkItem[] {
  return items.toSorted((left, right) => {
    if (left.state === "open" && right.state === "open" && (left.priority === null) !== (right.priority === null)) {
      return left.priority === null ? -1 : 1;
    }
    return (left.priority ?? "").localeCompare(right.priority ?? "") || left.id - right.id;
  });
}

const UNFILTERED: OverviewFilter = { ids: [], states: [], area: null, plan: null, challenges: [], lane: null, priority: null, kind: null, text: null };

function namedStates(filter: OverviewFilter): readonly WorkItem["state"][] {
  return filter.states.length === 0 ? STATES : STATES.filter((state) => filter.states.some((named) => named === state));
}

/** Whether the item's file holds every word of `text`, in any letter case. */
function holdsText(item: WorkItem, text: string, repoRoot: string): boolean {
  const source = readDoc(item.path, repoRoot).source.toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== "")
    .every((word) => source.includes(word));
}

/** The items every field filter keeps; the state filter picks the columns. */
function filtered(items: readonly WorkItem[], filter: OverviewFilter, repoRoot: string): readonly WorkItem[] {
  return items.filter(
    (item) =>
      (filter.ids.length === 0 || filter.ids.includes(item.id)) &&
      (filter.area === null || item.area === filter.area) &&
      (filter.plan === null || item.plan === filter.plan) &&
      (filter.lane === null || item.lane === filter.lane) &&
      (filter.priority === null || item.priority === filter.priority) &&
      (filter.kind === null || item.kind === filter.kind) &&
      (filter.challenges.length === 0 || filter.challenges.some((rank) => rank === item.challenge)) &&
      (filter.text === null || holdsText(item, filter.text, repoRoot)),
  );
}

function itemLine(item: WorkItem, extra: string): string {
  return `  ${padId(item.id)} [${item.priority ?? "triage"}] ${item.title}${item.plan === null ? "" : ` {${item.plan}}`}${extra === "" ? "" : ` (${extra})`}`;
}

function overviewLines(items: readonly WorkItem[], filter: OverviewFilter, repoRoot: string): readonly string[] {
  const lines: string[] = [];
  const kept = filtered(items, filter, repoRoot);
  for (const state of namedStates(filter)) {
    const bucket = ordered(kept.filter((item) => item.state === state));
    lines.push(`${state} (${String(bucket.length)})`);
    if (state === "done") {
      continue;
    }
    for (const item of bucket) {
      lines.push(itemLine(item, tail(item)));
    }
  }
  return lines;
}

export function overview(repoRoot = root, filter = UNFILTERED): readonly string[] {
  return overviewLines(loadItems(repoRoot), filter, repoRoot);
}

const UNRANKED = "unranked";
/** The header of the group whose field is empty; an item with no priority is in triage. */
const UNSET = "none";
const TRIAGE = "triage";

/** The header gist per rank; `docs/law/challenge-rating.md` scores what earns each one. */
function challengeGist(rank: ChallengeRank): string {
  switch (rank) {
    case "D":
      return "mechanical";
    case "C":
      return "contained";
    case "B":
      return "standard build";
    case "A":
      return "hard build";
    case "S":
      return "high risk";
    case "SS":
      return "design fork first";
    case "SSS":
      return "owner ruling first";
    default:
      return assertNeverRank(rank);
  }
}

function assertNeverRank(rank: never): never {
  throw new Error(`unhandled challenge rank ${String(rank)}`);
}

/** An item line that names its state, for a view that mixes states. */
function statedLine(item: WorkItem): string {
  return itemLine(item, [item.state, tail(item)].filter((part) => part !== "").join(": "));
}

/** A group's member lines: states in column order, each state sorted as its column is. */
function groupLines(members: readonly WorkItem[], states: readonly WorkItem["state"][]): readonly string[] {
  return states.flatMap((state) => ordered(members.filter((item) => item.state === state)).map(statedLine));
}

/** Open, doing and blocked items grouped by challenge rank, easiest first, the unranked last. A rank
 *  filter shows only the named ranks, so it drops the unranked group too. */
function challengeLines(live: readonly WorkItem[], states: readonly WorkItem["state"][], filter: OverviewFilter): readonly string[] {
  const ranks = filter.challenges.length === 0 ? CHALLENGE_RANKS : CHALLENGE_RANKS.filter((rank) => filter.challenges.includes(rank));
  const lines = ranks.flatMap((rank) => {
    const members = groupLines(
      live.filter((item) => item.challenge === rank),
      states,
    );
    return [`${rank} ${challengeGist(rank)} (${String(members.length)})`, ...members];
  });
  if (filter.challenges.length > 0) {
    return lines;
  }
  const unranked = groupLines(
    live.filter((item) => !CHALLENGE_RANKS.some((rank) => rank === item.challenge)),
    states,
  );
  return [...lines, `${UNRANKED} (${String(unranked.length)})`, ...unranked];
}

type FieldGroup = Exclude<OverviewGroup, "challenge">;

/** The group values in board order: plans in work order (rank, then slug), every other field by name. */
function groupValues(live: readonly WorkItem[], by: FieldGroup, repoRoot: string): readonly string[] {
  const values = [...new Set(live.flatMap((item) => item[by] ?? []))];
  if (by !== "plan") {
    return values.toSorted((left, right) => left.localeCompare(right));
  }
  const ranks = new Map(loadPlans(repoRoot).map((plan) => [plan.slug, plan.rank ?? Number.MAX_SAFE_INTEGER] as const));
  return values.toSorted(
    (left, right) => (ranks.get(left) ?? Number.MAX_SAFE_INTEGER) - (ranks.get(right) ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right),
  );
}

/** Live items grouped by one field, each value with its count, the items with the field empty last. */
function fieldLines(live: readonly WorkItem[], states: readonly WorkItem["state"][], by: FieldGroup, repoRoot: string): readonly string[] {
  const lines = groupValues(live, by, repoRoot).flatMap((value) => {
    const members = groupLines(
      live.filter((item) => item[by] === value),
      states,
    );
    return [`${value} (${String(members.length)})`, ...members];
  });
  const unset = groupLines(
    live.filter((item) => item[by] === null),
    states,
  );
  return [...lines, `${by === "priority" ? TRIAGE : UNSET} (${String(unset.length)})`, ...unset];
}

/** Open, doing and blocked items grouped by `by`. Inside a group, states run in column order. */
export function overviewBy(by: OverviewGroup, repoRoot = root, filter = UNFILTERED): readonly string[] {
  const states = namedStates(filter).filter((state) => state !== "done");
  const live = filtered(loadItems(repoRoot), filter, repoRoot).filter((item) => states.includes(item.state));
  return by === "challenge" ? challengeLines(live, states, filter) : fieldLines(live, states, by, repoRoot);
}

/** The items the filter keeps, by id; a state filter of none keeps every state. */
export function searchItems(repoRoot = root, filter = UNFILTERED): readonly WorkItem[] {
  const states = namedStates(filter);
  return filtered(loadItems(repoRoot), filter, repoRoot)
    .filter((item) => states.includes(item.state))
    .toSorted((left, right) => left.id - right.id);
}

/** `search`: one stated line per item, then the count. */
export function searchLines(items: readonly WorkItem[]): readonly string[] {
  return [...items.map(statedLine), `doc search — ${String(items.length)} item(s)`];
}

/** Every plan design on the tree with the fields its lifecycle reads. */
export function loadPlans(repoRoot = root): readonly PlanState[] {
  return governedPaths(repoRoot).flatMap((path) => {
    const slug = planSlugOf(path);
    const fields = slug === null ? null : splitDocument(readDoc(path, repoRoot).source).fields;
    if (slug === null || fields?.["kind"] !== PLAN_KIND) {
      return [];
    }
    return [{ path, slug, status: fields["status"] ?? "", blocked: fields["blocked"] ?? null, rank: parseRank(fields["rank"]) }];
  });
}

/** A `Closes: N` for an item still open counts only when the closer's own tree holds today's file for N
 *  (`NNNN-slug.md`, the one identity the tree records). A tree with no file for N, or another slug, names
 *  a different item: the id was reused later and that item was never closed. Only ids still open on the
 *  tree pay for the git read. */
function closedOnMain(items: readonly WorkItem[], repoRoot: string): DriftFacts["closedOnMain"] {
  const open = new Map(items.flatMap((item) => (item.state === "done" ? [] : [[item.id, item] as const])));
  return closingCommits(repoRoot).map((commit) => {
    const ids = closesTrailer(commit.message);
    if (!ids.some((id) => open.has(id))) {
      return { sha: commit.sha, ids };
    }
    const names = workFileNamesAt(commit.sha, repoRoot);
    return {
      sha: commit.sha,
      ids: ids.filter((id) => {
        const item = open.get(id);
        return item === undefined || names.includes(basenameOf(item.path));
      }),
    };
  });
}

export function driftFacts(repoRoot = root): DriftFacts {
  const items = loadItems(repoRoot);
  const plans = loadPlans(repoRoot);
  // A wake condition is a tree fact (a path present or gone), never something to run.
  const met = (condition: { readonly presence: "path" | "gone"; readonly path: string }): boolean =>
    pathExists(condition.path, repoRoot) === (condition.presence === "path");
  const woken = new Set([...wakeConditions(items)].flatMap(([id, condition]) => (met(condition) ? [id] : [])));
  const wokenPlans = new Set([...planWakeConditions(plans)].flatMap(([slug, condition]) => (met(condition) ? [slug] : [])));
  return {
    items,
    plans,
    wokenPlans,
    worktreeBranches: worktreeBranches(repoRoot),
    unmergedBranches: unmergedBranches(repoRoot),
    closedOnMain: closedOnMain(items, repoRoot),
    templateItems: items.flatMap((item) => {
      const flags = templateItemFlags(splitDocument(readDoc(item.path, repoRoot).source).body);
      return flags.length === 0 ? [] : [{ id: item.id, flags }];
    }),
    wokenItems: woken,
  };
}

/** The drift report: the lines (`full`), a count per kind (`summary`), or the counts then the lines (`summary-full`). */
export function drift(repoRoot = root, mode: DriftMode = "full"): readonly string[] {
  const facts = driftFacts(repoRoot);
  switch (mode) {
    case "full":
      return driftLines(facts);
    case "summary":
      return driftSummaryLines(facts);
    case "summary-full":
      return [...driftSummaryLines(facts), ...driftLines(facts)];
    default:
      return assertNeverMode(mode);
  }
}

function assertNeverMode(mode: never): never {
  throw new Error(`unhandled drift mode ${String(mode)}`);
}

/** The ranked, open, unblocked items to build next: plan order, then priority (none last), then id. */
export interface NextFilter {
  readonly plan: string | null;
  readonly area: string | null;
  readonly limit: number | null;
}

export interface NextItems {
  readonly items: readonly WorkItem[];
  /** Items that match the filter but wait in a parked plan, so they are not offered. */
  readonly parked: number;
}

/** Priority P0..P3 sorts in letter order; an item with none sorts after P3. */
const NO_PRIORITY_SORT = "~";

export function nextItems(repoRoot = root, filter: NextFilter = { plan: null, area: null, limit: null }): NextItems {
  const plans = loadPlans(repoRoot);
  const parkedPlans = new Set(plans.filter((plan) => plan.status === PARKED).map((plan) => plan.slug));
  const position = new Map(planOrder(plans).map((slug, index) => [slug, index] as const));
  const candidates = loadItems(repoRoot).filter(
    (item) =>
      item.state === "open" &&
      isChallengeRank(item.challenge ?? undefined) &&
      (filter.plan === null || item.plan === filter.plan) &&
      (filter.area === null || item.area === filter.area),
  );
  const offered = candidates
    .filter((item) => item.plan === null || !parkedPlans.has(item.plan))
    .toSorted(
      (left, right) =>
        (position.get(left.plan ?? "") ?? Number.MAX_SAFE_INTEGER) - (position.get(right.plan ?? "") ?? Number.MAX_SAFE_INTEGER) ||
        (left.priority ?? NO_PRIORITY_SORT).localeCompare(right.priority ?? NO_PRIORITY_SORT) ||
        left.id - right.id,
    );
  return { items: filter.limit === null ? offered : offered.slice(0, filter.limit), parked: candidates.length - offered.length };
}

/** `next`: one line per item with its rank, then the count and what the parked plans hold back. */
export function nextLines({ items, parked }: NextItems): readonly string[] {
  const held = parked === 0 ? "" : `; ${String(parked)} more wait in parked plans`;
  return [
    ...items.map((item) => itemLine(item, [item.challenge, item.area].filter((part) => part !== null).join(", "))),
    `doc next — ${String(items.length)} item(s)${held}`,
  ];
}

/** The board's counts, ages and landings, read from the tree and git history; `date` is today. */
export function boardStats(days: number, repoRoot = root, date = today()): BoardStats {
  return computeStats({ items: loadItems(repoRoot), plans: loadPlans(repoRoot), history: itemHistory(repoRoot), today: date, days });
}
