// @subject packages/server/src/domain/buddy/verbs/approval.ts
// Turning down a session's proposal files (D364), through the composed root and the tRPC door. The buddy writes its
// proposal files with a shell write, as the model does. A turned-down file leaves the session and applies nothing;
// the other files keep waiting and still apply; the answer is pinned per item as an approval is, so a file edited
// after the review, or already answered, is refused stale, whichever answer came first; the session's plugin is never
// turned down; and only the buddy's user may answer.

import { automationTriggerFor } from "@orb/contracts/automation";
import { BUDDY_RULE_PROPOSALS_DIR, BUDDY_SETTINGS_PROPOSAL_PATH } from "@orb/contracts/buddy";
import type { AgentAction, Principal } from "@orb/contracts/identity";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { BuddyBranchId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_PLUGIN_ITEM } from "#server/domain/buddy/substrate/index.ts";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Approval = Awaited<ReturnType<Caller["buddy"]["reviewSession"]>>;

interface Buddy {
  readonly caller: Caller;
  readonly principal: Principal;
  readonly sessionId: BuddyBranchId;
  /** Run one shell script in the session, as the buddy's `bash` tool does. */
  readonly run: (script: string) => Promise<void>;
}

const PROPOSAL_GRANTS = [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];

async function buddyOf(root: ServerTestHarness): Promise<Buddy> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: PROPOSAL_GRANTS, connectionId: await buddyModel(caller) });
  const session = await caller.buddy.startSession({ name: "proposals" });
  const principal = await root.principalFor(member.id);
  const run = async (script: string): Promise<void> => {
    const result = await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script });
    if (result.kind !== "finished" || result.exitCode !== 0) {
      throw new Error(`the run failed: ${JSON.stringify(result)}`);
    }
  };
  return { caller, principal, sessionId: session.id, run };
}

const writeFile = (path: string, value: object): string => `mkdir -p "$(dirname /work/${path})" && printf '%s' '${JSON.stringify(value)}' > /work/${path}`;
const rulePath = (name: string): string => `${BUDDY_RULE_PROPOSALS_DIR}${name}.json`;
const rule = (name: string): object => ({
  name,
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
});
const settings = (section: string, key: string, value: unknown): object => ({ changes: [{ section, key, value }] });

const apply = (buddy: Buddy, screen: Approval, items: readonly string[]): ReturnType<Caller["buddy"]["applyProposals"]> =>
  buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [...items], timeZone: UTC_TIME_ZONE });
const discard = (buddy: Buddy, screen: Approval, items: readonly string[]): ReturnType<Caller["buddy"]["discardProposals"]> =>
  buddy.caller.buddy.discardProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [...items] });

test("turning a file down takes it out of the session and applies nothing, while the other file still applies", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`${writeFile(rulePath("count"), rule("Count edits"))} && ${writeFile(BUDDY_SETTINGS_PROPOSAL_PATH, settings("chat", "enterSends", false))}`);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  const before = (await buddy.caller.settings.getUserSettings()).config.chat;

  await discard(buddy, screen, [BUDDY_SETTINGS_PROPOSAL_PATH]);
  // The answer is its own snapshot on the session, recorded as the answer it was.
  const [turnedDown] = (await buddy.caller.buddy.sessionHistory({ sessionId: buddy.sessionId })).entries;
  expect(turnedDown).toMatchObject({ kind: "discard", message: "turned down proposals" });

  expect((await buddy.caller.settings.getUserSettings()).config.chat).toEqual(before);
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);
  // The file is gone from the session itself, so the buddy's next turn finds the workspace without it.
  await buddy.run(`test ! -e /work/${BUDDY_SETTINGS_PROPOSAL_PATH} && test -e /work/${rulePath("count")}`);
  expect((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).proposals).toMatchObject([{ path: rulePath("count") }]);
  // Positive control: the file left waiting applies through the same screen's door.
  const waiting = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect((await apply(buddy, waiting, [rulePath("count")])).applied).toEqual([rulePath("count")]);
  expect(await buddy.caller.automation.listOwnerRules()).toMatchObject([{ name: "Count edits", enabled: true }]);
  const [applied] = (await buddy.caller.buddy.sessionHistory({ sessionId: buddy.sessionId })).entries;
  expect(applied).toMatchObject({ kind: "apply", message: "approved proposals" });
});

test("an answer is pinned: a file edited after the review is refused stale and stays, and a second answer on the same pin is refused whichever came first", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`${writeFile(rulePath("first"), rule("First"))} && ${writeFile(rulePath("second"), rule("Second"))}`);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  await buddy.run(writeFile(rulePath("second"), rule("Second, renamed")));
  await expect(discard(buddy, screen, [rulePath("second")])).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale, message: `your familiar changed ${rulePath("second")} after you reviewed it; review it again` },
  });
  expect((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).proposals).toHaveLength(2);

  // Discard then apply on one pin: the file is already gone, so the apply is stale and creates nothing.
  await discard(buddy, screen, [rulePath("first")]);
  await expect(apply(buddy, screen, [rulePath("first")])).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale } });
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);
  await expect(discard(buddy, screen, [rulePath("first")])).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale } });

  // Apply then discard on a fresh pin: the discard is stale and the applied rule stands.
  const fresh = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect((await apply(buddy, fresh, [rulePath("second")])).applied).toEqual([rulePath("second")]);
  await expect(discard(buddy, fresh, [rulePath("second")])).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale } });
  expect((await buddy.caller.automation.listOwnerRules()).map((view) => view.name)).toEqual(["Second, renamed"]);
});

const PLUGIN_MANIFEST = pluginManifestSchema.parse({
  id: "tally",
  name: "Tally",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Counts things.",
  capabilities: [],
});

test("the session's plugin is never turned down, and no file was taken out by the refusal", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(
    `${writeFile(PLUGIN_MANIFEST_ENTRY, PLUGIN_MANIFEST)} && printf '%s' '// tally' > /work/${PLUGIN_MAIN_ENTRY} && ${writeFile(rulePath("count"), rule("Count edits"))}`,
  );
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  await expect(discard(buddy, screen, [BUDDY_PLUGIN_ITEM, rulePath("count")])).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused, message: "a plugin is installed or left in the session; it is not turned down here" },
  });
  const after = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(after.pin.snapshotId).toBe(screen.pin.snapshotId);
  expect(after.proposals).toMatchObject([{ path: rulePath("count") }]);
  // Positive control: the rule alone is turned down through the same screen.
  await discard(buddy, screen, [rulePath("count")]);
  expect((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).proposals).toEqual([]);
});

test("only the buddy's user answers: another user's session id is not found and the file keeps waiting", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  const other = await buddyOf(root);
  await buddy.run(writeFile(rulePath("count"), rule("Count edits")));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  await expect(other.caller.buddy.discardProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [rulePath("count")] })).toThrowTRPCError("NOT_FOUND");
  expect((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).proposals).toMatchObject([{ path: rulePath("count") }]);
});
