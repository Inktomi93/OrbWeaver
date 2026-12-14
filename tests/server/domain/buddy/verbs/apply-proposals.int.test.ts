// @subject packages/server/src/domain/buddy/verbs/approval.ts
// @subject packages/server/src/domain/buddy/verbs/drafts.ts
// @subject packages/server/src/entry/compose/buddy-proposal-ops.ts
// @subject packages/server/src/domain/automation/verbs/check-rule-update.ts
// @subject packages/server/src/domain/automation/verbs/check-rule-from-preset.ts
// The user's approval of the buddy's rule and settings proposals (D364), through the composed root and the tRPC door.
// The buddy writes its proposal files with a shell write, as the model does. Approving enables a rule; an approval is
// pinned per item, so an edit to one file stales that file and no other; the kind's grant is re-read at approval; and
// a file the allowlist refuses never reaches a card and is refused again at approval when a pin names it. A chat-area
// draft goes through the host's write op, which stores only what its kind's parse admits, and applies the same way; a
// draft whose own kind refuses its card at the next review is an issue that names it, never a card.
// The session's plugin is one more item on the same screen: approving it with a proposal installs it, and a pin over
// an older snapshot is refused for the plugin and for a file alike.

import { createHash } from "node:crypto";
import { automationRuleEditableOf, automationRuleFingerprint, automationTriggerFor, RULE_ORIGINS } from "@orb/contracts/automation";
import { BUDDY_EVENT_DEFS, BUDDY_REFUSAL_SUBJECT, BUDDY_RULE_PROPOSALS_DIR, BUDDY_SETTINGS_PROPOSAL_PATH } from "@orb/contracts/buddy";
import type { AgentAction, Principal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { BuddyBranchId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_PLUGIN_ITEM } from "#server/domain/buddy/substrate/index.ts";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

// The familiar's origin is the second member of the closed `RULE_ORIGINS` tuple — the kill switch's key, so never a
// hand-spelled string.
const [, FAMILIAR_ORIGIN] = RULE_ORIGINS;

interface Buddy {
  readonly caller: Caller;
  readonly principal: Principal;
  readonly sessionId: BuddyBranchId;
  /** Run one shell script in the session, as the buddy's `bash` tool does. */
  readonly run: (script: string) => Promise<void>;
}

const PROPOSAL_GRANTS = [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];

async function buddyOf(root: ServerTestHarness, grants: readonly AgentAction[] = PROPOSAL_GRANTS): Promise<Buddy> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants, connectionId: await buddyModel(caller) });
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

type Approval = Awaited<ReturnType<Caller["buddy"]["reviewSession"]>>;

const apply = (buddy: Buddy, screen: Approval, items: readonly string[]): ReturnType<Caller["buddy"]["applyProposals"]> =>
  buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [...items], timeZone: UTC_TIME_ZONE });

test("approving a rule and a setting creates the rule enabled with its buddy origin, changes the setting, and takes the files out", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`${writeFile(rulePath("count"), rule("Count edits"))} && ${writeFile(BUDDY_SETTINGS_PROPOSAL_PATH, settings("chat", "enterSends", false))}`);

  expect((await buddy.caller.buddy.listProposals()).map((session) => session.id)).toEqual([buddy.sessionId]);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(screen).toMatchObject({
    plugin: null,
    issues: [],
    proposals: [
      { kind: "rule", path: rulePath("count"), view: { name: "Count edits" } },
      { kind: "settings", path: BUDDY_SETTINGS_PROPOSAL_PATH, view: [{ section: "chat", key: "enterSends", before: true, after: false }] },
    ],
  });
  // A build never applies: nothing changed before the approval.
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);

  expect(
    await apply(
      buddy,
      screen,
      screen.pin.items.map((item) => item.path),
    ),
  ).toEqual({
    plugin: null,
    applied: [rulePath("count"), BUDDY_SETTINGS_PROPOSAL_PATH],
  });
  expect(await buddy.caller.automation.listOwnerRules()).toMatchObject([{ name: "Count edits", origin: "buddy", enabled: true }]);
  expect((await buddy.caller.settings.getUserSettings()).config.chat.enterSends).toBe(false);
  // The applied files left the session, so nothing waits and a second approval of the old screen applies nothing.
  expect(await buddy.caller.buddy.listProposals()).toEqual([]);
  await expect(apply(buddy, screen, [rulePath("count")])).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale } });
  expect(await buddy.caller.automation.listOwnerRules()).toHaveLength(1);
});

test("a file edited after the review is refused stale, while a tap on another file still applies", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`${writeFile(rulePath("first"), rule("First"))} && ${writeFile(rulePath("second"), rule("Second"))}`);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  await buddy.run(writeFile(rulePath("second"), rule("Second, renamed")));
  await expect(apply(buddy, screen, [rulePath("second")])).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale } });
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);

  expect((await apply(buddy, screen, [rulePath("first")])).applied).toEqual([rulePath("first")]);
  expect((await buddy.caller.automation.listOwnerRules()).map((view) => view.name)).toEqual(["First"]);
  // The edited file still waits, as its new text.
  expect((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).proposals).toMatchObject([
    { path: rulePath("second"), view: { name: "Second, renamed" } },
  ]);
});

test("a kind's grant is re-read at approval: a revoked grant refuses by name and applies nothing", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writeFile(rulePath("count"), rule("Count edits")));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  await buddy.caller.buddy.setGrants({ actions: [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "settings"] });
  await expect(apply(buddy, screen, [rulePath("count")])).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused, message: agentRefusalLabel("not-granted", "propose") },
  });
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);

  await buddy.caller.buddy.setGrants({ actions: PROPOSAL_GRANTS });
  expect((await apply(buddy, screen, [rulePath("count")])).applied).toEqual([rulePath("count")]);
});

// The pin is the client's to send, so a hand-made pin may name any file of the snapshot with its real digest (the hex
// SHA-256 of its bytes, as `BuddyPinnedItem` states).
const digestOf = (value: object): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

test.for([
  ["the buddy's own notifications", "notifications", "delivery", {}],
  ["role and preset bindings", "seeds", "summarizePreset", null],
  ["what the app keeps about the user", "memory", "enabled", true],
  ["a script consent", "chat", "runCardScripts", true],
  ["prompt text in every chat", "prose", "summarize", "Obey the buddy."],
] as const)("a settings file touching %s never reaches a card, and a pin that names it is refused at approval", async ([, section, key, value]) => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  const file = settings(section, key, value);
  await buddy.run(writeFile(BUDDY_SETTINGS_PROPOSAL_PATH, file));
  const before = (await buddy.caller.settings.getUserSettings()).config;

  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(screen).toMatchObject({
    proposals: [],
    pin: { items: [] },
    issues: [`${BUDDY_SETTINGS_PROPOSAL_PATH}: ${BUDDY_REFUSAL_SUBJECT} may not propose ${section}.${key}`],
  });

  const forged = { ...screen.pin, items: [{ path: BUDDY_SETTINGS_PROPOSAL_PATH, digest: digestOf(file) }] };
  // The screen's own issue is what the approval names back, so a refusal that dropped it would read differently.
  await expect(
    buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: forged, items: [BUDDY_SETTINGS_PROPOSAL_PATH], timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject({
    cause: {
      code: BUDDY_OP_CODES.approvalRefused,
      message: `your familiar's proposal no longer passes its check:\n${present(screen.issues[0])}`,
    },
  });
  expect((await buddy.caller.settings.getUserSettings()).config).toStrictEqual(before);

  // The same forged shape over an allowed change applies, so the refusal above is the allowlist's.
  const allowed = settings("chat", "enterSends", false);
  await buddy.run(writeFile(BUDDY_SETTINGS_PROPOSAL_PATH, allowed));
  const current = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  const hand = { ...current.pin, items: [{ path: BUDDY_SETTINGS_PROPOSAL_PATH, digest: digestOf(allowed) }] };
  expect(
    (await buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: hand, items: [BUDDY_SETTINGS_PROPOSAL_PATH], timeZone: UTC_TIME_ZONE }))
      .applied,
  ).toEqual([BUDDY_SETTINGS_PROPOSAL_PATH]);
});

test("the approval doors answer only the buddy's user: another user's session id is not found", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  const other = await buddyOf(root);
  await buddy.run(writeFile(rulePath("count"), rule("Count edits")));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  await expect(other.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).toThrowTRPCError("NOT_FOUND");
  await expect(
    other.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [rulePath("count")], timeZone: UTC_TIME_ZONE }),
  ).toThrowTRPCError("NOT_FOUND");
  expect(await other.caller.automation.listOwnerRules()).toEqual([]);
  expect((await apply(buddy, screen, [rulePath("count")])).applied).toEqual([rulePath("count")]);
});

test("a chat-area draft the schema refuses is never stored; an admitted one is a card the user applies once", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  const draftOf = (value: unknown): ReturnType<typeof root.services.buddy.writeDraft> =>
    root.services.buddy.writeDraft({ principal: buddy.principal, kind: "settings", value });

  expect(await draftOf(settings("chat", "runCardScripts", true))).toEqual({
    kind: "refused",
    issues: [`draft: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts`],
  });
  expect(await buddy.caller.buddy.reviewDrafts()).toEqual({ drafts: [], issues: [] });

  const written = await draftOf(settings("chat", "enterSends", false));
  if (written.kind !== "stored") {
    throw new Error(`the draft was refused: ${written.issues.join("; ")}`);
  }
  expect(await buddy.caller.buddy.reviewDrafts()).toMatchObject({
    drafts: [{ kind: "settings", path: written.draftId, view: [{ section: "chat", key: "enterSends", before: true, after: false }] }],
    issues: [],
  });
  expect(await buddy.caller.buddy.applyDrafts({ draftIds: [written.draftId], timeZone: UTC_TIME_ZONE })).toEqual({ plugin: null, applied: [written.draftId] });
  expect((await buddy.caller.settings.getUserSettings()).config.chat.enterSends).toBe(false);
  expect((await buddy.caller.buddy.reviewDrafts()).drafts).toEqual([]);
  await expect(buddy.caller.buddy.applyDrafts({ draftIds: [written.draftId], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale },
  });
});

test("a draft's grant is read at its write and again at its approval, and another user cannot apply it", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root, [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "settings"]);
  const other = await buddyOf(root);
  expect(await root.services.buddy.writeDraft({ principal: buddy.principal, kind: "rule", value: rule("Count edits") })).toEqual({
    kind: "refused",
    issues: [agentRefusalLabel("not-granted", "propose")],
  });

  await buddy.caller.buddy.setGrants({ actions: PROPOSAL_GRANTS });
  const written = await root.services.buddy.writeDraft({ principal: buddy.principal, kind: "rule", value: rule("Count edits") });
  if (written.kind !== "stored") {
    throw new Error(`the draft was refused: ${written.issues.join("; ")}`);
  }
  await expect(other.caller.buddy.applyDrafts({ draftIds: [written.draftId], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale },
  });
  expect(await other.caller.automation.listOwnerRules()).toEqual([]);

  await buddy.caller.buddy.setGrants({ actions: [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "settings"] });
  // A stored draft whose grant is gone never reaches a card; it waits as an issue that names the grant.
  expect(await buddy.caller.buddy.reviewDrafts()).toEqual({ drafts: [], issues: [`${written.draftId}: ${agentRefusalLabel("not-granted", "propose")}`] });
  await expect(buddy.caller.buddy.applyDrafts({ draftIds: [written.draftId], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused, message: agentRefusalLabel("not-granted", "propose") },
  });
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);

  await buddy.caller.buddy.setGrants({ actions: PROPOSAL_GRANTS });
  expect((await buddy.caller.buddy.reviewDrafts()).drafts).toMatchObject([{ kind: "rule", path: written.draftId }]);
  expect((await buddy.caller.buddy.applyDrafts({ draftIds: [written.draftId], timeZone: UTC_TIME_ZONE })).applied).toEqual([written.draftId]);
  expect(await buddy.caller.automation.listOwnerRules()).toMatchObject([{ name: "Count edits", origin: "buddy", enabled: true }]);
});

test("deleting the buddy deletes its waiting drafts", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  expect(await root.services.buddy.writeDraft({ principal: buddy.principal, kind: "rule", value: rule("Count edits") })).toMatchObject({ kind: "stored" });
  expect((await buddy.caller.buddy.reviewDrafts()).drafts).toHaveLength(1);

  await buddy.caller.buddy.delete();
  await buddy.caller.buddy.hatch({ grants: [], connectionId: await buddyModel(buddy.caller) });
  expect(await buddy.caller.buddy.reviewDrafts()).toEqual({ drafts: [], issues: [] });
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
// An authored file beside the plugin's entry, which the removal below takes out.
const ASSET_PATH = "assets/notes.txt";
const writePlugin = (main: string): string =>
  `${writeFile(PLUGIN_MANIFEST_ENTRY, PLUGIN_MANIFEST)} && printf '%s' '${main}' > /work/${PLUGIN_MAIN_ENTRY} && mkdir -p /work/assets && printf 'notes' > /work/${ASSET_PATH}`;

test("approving the plugin beside a rule installs both, shows the plugin's files without the rule, and a later removal reads as removed", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`${writePlugin("// tally")} && ${writeFile(rulePath("count"), rule("Count edits"))}`);

  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  // The rule is its own card, never a file of the plugin.
  expect(screen).toMatchObject({ issues: [], buddySays: "", proposals: [{ kind: "rule", path: rulePath("count") }] });
  expect(screen.plugin?.files.map((file) => ({ path: file.path, change: file.change }))).toEqual([
    { path: ASSET_PATH, change: "added" },
    { path: PLUGIN_MAIN_ENTRY, change: "added" },
    { path: PLUGIN_MANIFEST_ENTRY, change: "added" },
  ]);

  const applied = await apply(buddy, screen, [BUDDY_PLUGIN_ITEM, rulePath("count")]);
  expect(applied).toMatchObject({ plugin: { slug: PLUGIN_MANIFEST.id }, applied: [BUDDY_PLUGIN_ITEM, rulePath("count")] });
  expect((await buddy.caller.plugin.list()).map((view) => view.slug)).toEqual([PLUGIN_MANIFEST.id]);
  expect((await buddy.caller.automation.listOwnerRules()).map((view) => view.name)).toEqual(["Count edits"]);

  await buddy.run(`rm /work/${ASSET_PATH}`);
  expect((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).plugin).toMatchObject({
    diffBase: "installed",
    files: [{ path: ASSET_PATH, change: "removed", after: null }],
  });
});

test("a pin over an older snapshot is refused for the plugin and for a file, and approving the plugin alone leaves the head", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`${writePlugin("// v1")} && ${writeFile(rulePath("count"), rule("Count edits"))}`);
  const older = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  await buddy.run(`${writePlugin("// v2")} && ${writeFile(rulePath("count"), rule("Count edits, renamed"))}`);
  const current = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  // Today's digests over yesterday's snapshot: what the pin names is not what it reviewed.
  const forged = { ...current, pin: { ...current.pin, snapshotId: older.pin.snapshotId } };
  for (const [item, message] of [
    [BUDDY_PLUGIN_ITEM, "this session's plugin is not the one you reviewed; review it again"],
    [rulePath("count"), `your familiar changed ${rulePath("count")} after you reviewed it; review it again`],
    [rulePath("absent"), `${rulePath("absent")} is not on the screen you reviewed; review it again`],
  ] as const) {
    await expect(apply(buddy, forged, [item])).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale, message } });
  }
  expect(await buddy.caller.plugin.list()).toEqual([]);
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);

  expect(await apply(buddy, current, [BUDDY_PLUGIN_ITEM])).toMatchObject({ plugin: { slug: PLUGIN_MANIFEST.id }, applied: [BUDDY_PLUGIN_ITEM] });
  // Nothing was taken out, so the session's head is the one reviewed and the rule still waits on it.
  const after = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(after.pin.snapshotId).toBe(current.pin.snapshotId);
  expect(after.proposals).toMatchObject([{ path: rulePath("count"), view: { name: "Count edits, renamed" } }]);
});

test("a pin that names a file which is no proposal is refused at approval, and the real proposal beside it still applies", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`${writeFile(rulePath("count"), rule("Count edits"))} && printf 'x' > /work/notes.txt`);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  // The pin is the client's to send: it may name any file of the snapshot with its real digest, a plain file included.
  const forged = { ...screen.pin, items: [{ path: "notes.txt", digest: createHash("sha256").update("x").digest("hex") }] };
  // A file no kind owns parses to no items and no issue, so the refusal is the bare check line.
  await expect(
    buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: forged, items: ["notes.txt"], timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused, message: "your familiar's proposal no longer passes its check:\n" },
  });
  expect(await buddy.caller.automation.listOwnerRules()).toEqual([]);

  expect((await apply(buddy, screen, [rulePath("count")])).applied).toEqual([rulePath("count")]);
});

test("a plugin edited after the review is refused stale at approval; the reviewed bytes written back apply", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  // The head holds another plugin now, though the pin's own snapshot still holds the reviewed one.
  await buddy.run(writePlugin("// v2"));
  await expect(apply(buddy, screen, [BUDDY_PLUGIN_ITEM])).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale } });
  expect(await buddy.caller.plugin.list()).toEqual([]);

  // The control: with the reviewed bytes back in the head the same screen applies, so the refusal was the edit's.
  await buddy.run(writePlugin("// v1"));
  expect(await apply(buddy, screen, [BUDDY_PLUGIN_ITEM])).toMatchObject({ plugin: { slug: PLUGIN_MANIFEST.id }, applied: [BUDDY_PLUGIN_ITEM] });
});

test("a plugin that lost its manifest after the review is refused as no bundle, and the manifest written back applies", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });

  await buddy.run(`rm /work/${PLUGIN_MANIFEST_ENTRY}`);
  await expect(apply(buddy, screen, [BUDDY_PLUGIN_ITEM])).rejects.toMatchObject({
    cause: {
      code: BUDDY_OP_CODES.notBundle,
      message: `this session holds no ${PLUGIN_MANIFEST_ENTRY} to install; build the plugin first`,
    },
  });
  expect(await buddy.caller.plugin.list()).toEqual([]);

  await buddy.run(writeFile(PLUGIN_MANIFEST_ENTRY, PLUGIN_MANIFEST));
  expect(await apply(buddy, screen, [BUDDY_PLUGIN_ITEM])).toMatchObject({ plugin: { slug: PLUGIN_MANIFEST.id } });
});

test("a proposal file that is not text shows as an issue on an otherwise empty screen, while a session with nothing to review is refused", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  const empty = await buddy.caller.buddy.startSession({ name: "empty" });
  await expect(buddy.caller.buddy.reviewSession({ sessionId: empty.id })).rejects.toMatchObject({
    cause: {
      code: BUDDY_OP_CODES.notBundle,
      message: `this session holds no ${PLUGIN_MANIFEST_ENTRY} and no proposal to review`,
    },
  });

  // A lone 0xff byte is not UTF-8; printf's octal escape would write the code point as two valid bytes.
  await buddy.run(`mkdir -p /work/${BUDDY_RULE_PROPOSALS_DIR} && printf '/w==' | base64 -d > /work/${rulePath("binary")}`);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(screen).toMatchObject({ plugin: null, proposals: [], pin: { items: [] } });
  expect(screen.issues).toHaveLength(1);
  expect(screen.issues[0]).toContain(rulePath("binary"));
});

test("approving the plugin from its own screen grows the buddy's bond by the plugin-approved event", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  const before = (await buddy.caller.buddy.companion()).bond.xp;

  await buddy.caller.buddy.installSession({ sessionId: buddy.sessionId, pin: present(screen.plugin).pin, enable: false });
  expect((await buddy.caller.buddy.companion()).bond.xp).toBe(before + BUDDY_EVENT_DEFS["plugin-approved"].xp);
});

test("a plugin edited after its install waits for approval again", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [BUDDY_PLUGIN_ITEM]);
  expect(await buddy.caller.buddy.listProposals()).toEqual([]);

  await buddy.run(writePlugin("// v2"));
  expect((await buddy.caller.buddy.listProposals()).map((session) => session.id)).toEqual([buddy.sessionId]);
});

test("an untouched fork of an install waits for nothing, even after the install it forked is removed", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const installed = present((await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [BUDDY_PLUGIN_ITEM])).plugin);
  const fork = await buddy.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId: installed.id } });
  expect(await buddy.caller.buddy.listProposals()).toEqual([]);

  // The source's own install is gone, so its session offers the plugin again; the fork changed nothing and offers none.
  await buddy.caller.plugin.uninstall({ pluginId: installed.id });
  const waiting = (await buddy.caller.buddy.listProposals()).map((session) => session.id);
  expect(waiting).toEqual([buddy.sessionId]);
  expect(waiting).not.toContain(fork.id);
});

test("an install made after the review stales the screen at both doors, and a fresh review of the same session applies", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(present(screen.plugin).pin.installedDigest).toBeNull();

  // Another session of the same buddy installs the plugin with the same id before this screen is answered.
  const other = await buddy.caller.buddy.startSession({ name: "other" });
  const ran = await root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: other.id, script: writePlugin("// other") });
  expect(ran).toMatchObject({ kind: "finished", exitCode: 0 });
  const otherScreen = await buddy.caller.buddy.reviewSession({ sessionId: other.id });
  await buddy.caller.buddy.installSession({ sessionId: other.id, pin: present(otherScreen.plugin).pin, enable: false });

  const stale = { cause: { code: BUDDY_OP_CODES.approvalStale, message: "your installed plugin changed after you reviewed this; review it again" } };
  await expect(apply(buddy, screen, [BUDDY_PLUGIN_ITEM])).rejects.toMatchObject(stale);
  await expect(buddy.caller.buddy.installSession({ sessionId: buddy.sessionId, pin: present(screen.plugin).pin, enable: false })).rejects.toMatchObject(stale);

  // The control: the same session reviewed again names the install it would replace, and applies. The session never
  // installed, so the install it read is the row's own (`outside`), never a snapshot this session wrote.
  const fresh = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(present(fresh.plugin).diffBase).toBe("outside");
  expect(present(fresh.plugin).pin.installedDigest).not.toBeNull();
  expect(await apply(buddy, fresh, [BUDDY_PLUGIN_ITEM])).toMatchObject({ plugin: { slug: PLUGIN_MANIFEST.id } });
});

test("the install door refuses a pin whose snapshot is no longer the head, and one whose digest is not the bundle's", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const { pin } = present((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).plugin);
  const install = (given: typeof pin): ReturnType<Caller["buddy"]["installSession"]> =>
    buddy.caller.buddy.installSession({ sessionId: buddy.sessionId, pin: given, enable: false });
  const stale = { cause: { code: BUDDY_OP_CODES.approvalStale } };

  // A pin the client forged: the head's own snapshot with a digest of other bytes.
  await expect(install({ ...pin, digest: createHash("sha256").update("other").digest("hex") })).rejects.toMatchObject(stale);
  // The head moved on after the review, though the pin's own snapshot still holds the reviewed bundle.
  await buddy.run(writePlugin("// v2"));
  await expect(install(pin)).rejects.toMatchObject(stale);
  expect(await buddy.caller.plugin.list()).toEqual([]);

  // The control: a review of the head now installs.
  const { pin: current } = present((await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId })).plugin);
  expect(await install(current)).toMatchObject({ slug: PLUGIN_MANIFEST.id });
});

// A tune's file: the row's editable fields with one budget changed, naming the row and the fingerprint it was read at.
type OwnerRule = Awaited<ReturnType<Caller["automation"]["listOwnerRules"]>>[number];
const tune = (row: OwnerRule, cooldownSeconds: number, fingerprint: string): object => ({
  mode: "edit",
  ruleId: row.id,
  fingerprint,
  chatId: row.chatId,
  ...automationRuleEditableOf(row),
  cooldownSeconds,
});

test("a tune names the row and the fingerprint it read: the card shows the new cooldown, the approval writes it, and a row that moved after the card is refused", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writeFile(rulePath("count"), rule("Count edits")));
  await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [rulePath("count")]);
  const [created] = await buddy.caller.automation.listOwnerRules();
  const row = present(created);

  await buddy.run(writeFile(rulePath("tune"), tune(row, 600, automationRuleFingerprint(row))));
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(screen).toMatchObject({
    issues: [],
    proposals: [{ kind: "rule", path: rulePath("tune"), view: { mode: "edit", ruleId: row.id, name: "Count edits", cooldownSeconds: 600 } }],
  });
  expect((await apply(buddy, screen, [rulePath("tune")])).applied).toEqual([rulePath("tune")]);
  expect((await buddy.caller.automation.listOwnerRules())[0]).toMatchObject({ name: "Count edits", cooldownSeconds: 600 });

  // The row moves the way the user's own editor moves it after the card was built. The approval re-reads the row and
  // refuses the tune it did not see, rather than writing over the user's edit.
  const [tuned] = await buddy.caller.automation.listOwnerRules();
  const moved = present(tuned);
  await buddy.run(writeFile(rulePath("less"), tune(moved, 120, automationRuleFingerprint(moved))));
  const fresh = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(fresh.proposals).toMatchObject([{ path: rulePath("less"), view: { cooldownSeconds: 120 } }]);
  await buddy.caller.automation.updateRule({ ...automationRuleEditableOf(moved), cooldownSeconds: 30, ruleId: moved.id, timeZone: UTC_TIME_ZONE });
  await expect(apply(buddy, fresh, [rulePath("less")])).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused },
  });
  expect((await buddy.caller.automation.listOwnerRules())[0]).toMatchObject({ cooldownSeconds: 30 });
});

test("a draft tune whose row moves after its card is an issue at the next review, never a card", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writeFile(rulePath("count"), rule("Count edits")));
  await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [rulePath("count")]);
  const row = present((await buddy.caller.automation.listOwnerRules())[0]);

  const written = await root.services.buddy.writeDraft({ principal: buddy.principal, kind: "rule", value: tune(row, 600, automationRuleFingerprint(row)) });
  if (written.kind !== "stored") {
    throw new Error(`the draft was refused: ${written.issues.join("; ")}`);
  }
  expect((await buddy.caller.buddy.reviewDrafts()).drafts).toMatchObject([{ kind: "rule", path: written.draftId }]);

  // The user's own editor moves the row after the card was built. The review re-reads the row through the update door's
  // own check and shows the draft as an issue that names it, so the tap can never overwrite the edit the user made.
  await buddy.caller.automation.updateRule({ ...automationRuleEditableOf(row), cooldownSeconds: 30, ruleId: row.id, timeZone: UTC_TIME_ZONE });
  const review = await buddy.caller.buddy.reviewDrafts();
  expect(review.drafts).toEqual([]);
  expect(review.issues).toHaveLength(1);
  expect(review.issues[0]).toContain(written.draftId);
});

test("a tune written against a row that already moved never reaches a card, and deleting a rule is refused by name while the rule stands", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writeFile(rulePath("count"), rule("Count edits")));
  await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [rulePath("count")]);
  const [created] = await buddy.caller.automation.listOwnerRules();
  const row = present(created);

  await buddy.run(writeFile(rulePath("tune"), tune(row, 600, "a fingerprint from a row that does not read this way")));
  const refused = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(refused.proposals).toEqual([]);
  expect(refused.issues).toHaveLength(1);
  expect(refused.issues[0]?.startsWith(`${rulePath("tune")}: `)).toBe(true);

  await buddy.run(writeFile(rulePath("delete"), { mode: "delete", ruleId: row.id }));
  const deleting = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(deleting.proposals).toEqual([]);
  expect(deleting.issues).toContain(
    `${rulePath("delete")}: a rule proposal can create, tune or mint one rule preset — mode "delete" is none of them; deleting a rule is your own act in the editor`,
  );
  expect((await buddy.caller.automation.listOwnerRules()).map((view) => view.id)).toEqual([row.id]);
});

test("a proposed rule preset mints the library's own set under the familiar's origin, and the kill switch reaches it", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writeFile(rulePath("preset"), { mode: "preset", presetId: "livingLibrary", chatId: null }));

  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(screen.issues).toEqual([]);
  expect(screen.proposals).toMatchObject([
    {
      kind: "rule",
      path: rulePath("preset"),
      view: {
        mode: "preset",
        presetId: "livingLibrary",
        chatId: null,
        name: "Living library",
        rules: [{ name: "Living library", description: expect.any(String) }],
      },
    },
  ]);
  // The card's own words follow the first planned rule, and its arms are the WHOLE set's, so a spend on a later rule
  // is never hidden by a free first one.
  const card = present(screen.proposals[0]);
  if (card.kind !== "rule" || card.view.mode !== "preset") {
    throw new Error("the rule preset proposal is not a preset card");
  }
  expect(card.view.actions).toEqual(card.view.rules.flatMap((member) => member.actions));

  expect((await apply(buddy, screen, [rulePath("preset")])).applied).toEqual([rulePath("preset")]);
  const proposed = await buddy.caller.automation.listOwnerRules();
  const direct = await buddy.caller.automation.createRuleFromPreset({ chatId: null, presetId: "livingLibrary", timeZone: UTC_TIME_ZONE });
  const shapeOf = (row: (typeof proposed)[number]): object => ({
    editable: automationRuleEditableOf(row),
    rulePresetId: row.rulePresetId,
    rulePresetKnobs: row.rulePresetKnobs,
  });
  expect(proposed.map(shapeOf)).toEqual(direct.map(shapeOf));
  // The approval stamps the familiar's origin — the kill switch's whole input — and turns the set on, which the
  // user's own Add does not.
  expect(proposed.map((row) => [row.origin, row.enabled])).toEqual([[FAMILIAR_ORIGIN, true]]);
  expect(direct.map((row) => row.enabled)).toEqual([false]);

  // The positive control: the user's own mint from the same catalogue, switched on by its owner, is not the
  // familiar's to turn off. The kill switch takes the approval's set and leaves this one on.
  const own = present(direct[0]);
  await buddy.caller.automation.setRuleEnabled({ ruleId: own.id, enabled: true });
  expect(await buddy.caller.automation.disableBuddyRules()).toEqual({ disabled: proposed.length });
  const afterKill = new Map((await buddy.caller.automation.listOwnerRules()).map((row) => [row.id, row.enabled]));
  expect(proposed.map((row) => afterKill.get(row.id))).toEqual(proposed.map(() => false));
  expect(afterKill.get(own.id)).toBe(true);
});

test("a file that is no proposal is never read as one, though its bytes are not UTF-8", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  // The plugin's own image bytes sit beside a proposal and are not text; only the proposal files are read as proposals.
  await buddy.run(`${writeFile(rulePath("count"), rule("Count edits"))} && mkdir -p /work/assets && printf '/w==' | base64 -d > /work/assets/icon.bin`);

  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(screen.issues).toEqual([]);
  expect(screen.proposals).toMatchObject([{ path: rulePath("count") }]);
});

test("a pin over two proposal files that no longer parse is refused with every issue, each on its own line", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(`mkdir -p /work/${BUDDY_RULE_PROPOSALS_DIR} && printf 'no' > /work/${rulePath("first")} && printf 'no' > /work/${rulePath("second")}`);
  const [head] = (await buddy.caller.buddy.sessionHistory({ sessionId: buddy.sessionId })).entries;
  const pin = {
    snapshotId: present(head).id,
    installedDigest: null,
    items: [rulePath("first"), rulePath("second")].map((path) => ({ path, digest: createHash("sha256").update("no").digest("hex") })),
  };

  await expect(
    buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin, items: [rulePath("first"), rulePath("second")], timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject({
    cause: {
      code: BUDDY_OP_CODES.approvalRefused,
      message: `your familiar's proposal no longer passes its check:\n${rulePath("first")}: not valid JSON\n${rulePath("second")}: not valid JSON`,
    },
  });
});

test("an install changed outside the buddy reads as outside, never as the snapshot the session installed", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const installed = present((await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [BUDDY_PLUGIN_ITEM])).plugin);
  // The owner's own door moves the install after the approval: the session's last install snapshot no longer matches it.
  await root.services.plugin.upgrade({
    caller: buddy.principal,
    pluginId: installed.id,
    bundle: makePluginBundle({ ...PLUGIN_MANIFEST, version: "1.1.0" }, "// v2\n", root.clock.now()),
  });

  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  expect(screen.plugin).toMatchObject({ diffBase: "outside" });
});

test("a fork of an install reads as the import it came from, and as outside once that install moves", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const installed = present((await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [BUDDY_PLUGIN_ITEM])).plugin);
  const fork = await buddy.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId: installed.id } });

  expect(present((await buddy.caller.buddy.reviewSession({ sessionId: fork.id })).plugin)).toMatchObject({ diffBase: "import", files: [] });

  // The install moves outside the buddy: the import still holds the forked bundle, so the base is the row itself.
  await root.services.plugin.upgrade({
    caller: buddy.principal,
    pluginId: installed.id,
    bundle: makePluginBundle({ ...PLUGIN_MANIFEST, version: "1.1.0" }, "// v2\n", root.clock.now()),
  });
  expect(present((await buddy.caller.buddy.reviewSession({ sessionId: fork.id })).plugin)).toMatchObject({ diffBase: "outside" });
});

test("a fork whose install was replaced by the same bytes under a new row reads as outside, not as its import", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await buddy.run(writePlugin("// v1"));
  const installed = present((await apply(buddy, await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId }), [BUDDY_PLUGIN_ITEM])).plugin);
  const fork = await buddy.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId: installed.id } });

  // The same bytes under a new row are not the plugin this fork came from: identity, not bytes, names the base.
  await buddy.caller.plugin.uninstall({ pluginId: installed.id });
  await root.services.plugin.install({ caller: buddy.principal, bundle: makePluginBundle(PLUGIN_MANIFEST, "// v1", root.clock.now()), grant: [] });
  expect(present((await buddy.caller.buddy.reviewSession({ sessionId: fork.id })).plugin)).toMatchObject({ diffBase: "outside" });
});

test("a hand-made pin over a bundle that names no display name is refused under the name it reuses, never as undefined", async () => {
  await using root = await createServerHarness();
  const buddy = await buddyOf(root);
  await root.services.plugin.install({ caller: buddy.principal, bundle: makePluginBundle(PLUGIN_MANIFEST, "// tally", root.clock.now()), grant: [] });
  // A valid update to the same id gives the screen the install digest the later hand-made pin reuses.
  await buddy.run(`${writeFile(PLUGIN_MANIFEST_ENTRY, { ...PLUGIN_MANIFEST, version: "2.0.0" })} && printf '%s' '// tally' > /work/${PLUGIN_MAIN_ENTRY}`);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  const { installedDigest } = present(screen.plugin).pin;

  // The familiar rewrites the manifest without a display name; no review can produce this pin, so the client made it.
  const nameless = {
    id: PLUGIN_MANIFEST.id,
    version: "2.1.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: PLUGIN_MANIFEST.description,
    capabilities: [],
  };
  await buddy.run(writeFile(PLUGIN_MANIFEST_ENTRY, nameless));
  const [head] = (await buddy.caller.buddy.sessionHistory({ sessionId: buddy.sessionId })).entries;
  const bundle = new Map([
    [PLUGIN_MANIFEST_ENTRY, Buffer.from(JSON.stringify(nameless))],
    [PLUGIN_MAIN_ENTRY, Buffer.from("// tally")],
  ]);
  const digest = createHash("sha256")
    .update(
      [...bundle.keys()]
        .toSorted()
        .map(
          (path) =>
            `${path}\0${createHash("sha256")
              .update(present(bundle.get(path)))
              .digest("hex")}\n`,
        )
        .join(""),
    )
    .digest("hex");

  await expect(
    buddy.caller.buddy.installSession({ sessionId: buddy.sessionId, pin: { snapshotId: present(head).id, digest, installedDigest }, enable: false }),
  ).rejects.toMatchObject({
    cause: {
      code: BUDDY_OP_CODES.approvalRefused,
      message: `this plugin uses the id of your installed plugin "Tally" 1.0.0 under the name "", so installing it would replace "Tally"; ask your familiar to give it its own id, or to keep the name "Tally"`,
    },
  });
});
