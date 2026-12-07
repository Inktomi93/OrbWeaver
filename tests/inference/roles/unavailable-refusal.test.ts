// The refusal a task that cannot run reads as, named by its availability cause: always a no-connection refusal (the class
// callers degrade on), always naming the task, and a different explanation per cause, so a caller that learns the cause
// from the availability verdict tells the user what the role call tells them.
// @subject packages/inference/src/roles/role-clients.ts
import { unavailableCauseSchema } from "@orb/contracts/inference";
import { NoConnectionError, unavailableRefusal } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";

test("every cause reads as its own no-connection refusal that names the task", () => {
  const causes = unavailableCauseSchema.options;
  const refusals = causes.map((cause) => unavailableRefusal("summarize", cause));
  for (const refusal of refusals) {
    expect(refusal).toBeInstanceOf(NoConnectionError);
    expect(refusal.message).toContain("summarize");
  }
  expect(new Set(refusals.map((refusal) => refusal.message)).size).toBe(causes.length);
});
