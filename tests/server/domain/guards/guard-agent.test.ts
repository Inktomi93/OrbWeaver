// @subject packages/server/src/domain/guards/guard.ts
// D60 wall two: `canAgent` decides every agent action. Each of the three switches refuses with its own reason, even
// for an action the agent holds, and an action outside the grants is refused once every switch is on.
import type { AgentAction, AgentRefusal } from "@orb/contracts/identity";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import { canAgent } from "@orb/server/domain/guards";
import { expect, test } from "@orb/testkit/node";
import type { AgentStanding } from "#server/ports/guards.ts";

const ALL_ON: AgentStanding = { agentEnabled: true, ownerEnabled: true, instanceEnabled: true, grants: new Set(AGENT_ACTIONS) };

const SWITCHES = {
  "instance-off": { ...ALL_ON, instanceEnabled: false },
  "owner-disabled": { ...ALL_ON, ownerEnabled: false },
  "agent-disabled": { ...ALL_ON, agentEnabled: false },
} as const satisfies Record<Exclude<AgentRefusal, "not-granted">, AgentStanding>;

test.for(AGENT_ACTIONS)("every switch on and the grant held, %s is allowed", (action) => {
  expect(canAgent(ALL_ON, action)).toEqual({ allowed: true });
});

test.for(Object.entries(SWITCHES))("the %s switch refuses every action the agent holds, and names itself", ([refusal, standing]) => {
  expect(AGENT_ACTIONS.map((action) => canAgent(standing, action))).toEqual(AGENT_ACTIONS.map(() => ({ allowed: false, refusal })));
});

test("with every switch on, an action outside the grants is refused as not granted while a granted one passes", () => {
  const held: AgentAction = "test-run";
  const standing: AgentStanding = { ...ALL_ON, grants: new Set([held]) };
  expect(canAgent(standing, held)).toEqual({ allowed: true });
  expect(canAgent(standing, "build")).toEqual({ allowed: false, refusal: "not-granted" });
});
