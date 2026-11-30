// The buddy's `check` reads its session's proposal files with the approval screen's schemas: each kind needs its own
// grant, an excluded setting is refused by name, and an admitted set passes without a plugin to compile.
// @subject packages/workbench/src/run.ts

import { automationTriggerFor } from "@orb/contracts/automation";
import { BUDDY_REFUSAL_SUBJECT, BUDDY_RULE_PROPOSALS_DIR, BUDDY_SETTINGS_PROPOSAL_PATH } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { hostRefusalText } from "#workbench/host-result.ts";
import { HOST_REFUSED_EXIT } from "#workbench/refusal-line.ts";
import { buddyModel } from "../buddy-model.ts";

type Finished = Extract<WorkbenchRunResult, { readonly kind: "finished" }>;

async function buddyOf(root: ServerTestHarness, grants: readonly AgentAction[]): Promise<(script: string) => Promise<Finished>> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants, connectionId: await buddyModel(caller) });
  const session = await caller.buddy.startSession({ name: "proposals" });
  const principal = await root.principalFor(member.id);
  return async (script) => {
    const result = await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script });
    if (result.kind !== "finished") {
      throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
    }
    return result;
  };
}

// The model writes a proposal file as any file: a shell write into /work.
const writeFile = (path: string, value: object): string => `mkdir -p "$(dirname /work/${path})" && printf '%s' '${JSON.stringify(value)}' > /work/${path}`;
const RULE_PATH = `${BUDDY_RULE_PROPOSALS_DIR}count.json`;
const RULE = {
  name: "Count edits",
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
};
const settings = (section: string, key: string, value: unknown): object => ({ changes: [{ section, key, value }] });

test("each proposal kind needs its own grant, and a held grant lets the same check pass", async () => {
  await using root = await createServerHarness();
  const script = `${writeFile(RULE_PATH, RULE)} && ${writeFile(BUDDY_SETTINGS_PROPOSAL_PATH, settings("chat", "enterSends", false))} && check`;

  const withoutProposalGrants = await (await buddyOf(root, [HOST_COMMAND_ACTION.check, HOST_COMMAND_ACTION.git]))(script);
  expect(withoutProposalGrants.exitCode).toBe(HOST_REFUSED_EXIT);
  expect(withoutProposalGrants.stderr).toBe(
    `${hostRefusalText("check", { cause: "agent", refusal: "not-granted", action: "propose" })}${hostRefusalText("check", { cause: "agent", refusal: "not-granted", action: "settings" })}`,
  );

  const granted = await (await buddyOf(root, [HOST_COMMAND_ACTION.check, HOST_COMMAND_ACTION.git, "propose", "settings"]))(script);
  expect(granted.stderr).toBe("");
  expect(granted.exitCode).toBe(0);
});

test.for([
  ["the buddy's own notifications", "notifications", "delivery", {}],
  ["role and preset bindings", "seeds", "summarizePreset", null],
  ["what the app keeps about the user", "memory", "enabled", true],
  ["a script consent", "chat", "runCardScripts", true],
] as const)("check refuses a proposal touching %s, by name", async ([, section, key, value]) => {
  await using root = await createServerHarness();
  const run = await buddyOf(root, [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "settings"]);
  const result = await run(`${writeFile(BUDDY_SETTINGS_PROPOSAL_PATH, settings(section, key, value))} && check`);
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr).toBe(`${BUDDY_SETTINGS_PROPOSAL_PATH}: ${BUDDY_REFUSAL_SUBJECT} may not propose ${section}.${key}\n`);
});
