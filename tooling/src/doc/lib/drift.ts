// The orchestrator's drift nag as a pure rule over resolved git facts (`ops/tree.ts` gathers them). Eight
// checks, each line carrying the exact fixing command; an empty result means the item and plan state and
// the tree agree. The orchestrator runs `pnpm doc drift`; no hook runs it.
import type { Blocker, DriftFacts, DriftKind, PlanState, WorkItem } from "../contract/types.ts";
import { DRIFT_KINDS } from "../contract/vocab.ts";
import { challengeRankCommand, isUnranked, itemEditCommand, LAND_HEADER_PREFIX, parseBlocker } from "./items.ts";

/** A lane is its EXACT branch name: live when a worktree is on that branch
 *  or the branch is not yet merged. A substring match would read any branch that contains the name as a live lane. */
function laneIsLive(item: WorkItem, facts: DriftFacts): boolean {
  const lane = item.lane;
  if (lane === null) {
    return false;
  }
  return facts.worktreeBranches.includes(lane) || facts.unmergedBranches.includes(lane);
}

function staleDoing(facts: DriftFacts): readonly string[] {
  return facts.items
    .filter((item) => item.state === "doing" && !laneIsLive(item, facts))
    .map(
      (item) =>
        `${String(item.id)} is doing under lane ${item.lane ?? "(none)"} with no live worktree and no unmerged branch — pnpm doc set ${String(item.id)} open`,
    );
}

/** A `main` commit whose trailer names an item still on the tree. Landing deletes the item, so an item a
 *  trailer closed and the tree still carries never landed. `lefthook.yml` installs no landing hook, so the
 *  line names the manual `pnpm doc land` step. */
function unlanded(facts: DriftFacts): readonly string[] {
  const byId = new Map(facts.items.map((item) => [item.id, item] as const));
  const seen = new Set<number>();
  const lines: string[] = [];
  for (const commit of facts.closedOnMain) {
    const pending = commit.ids.filter((id) => {
      const item = byId.get(id);
      return !seen.has(id) && item !== undefined && item.state !== "done";
    });
    for (const id of pending) {
      seen.add(id);
    }
    if (pending.length > 0) {
      lines.push(
        `main commit ${commit.sha} closes ${pending.map(String).join(", ")} but the item is still on the tree (landing is manual: no hook lands a merge) — pnpm doc land ${pending.map(String).join(" ")} --evidence ${commit.sha}`,
      );
    }
  }
  return lines;
}

function blockerDone(facts: DriftFacts): readonly string[] {
  const byId = new Map(facts.items.map((item) => [item.id, item] as const));
  const lines: string[] = [];
  for (const item of facts.items) {
    const blocker = item.state === "blocked" && item.blocked !== null ? parseBlocker(item.blocked) : null;
    if (blocker?.kind === "on" && byId.get(blocker.id)?.state === "done") {
      lines.push(`${String(item.id)} is blocked on ${String(blocker.id)}, which is done — pnpm doc set ${String(item.id)} open`);
    }
  }
  return lines;
}

function woken(facts: DriftFacts): readonly string[] {
  return facts.items
    .filter((item) => item.state === "blocked" && facts.wokenItems.has(item.id))
    .map((item) => `${String(item.id)} has a met wake condition (${item.blocked ?? ""}) — pnpm doc set ${String(item.id)} open`);
}

/** An active plan with no item left to do has finished: its lasting knowledge moves to an ADR or law, then
 *  the plan is deleted. A parked plan waits by design and is not named. */
function finishedPlans(facts: DriftFacts): readonly string[] {
  return facts.plans
    .filter((plan) => plan.status === "active" && !facts.items.some((item) => item.plan === plan.slug && item.state !== "done"))
    .map((plan) => `plan ${plan.slug} has no open items — move what it taught into an ADR or law, then pnpm doc remove ${plan.path}`);
}

function wokenPlans(facts: DriftFacts): readonly string[] {
  return facts.plans
    .filter((plan) => plan.status === "parked" && facts.wokenPlans.has(plan.slug))
    .map((plan) => `plan ${plan.slug} has a met wake condition (${plan.blocked ?? ""}) — pnpm doc status active ${plan.path}`);
}

/** An item whose What, Why or Done when is still its template prompt tells a lane nothing. */
function templateText(facts: DriftFacts): readonly string[] {
  return facts.templateItems.map(
    ({ id, flags }) => `${String(id)} holds template text in ${flags.map((flag) => `--${flag}`).join(", ")} — ${itemEditCommand(id, flags)}`,
  );
}

/** A live item with no challenge rank cannot go to a lane. The docs check refuses one only once
 *  `UNRANKED_ITEMS_FAIL_CHECK` (`lib/rules.ts`) is on, so until then this line is the report. */
/** A live item with a rank but no axes: the rank was guessed, or set before the sweep scored the board. */
function unscored(facts: DriftFacts): readonly string[] {
  return facts.items
    .filter((item) => item.state !== "done" && item.challenge !== null && item.scores === null)
    .map((item) => `${String(item.id)} has a rank but no axes — pnpm doc set ${String(item.id)} --scores <reach,unknowns,risk,proof,coupling>`);
}

function unranked(facts: DriftFacts): readonly string[] {
  return facts.items.filter(isUnranked).map((item) => `${String(item.id)} has no challenge rank — ${challengeRankCommand(item.id)}`);
}

/** Each check's lines under its kind, in check order; a kind with no finding is present with no lines. */
export function driftByKind(facts: DriftFacts): readonly { readonly kind: DriftKind; readonly lines: readonly string[] }[] {
  const checks: Readonly<Record<DriftKind, (facts: DriftFacts) => readonly string[]>> = {
    "stale-doing": staleDoing,
    unlanded,
    "blocker-done": blockerDone,
    woken,
    "finished-plans": finishedPlans,
    "woken-plans": wokenPlans,
    "template-text": templateText,
    unranked,
    unscored,
  };
  return DRIFT_KINDS.map((kind) => ({ kind, lines: checks[kind](facts) }));
}

/** Every drift line, in check order. Empty = consistent. */
export function driftLines(facts: DriftFacts): readonly string[] {
  return driftByKind(facts).flatMap(({ lines }) => lines);
}

/** One line per drift kind with its count of lines, every kind named so a clean kind is a fact, then the total. */
export function driftSummaryLines(facts: DriftFacts): readonly string[] {
  const kinds = driftByKind(facts);
  const total = kinds.reduce((sum, { lines }) => sum + lines.length, 0);
  return [...kinds.map(({ kind, lines }) => `${kind} ${String(lines.length)}`), `drift — ${String(total)} line(s)`];
}

/** The wake conditions of the parked plans, keyed by slug, resolved like the items'. */
export function planWakeConditions(plans: readonly PlanState[]): ReadonlyMap<string, Extract<Blocker, { readonly kind: "wake" }>> {
  const conditions = new Map<string, Extract<Blocker, { readonly kind: "wake" }>>();
  for (const plan of plans) {
    const blocker = plan.status === "parked" && plan.blocked !== null ? parseBlocker(plan.blocked) : null;
    if (blocker?.kind === "wake") {
      conditions.set(plan.slug, blocker);
    }
  }
  return conditions;
}

/** The wake conditions of the blocked items, keyed by item id — resolved against the TREE by the
 *  caller (a path exists or is gone), never by running anything. */
export function wakeConditions(items: readonly WorkItem[]): ReadonlyMap<number, Extract<Blocker, { readonly kind: "wake" }>> {
  const conditions = new Map<number, Extract<Blocker, { readonly kind: "wake" }>>();
  for (const item of items) {
    const blocker = item.state === "blocked" && item.blocked !== null ? parseBlocker(item.blocked) : null;
    if (blocker?.kind === "wake") {
      conditions.set(item.id, blocker);
    }
  }
  return conditions;
}

/** Whether a commit with this message landed the item whose file it deleted. A landing leaves one of two marks:
 *  the header `land --commit` writes, which covers every id it deleted, or the `Closes:` trailer of a commit made
 *  from `land --stage`, which covers the ids it names. A fold, a `doc remove` and a renumber leave neither. */
export function landsDeletion(message: string): (id: number) => boolean {
  const [header = ""] = message.split(/\r?\n/u);
  if (header.startsWith(LAND_HEADER_PREFIX)) {
    return () => true;
  }
  const closed = new Set(closesTrailer(message));
  return (id) => closed.has(id);
}

/** The `Closes: 12, 14` trailer of one commit message, as ids. Absent = empty. */
export function closesTrailer(message: string): readonly number[] {
  const ids: number[] = [];
  for (const line of message.split(/\r?\n/u)) {
    const match = /^Closes:\s*(.+?)\s*$/u.exec(line);
    if (match !== null) {
      ids.push(
        ...(match[1] ?? "")
          .split(",")
          .map((part) => Number(part.trim()))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      );
    }
  }
  return ids;
}
