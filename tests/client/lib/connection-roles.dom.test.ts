import { ROLE_ROWS_ORDERED, roleRequirementVerdicts } from "@orb/client/lib";
import { bindingTaskOf, GENERATION_FLOOR, ROUTABLE_TASKS, TASKS, taskDef } from "@orb/contracts/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

test("authored role rails cover each actual task requirement", () => {
  expect(ROLE_ROWS_ORDERED.map(({ task }) => task).toSorted()).toEqual(ROUTABLE_TASKS.toSorted());
  for (const task of TASKS) {
    const row = ROLE_ROWS_ORDERED.find((candidate) => candidate.task === bindingTaskOf(task));
    if (row === undefined) {
      throw new Error(`No role row for ${task}`);
    }
    const clauses = row.requirements.map(({ requires }) => requires);
    const requirement: [string, unknown][] = Object.entries(taskDef(task).requires ?? {});
    for (const [axis, value] of requirement) {
      expect(clauses, `${task}.${axis} has no authored requirement warning`).toEqual(expect.arrayContaining([expect.objectContaining({ [axis]: value })]));
    }
  }
});

test("the actual utility rail distinguishes supported prose from unavailable structured extraction and captions", () => {
  const utility = ROLE_ROWS_ORDERED.find(({ task }) => task === "summarize");
  if (utility === undefined) {
    throw new Error("No utility role row");
  }
  const textOnly = roleRequirementVerdicts(utility, { kind: "generation", generation: GENERATION_FLOOR });
  expect(textOnly.map(({ met }) => met)).toEqual([true, false, false]);
  expect(nonEmpty(textOnly.filter(({ met }) => met === false)).every(({ unmet }) => unmet.length > 0)).toBe(true);
  const capable = roleRequirementVerdicts(utility, {
    kind: "generation",
    generation: { ...GENERATION_FLOOR, input: ["text", "image"], output: { ...GENERATION_FLOOR.output, structured: ["schema"] } },
  });
  expect(capable.map(({ met }) => met)).toEqual([true, true, true]);
});

test("a blocked role's rail judges the clause the server names as unmet, and leaves the others unjudged", () => {
  const chat = ROLE_ROWS_ORDERED.find(({ task }) => task === "chat");
  if (chat === undefined) {
    throw new Error("No chat role row");
  }
  const blocked = roleRequirementVerdicts(chat, null, ["output:text"]);
  expect(blocked.map(({ met }) => met)).toEqual([false]);
  // The control: nothing named unmet leaves every clause unjudged, as a role with nothing resolved always was.
  expect(roleRequirementVerdicts(chat, null, ["input:image"]).map(({ met }) => met)).toEqual([null]);
});
