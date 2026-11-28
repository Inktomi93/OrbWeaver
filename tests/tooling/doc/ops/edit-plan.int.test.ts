// `edit-plan` replaces the named sections of one plan design and its rank under the docs check, refuses a blank
// or prompt text, a heading line and an unknown plan by name, and leaves every other section as written.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { editPlan, loadPlans, newPlan, PLAN_SECTION_FLAGS, parseDocCommand } from "../../../../tooling/src/doc/index.ts";
import { UsageError } from "../../../../tooling/src/floor/cli/run-tool.ts";

const TODAY = "2026-09-23";
const LATER = "2026-10-01";
const DESIGN = "docs/plans/p/design.md";

function read(root: string, path: string): string {
  return readFileSync(join(root, path), "utf8");
}

/** The prompt the plan template puts under `## <section>`, read from a freshly minted design. */
function promptOf(source: string, section: string): string {
  const prompt = new RegExp(`^## ${section}\\n\\n(.+)$`, "mu").exec(source)?.[1];
  if (prompt === undefined) {
    throw new Error(`the plan template has no ## ${section} prompt`);
  }
  return prompt;
}

test("edit-plan replaces the named sections and the rank, keeps the rest, and regenerates the plan index", async ({ plantedTree }) => {
  const root = await plantedTree({});
  newPlan({ slug: "p", title: "P", rank: 3, content: { goal: "Ship the pane.", rejected: "A daemon, because the mod polls." } }, root, TODAY);
  const outcome = editPlan({ slug: "p", sections: { goal: "Ship the board pane.", shape: "One mod over the CLI." }, rank: 1 }, root, LATER);
  expect(outcome.refusals).toEqual([]);
  expect(outcome.written).toContain(DESIGN);
  expect(outcome.written).toContain("docs/plans/README.md");
  const source = read(root, DESIGN);
  expect(source).toContain("## Goal\n\nShip the board pane.\n");
  expect(source).toContain("## Shape\n\nOne mod over the CLI.\n");
  expect(source).toContain("## Rejected\n\nA daemon, because the mod polls.\n");
  expect(source).toContain(`updated: ${LATER}\n`);
  expect(loadPlans(root)).toEqual([expect.objectContaining({ slug: "p", rank: 1 })]);
  expect(read(root, "docs/plans/README.md")).toContain("| 1 | [P](p/design.md) | active |");
});

test("edit-plan refuses a blank or prompt text, a heading line and an unknown plan, and writes nothing", async ({ plantedTree }) => {
  const root = await plantedTree({});
  newPlan({ slug: "p", title: "P", rank: 1 }, root, TODAY);
  const before = read(root, DESIGN);
  const prompt = promptOf(before, "Shape");
  const refused = editPlan({ slug: "p", sections: { goal: "  ", shape: prompt, coupled: "## Sneaky\n\nText." }, rank: null }, root, LATER);
  expect(refused.written).toEqual([]);
  expect(refused.refusals).toHaveLength(3);
  for (const flag of ["--goal", "--shape"]) {
    expect(refused.refusals.filter((line) => line.includes(flag))).toHaveLength(1);
  }
  expect(refused.refusals.filter((line) => line.includes("heading line"))).toHaveLength(1);
  expect(read(root, DESIGN)).toBe(before);
  const missing = editPlan({ slug: "nope", sections: { goal: "Real text." }, rank: null }, root, LATER);
  expect(missing.written).toEqual([]);
  expect(missing.refusals[0]).toContain("docs/plans/nope/design.md: no such plan");
});

test("edit-plan parses each section flag and the rank, and needs a slug and at least one of them", () => {
  const sections = Object.fromEntries(PLAN_SECTION_FLAGS.map((flag) => [flag, `Text for ${flag}.`]));
  const argv = ["edit-plan", "p", ...PLAN_SECTION_FLAGS.flatMap((flag) => [`--${flag}`, `Text for ${flag}.`]), "--rank", "4"];
  expect(parseDocCommand(argv)).toEqual({ kind: "edit-plan", slug: "p", sections, rank: 4 });
  expect(parseDocCommand(["edit-plan", "p", "--rank", "2"])).toEqual({ kind: "edit-plan", slug: "p", sections: {}, rank: 2 });
  for (const bad of [
    ["edit-plan", "p"],
    ["edit-plan", "--goal", "x"],
    ["edit-plan", "p", "q", "--goal", "x"],
    ["edit-plan", "p", "--rank", "0"],
    ["edit-plan", "p", "--commit"],
    ["edit-plan", "Not A Slug", "--goal", "x"],
  ]) {
    expect(() => parseDocCommand(bad), bad.join(" ")).toThrow(UsageError);
  }
});
