// The generated-file renderers: deterministic bytes, relative links that resolve from the file's own
// folder, and the plan-slug derivation for live and archived plan paths.

import { expect, test } from "@orb/testkit/tooling";
import type { WorkItem } from "../../../../tooling/src/doc/index.ts";
import { isGeneratedPath, planOrder, planSlugOf, renderAdrIndex, renderPlanIndex, renderTasks, renderWorkIndex } from "../../../../tooling/src/doc/index.ts";

function item(overrides: Partial<WorkItem>): WorkItem {
  return {
    id: 1,
    path: "docs/work/0001-a.md",
    title: "A",
    kind: "work",
    state: "open",
    updated: "2026-09-23",
    priority: null,
    challenge: null,
    scores: null,
    override: null,
    area: null,
    lane: null,
    blocked: null,
    plan: null,
    evidence: null,
    reviewed: null,
    ...overrides,
  };
}

test("the ADR index sorts by id, links by basename and names a superseder", () => {
  const rendered = renderAdrIndex([
    { path: "docs/adr/0170-later.md", title: "Later", kind: "adr", status: "active", supersededBy: null, rank: null },
    { path: "docs/adr/0164-first.md", title: "First", kind: "adr", status: "superseded", supersededBy: "docs/adr/0170-later.md", rank: null },
  ]);
  expect(rendered).toContain("---\nkind: index\nstatus: active\n---\n");
  expect(rendered).toContain("| D164 | [First](0164-first.md) | superseded by [0170-later.md](0170-later.md) |\n| D170 | [Later](0170-later.md) | active |");
  expect(renderAdrIndex([])).toBe(renderAdrIndex([]));
});

test("the plan index is the work order: rank column, ascending, parked plans after active ones", () => {
  const rendered = renderPlanIndex([
    { path: "docs/plans/waiting/design.md", title: "Waiting", kind: "plan", status: "parked", supersededBy: null, rank: 1 },
    { path: "docs/plans/later/design.md", title: "Later", kind: "plan", status: "active", supersededBy: null, rank: 5 },
    { path: "docs/plans/first/design.md", title: "First", kind: "plan", status: "active", supersededBy: null, rank: 2 },
    { path: "docs/plans/tenth/design.md", title: "Tenth", kind: "plan", status: "active", supersededBy: null, rank: 10 },
  ]);
  expect(rendered).toContain("| Rank | Plan | Status |\n| - | - | - |\n");
  expect(rendered).toContain(
    "| 2 | [First](first/design.md) | active |\n| 5 | [Later](later/design.md) | active |\n| 10 | [Tenth](tenth/design.md) | active |\n| 1 | [Waiting](waiting/design.md) | parked |",
  );
  expect(rendered).toContain("This is the work order");
  expect(rendered).toContain("delete a finished one with `pnpm doc remove <path>`");
});

test("the plan index and planOrder sort one list the same way: parked last, an unranked plan last in its group, ties by path", () => {
  const plans = [
    { slug: "waiting", status: "parked", rank: 1 },
    { slug: "unranked", status: "active", rank: null },
    { slug: "tie-b", status: "active", rank: 3 },
    { slug: "first", status: "active", rank: 2 },
    { slug: "tie-a", status: "active", rank: 3 },
    { slug: "waiting-unranked", status: "parked", rank: null },
  ].map(({ slug, status, rank }) => ({ slug, status, rank, path: `docs/plans/${slug}/design.md`, blocked: null }));
  const indexed = renderPlanIndex(plans.map(({ path, slug, status, rank }) => ({ path, title: slug, kind: "plan", status, supersededBy: null, rank })));
  const rendered = [...indexed.matchAll(/\]\(([^/]+)\/design\.md\)/gu)].map((match) => match[1]);
  expect(planOrder(plans)).toEqual(["first", "tie-a", "tie-b", "unranked", "waiting", "waiting-unranked"]);
  expect(rendered).toEqual(planOrder(plans));
});

test("the work index groups by state with the state's companion in parentheses and names empty groups", () => {
  const rendered = renderWorkIndex([
    item({ id: 2, path: "docs/work/0002-b.md", title: "B", state: "doing", lane: "cb-x", priority: "P1" }),
    item({ id: 1, state: "blocked", blocked: "on 2", plan: "p" }),
    item({ id: 3, path: "docs/work/0003-c.md", title: "C", state: "done", evidence: "abcdef1234567890" }),
  ]);
  expect(rendered).toContain("## Open\n\nNone.\n");
  expect(rendered).toContain("## Doing\n\n- [0002](0002-b.md) P1 B (cb-x)\n");
  expect(rendered).toContain("## Blocked\n\n- [0001](0001-a.md) triage A `p` (on 2)\n");
  expect(rendered).toContain("## Done\n\n- [0003](0003-c.md) triage C (abcdef123456)\n");
});

test("a plan's tasks.md ticks done items and links relative to the plan folder", () => {
  const live = renderTasks("Plan", "docs/plans/p/", [
    item({ id: 1, plan: "p" }),
    item({ id: 2, path: "docs/work/0002-b.md", title: "B", state: "done", evidence: "abc1234", plan: "p" }),
  ]);
  expect(live).toContain("# Plan: tasks\n");
  expect(live).toContain("- [ ] [0001](../../work/0001-a.md) triage A `p`\n- [x] [0002](../../work/0002-b.md) triage B `p` (abc1234)\n");
  expect(renderTasks("Plan", "docs/plans/p/", [])).toContain("None yet.\n");
});

test("plan slugs derive from the plan folder; generated paths are recognised", () => {
  expect(planSlugOf("docs/plans/widgets/design.md")).toBe("widgets");
  expect(planSlugOf("docs/plans/README.md")).toBeNull();
  expect(planSlugOf("docs/adr/0164-x.md")).toBeNull();
  expect(isGeneratedPath("docs/plans/widgets/tasks.md")).toBe(true);
  expect(isGeneratedPath("docs/law/README.md")).toBe(true);
  expect(isGeneratedPath("docs/plans/widgets/design.md")).toBe(false);
});
