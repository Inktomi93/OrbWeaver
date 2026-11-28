// The read verbs over the items: `overview` (the column view, every state named with its count so an
// empty column is a fact and not an omission), `overview --by-challenge` (the same live items grouped by
// challenge rank, every rank named with its count) and `drift` (the orchestrator nag over resolved git
// facts, the plans' lifecycle included).
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { ChallengeRank, DriftFacts, OverviewFilter, PlanState, WorkItem } from "../contract/types.ts";
import { CHALLENGE_RANKS, PLAN_KIND } from "../contract/vocab.ts";
import { closesTrailer, driftLines, planWakeConditions, wakeConditions } from "../lib/drift.ts";
import { splitDocument } from "../lib/frontmatter-write.ts";
import { planSlugOf } from "../lib/indexes.ts";
import { basenameOf, padId } from "../lib/names.ts";
import { templateItemFlags } from "../lib/templates.ts";
import { loadItems } from "./items.ts";
import { closingCommits, governedPaths, pathExists, readDoc, root, unmergedBranches, workFileNamesAt, worktreeBranches } from "./tree.ts";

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

const UNFILTERED: OverviewFilter = { states: [], area: null, plan: null, challenges: [] };

function namedStates(filter: OverviewFilter): readonly WorkItem["state"][] {
  return filter.states.length === 0 ? STATES : STATES.filter((state) => filter.states.some((named) => named === state));
}

/** The items the area, plan and rank filters keep; the state filter picks the columns. */
function filtered(items: readonly WorkItem[], filter: OverviewFilter): readonly WorkItem[] {
  return items.filter(
    (item) =>
      (filter.area === null || item.area === filter.area) &&
      (filter.plan === null || item.plan === filter.plan) &&
      (filter.challenges.length === 0 || filter.challenges.some((rank) => rank === item.challenge)),
  );
}

function itemLine(item: WorkItem, extra: string): string {
  return `  ${padId(item.id)} [${item.priority ?? "triage"}] ${item.title}${item.plan === null ? "" : ` {${item.plan}}`}${extra === "" ? "" : ` (${extra})`}`;
}

function overviewLines(items: readonly WorkItem[], filter: OverviewFilter): readonly string[] {
  const lines: string[] = [];
  const kept = filtered(items, filter);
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
  return overviewLines(loadItems(repoRoot), filter);
}

const UNRANKED = "unranked";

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

/** Open, doing and blocked items grouped by challenge rank, easiest first, the unranked last. Inside a
 *  group, states run in column order and each state sorts as its column does. A rank filter shows only
 *  the named ranks, so it drops the unranked group too. */
function challengeLines(items: readonly WorkItem[], filter: OverviewFilter): readonly string[] {
  const states = namedStates(filter).filter((state) => state !== "done");
  const live = filtered(items, filter).filter((item) => states.includes(item.state));
  const group = (members: readonly WorkItem[]): readonly string[] =>
    states.flatMap((state) =>
      ordered(members.filter((item) => item.state === state)).map((item) => itemLine(item, [item.state, tail(item)].filter((part) => part !== "").join(": "))),
    );
  const ranks = filter.challenges.length === 0 ? CHALLENGE_RANKS : CHALLENGE_RANKS.filter((rank) => filter.challenges.includes(rank));
  const lines = ranks.flatMap((rank) => {
    const members = group(live.filter((item) => item.challenge === rank));
    return [`${rank} ${challengeGist(rank)} (${String(members.length)})`, ...members];
  });
  if (filter.challenges.length > 0) {
    return lines;
  }
  const unranked = group(live.filter((item) => !CHALLENGE_RANKS.some((rank) => rank === item.challenge)));
  return [...lines, `${UNRANKED} (${String(unranked.length)})`, ...unranked];
}

export function challengeOverview(repoRoot = root, filter = UNFILTERED): readonly string[] {
  return challengeLines(loadItems(repoRoot), filter);
}

/** Every plan design on the tree with the fields its lifecycle reads. */
export function loadPlans(repoRoot = root): readonly PlanState[] {
  return governedPaths(repoRoot).flatMap((path) => {
    const slug = planSlugOf(path);
    const fields = slug === null ? null : splitDocument(readDoc(path, repoRoot).source).fields;
    if (slug === null || fields?.["kind"] !== PLAN_KIND) {
      return [];
    }
    return [{ path, slug, status: fields["status"] ?? "", blocked: fields["blocked"] ?? null }];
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

export function drift(repoRoot = root): readonly string[] {
  return driftLines(driftFacts(repoRoot));
}
