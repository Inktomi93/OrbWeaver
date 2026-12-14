// @subject packages/server/src/domain/buddy/verbs/fork.ts
// @subject packages/server/src/domain/buddy/substrate/fork.ts
// @subject packages/server/src/domain/plugin/verbs/bundle-files.ts
// A buddy fork through the composed root and the tRPC door (D365). A fork starts a session from one of the caller's
// installs or a shipped showcase plugin and records its source and version. The upstream merge is file-level and
// three-way: one-side changes merge by themselves, both-side changes wait for the caller's choice pinned to that
// upstream, and the result installs through the plugin domain's own consent path.

import { execFile, spawn } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { BuddyMergeChoice } from "@orb/contracts/buddy";
import { BUDDY_RULE_PROPOSALS_DIR } from "@orb/contracts/buddy";
import { characterHandleSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import type { PluginCapability, PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, PLUGIN_UI_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { PluginId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import {
  createServerHarness,
  makeAssetBytes,
  makePluginBundle,
  requireShowcaseManifest,
  seedChatInvite,
  seedInvitedChatParticipant,
} from "@orb/testkit/node/composed";
import { testProcessEnv } from "@orb/tooling/floor/process/process-env";
import type { WorkbenchRunResult } from "@orb/workbench";
import { strToU8 } from "fflate";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_PLUGIN_ITEM } from "#server/domain/buddy/substrate/index.ts";
import { RUN_CHANGES } from "#workbench/commands.ts";
import { WORK_BYTES_MAX } from "#workbench/limits.ts";
import { buddyModel } from "../buddy-model.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Session = Awaited<ReturnType<Caller["buddy"]["forkPlugin"]>>;

type Approval = Awaited<ReturnType<Caller["buddy"]["reviewSession"]>>;

/** The plugin half of a session's approval screen; every session this suite reviews holds a plugin. */
function pluginOf(approval: Approval): NonNullable<Approval["plugin"]> {
  if (approval.plugin === null) {
    throw new Error("the approval screen holds no plugin");
  }
  return approval.plugin;
}

const SLOW = { tags: ["slow" as const], timeout: 120_000 };
const SLUG = "forked";
const SHOWCASE = "scene-chips";
const ICON = "ui/assets/icon.png";
const SHOWCASE_PACKAGE = fileURLToPath(new URL("../../../../../packages/showcase-plugins", import.meta.url));
const COMPOSED_DOOR = new URL("../../../../support/node/composed.ts", import.meta.url).href;

const execNode = promisify(execFile);

interface User {
  readonly principal: Principal;
  readonly caller: Caller;
}

async function hatchedUser(root: ServerTestHarness, role?: "admin"): Promise<User> {
  const account = await root.actor(role === undefined ? {} : { role });
  const caller = await root.internalCallerFor(account.id);
  await caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(caller) });
  return { principal: await root.principalFor(account.id), caller };
}

async function buddyRoot(options: ServerHarnessOptions = {}): Promise<ServerTestHarness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness(options));
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

function manifest(version: string, extra: Partial<PluginManifest> = {}): PluginManifest {
  return pluginManifestSchema.parse({
    id: SLUG,
    name: SLUG,
    version,
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "A plugin a buddy forks.",
    capabilities: [] satisfies PluginCapability[],
    ...extra,
  });
}

function bundle(root: ServerTestHarness, plugin: PluginManifest, main: string, entries: Readonly<Record<string, Uint8Array>> = {}): Uint8Array {
  return makePluginBundle(plugin, main, root.clock.now(), entries);
}

async function installed(root: ServerTestHarness, user: User, bytes: Uint8Array): Promise<PluginId> {
  return (await root.services.plugin.install({ caller: user.principal, bundle: bytes, grant: [] })).id;
}

async function upgraded(root: ServerTestHarness, user: User, pluginId: PluginId, bytes: Uint8Array): Promise<void> {
  await root.services.plugin.upgrade({ caller: user.principal, pluginId, bundle: bytes });
}

async function run(root: ServerTestHarness, user: User, session: Session, script: string): Promise<Extract<WorkbenchRunResult, { kind: "finished" }>> {
  const result = await root.services.buddy.runWorkbench({ principal: user.principal, sessionId: session.id, script });
  if (result.kind !== "finished") {
    throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
  }
  return result;
}

/** A bash `printf` that writes `text` to `path` byte for byte. */
function write(path: string, text: string): string {
  return `printf '%s' '${text.replaceAll("'", "'\\''")}' > ${path}`;
}

/** The user's approval of the session as its review screen shows it. */
async function approve(user: User, session: Session): ReturnType<Caller["buddy"]["installSession"]> {
  const { pin } = pluginOf(await user.caller.buddy.reviewSession({ sessionId: session.id }));
  return await user.caller.buddy.installSession({ sessionId: session.id, pin, enable: false });
}

async function head(user: User, session: Session): Promise<string | undefined> {
  return (await user.caller.buddy.listSessions()).find((listed) => listed.id === session.id)?.headSnapshotId;
}

test("a fork installed over its source row, then a newer upstream over that row, merges and reinstalls through consent", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });

  await run(root, user, session, "printf '// mine\\n' >> main.js");
  const first = await approve(user, session);
  expect(first).toMatchObject({ id: pluginId, version: "1.0.0" });
  // The row now holds the fork's own output, so it is no upstream change.
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toEqual({ kind: "current", version: "1.0.0" });

  // The newer upstream widens reach and leaves main.js as the fork's base had it.
  await upgraded(root, user, pluginId, bundle(root, manifest("1.1.0", { capabilities: ["chat.read"] }), "// v1\n"));
  const merged = await user.caller.buddy.mergeUpstream({ sessionId: session.id });
  expect(merged).toMatchObject({ kind: "merged", fromVersion: "1.0.0", toVersion: "1.1.0", handedToBuddy: [] });
  expect((await user.caller.buddy.sessionHistory({ sessionId: session.id })).entries[0]?.message).toBe("merge forked 1.1.0");
  expect(await head(user, session)).toBe(merged.kind === "merged" ? merged.snapshotId : "not merged");

  expect((await run(root, user, session, "cat main.js")).stdout).toBe("// v1\n// mine\n");
  // The upstream's widening still waits on the row; approving the merged session answers it with what it declares.
  expect(await approve(user, session)).toMatchObject({
    id: pluginId,
    version: "1.1.0",
    status: "disabled",
    reconsentPending: false,
    grantedCapabilities: ["chat.read"],
    declaredCapabilities: ["chat.read"],
  });
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toEqual({ kind: "current", version: "1.1.0" });

  // The next merge's base is the 1.1.0 import, so only upstream changed the manifest since.
  await upgraded(root, user, pluginId, bundle(root, manifest("1.2.0", { capabilities: ["chat.read"] }), "// v1\n"));
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toMatchObject({ kind: "merged", fromVersion: "1.1.0", toVersion: "1.2.0" });
});

const textOf = (bytes: Uint8Array | undefined): string | undefined => (bytes === undefined ? undefined : new TextDecoder().decode(bytes));

async function rowMain(root: ServerTestHarness, user: User, pluginId: PluginId): Promise<string | undefined> {
  return textOf((await root.services.plugin.getBundle({ caller: user.principal, pluginId })).files.get(PLUGIN_MAIN_ENTRY));
}

test("an outside change to an installed fork shows an outside base, stales an approval shown before it, and an informed overwrite installs", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  await run(root, user, session, "printf '// mine\\n' >> main.js");
  await approve(user, session);
  await run(root, user, session, "printf '// more\\n' >> main.js");
  const before = await user.caller.buddy.reviewSession({ sessionId: session.id });
  expect(before).toMatchObject({ plugin: { diffBase: "installed", files: [{ path: PLUGIN_MAIN_ENTRY, before: "// v1\n// mine\n" }] } });

  // The user changes the installed plugin outside the buddy, at the same version.
  await upgraded(root, user, pluginId, bundle(root, manifest("1.0.0", { description: "edited outside" }), "// v1\n// mine\n// user\n"));
  await expect(user.caller.buddy.installSession({ sessionId: session.id, pin: pluginOf(before).pin, enable: false })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale },
  });
  await expect(
    user.caller.buddy.applyProposals({ sessionId: session.id, pin: before.pin, items: [BUDDY_PLUGIN_ITEM], timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalStale } });
  expect(await rowMain(root, user, pluginId)).toBe("// v1\n// mine\n// user\n");

  // The screen diffs from what the row holds now, so the user sees the edit an overwrite would undo.
  const outside = await user.caller.buddy.reviewSession({ sessionId: session.id });
  expect(outside).toMatchObject({
    plugin: {
      diffBase: "outside",
      files: [
        { path: PLUGIN_MAIN_ENTRY, change: "changed", before: "// v1\n// mine\n// user\n", after: "// v1\n// mine\n// more\n" },
        { path: PLUGIN_MANIFEST_ENTRY, change: "changed" },
      ],
    },
  });
  expect(await user.caller.buddy.installSession({ sessionId: session.id, pin: pluginOf(outside).pin, enable: false })).toMatchObject({
    id: pluginId,
    version: "1.0.0",
  });
  expect(await rowMain(root, user, pluginId)).toBe("// v1\n// mine\n// more\n");
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({ plugin: { diffBase: "installed", files: [] } });
});

test("a fork of an install whose row changed before the fork ever installed diffs from the row, not the import", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({ plugin: { diffBase: "import", files: [] } });

  await upgraded(root, user, pluginId, bundle(root, manifest("1.0.0"), "// v1\n// user\n"));
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({
    plugin: { diffBase: "outside", files: [{ path: PLUGIN_MAIN_ENTRY, change: "changed", before: "// v1\n// user\n", after: "// v1\n" }] },
  });
});

test("a fork's import is the base only for the install it came from, not for the same plugin installed again after an uninstall", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const forked = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId: forked } });
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({ plugin: { diffBase: "import", files: [] } });

  await user.caller.plugin.uninstall({ pluginId: forked });
  const again = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  expect(again).not.toBe(forked);
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({ plugin: { diffBase: "outside" } });
});

// Each choice settles the one file both sides changed; the user's other outside edit merges by itself either way.
const INSTALL_MERGE_CASES: readonly (readonly [BuddyMergeChoice, string])[] = [
  ["keep-theirs", "// v1\n// mine\n// more\n"],
  ["take-upstream", "// v1\n// mine\n// user\n"],
];

test.for(INSTALL_MERGE_CASES)("a merge from the install under %s keeps the user's outside edit", SLOW, async ([choice, main]) => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  await run(root, user, session, "printf '// mine\\n' >> main.js");
  await approve(user, session);
  await run(root, user, session, "printf '// more\\n' >> main.js");
  await upgraded(root, user, pluginId, bundle(root, manifest("1.0.0", { description: "edited outside" }), "// v1\n// mine\n// user\n"));
  const before = await head(user, session);

  // Against the install, only main.js changed on both sides since the session installed it.
  const conflicts = await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" });
  // The answer carries all three sides of the file, so the user sees what they settle.
  expect(conflicts).toMatchObject({
    kind: "conflicts",
    fromVersion: "1.0.0",
    toVersion: "1.0.0",
    conflicts: [{ path: PLUGIN_MAIN_ENTRY, binary: false, base: "// v1\n// mine\n", ours: "// v1\n// mine\n// more\n", theirs: "// v1\n// mine\n// user\n" }],
  });
  expect(await head(user, session)).toBe(before);
  const upstream = conflicts.kind === "conflicts" ? { version: conflicts.toVersion, digest: conflicts.digest } : { version: "", digest: "" };

  const merged = await user.caller.buddy.mergeUpstream({
    sessionId: session.id,
    from: "install",
    resolutions: { upstream, choices: [{ path: PLUGIN_MAIN_ENTRY, choice }] },
  });
  expect(merged).toMatchObject({ kind: "merged", toVersion: "1.0.0", handedToBuddy: [] });
  const shown = await run(root, user, session, `cat main.js && grep -c '"description":"edited outside"' ${PLUGIN_MANIFEST_ENTRY}`);
  expect(shown.stdout).toBe(`${main}1\n`);
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" })).toEqual({ kind: "current", version: "1.0.0" });
  // The merge settled the session against the row, and the row still holds the user's edit until the user approves.
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({ plugin: { diffBase: "outside" } });
  expect(await rowMain(root, user, pluginId)).toBe("// v1\n// mine\n// user\n");
});

test("a merge from the install refuses a session whose plugin the user holds no install of", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" })).toEqual({ kind: "current", version: "1.0.0" });
  await user.caller.plugin.uninstall({ pluginId });
  await expect(user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.notInstalled },
  });
});

test("a merge from the install of a fork that never installed takes the fork's import as its base", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const source = manifest("1.0.0", { capabilities: ["ui.surface"], uiEntry: PLUGIN_UI_ENTRY });
  const pluginId = await installed(root, user, bundle(root, source, "// v1\n", { [PLUGIN_UI_ENTRY]: strToU8("// ui v1\n") }));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  // The session never installed, so the fork's import is the base. Its notes file is no bundle entry, and it leaves
  // the entry the newer row dropped untouched.
  await run(root, user, session, "printf '// note\\n' > notes.ts");

  await upgraded(root, user, pluginId, bundle(root, manifest("1.1.0"), "// v2\n"));
  const merged = await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" });
  expect(merged).toMatchObject({ kind: "merged", fromVersion: "1.0.0", toVersion: "1.1.0", handedToBuddy: [] });
  expect((await user.caller.buddy.sessionHistory({ sessionId: session.id })).entries[0]?.message).toBe("merge the installed forked 1.1.0");
  // Upstream's new main answers, the note the bundle never carried stays, and the entry the row dropped is gone.
  expect((await run(root, user, session, "cat main.js && cat notes.ts && ls")).stdout).toBe("// v2\n// note\nmain.js\nmanifest.json\nnotes.ts\n");
});

test("a merge from the install waits per file, refuses choices pinned to another upstream, and hands both conflicts over", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  await run(
    root,
    user,
    session,
    `${write(PLUGIN_MANIFEST_ENTRY, JSON.stringify(manifest("1.0.0", { description: "mine" })))} && printf '// mine\\n' >> main.js`,
  );
  // The user changes the row outside the buddy at the same version: both sides changed the manifest and main.
  await upgraded(root, user, pluginId, bundle(root, manifest("1.0.0", { description: "outside" }), "// v1\n// user\n"));
  const before = await head(user, session);

  const conflicts = await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" });
  expect(conflicts).toMatchObject({
    kind: "conflicts",
    fromVersion: "1.0.0",
    toVersion: "1.0.0",
    conflicts: [{ path: PLUGIN_MAIN_ENTRY }, { path: PLUGIN_MANIFEST_ENTRY }],
  });
  if (conflicts.kind !== "conflicts") {
    throw new Error("the merge did not conflict");
  }
  const pin = { version: conflicts.toVersion, digest: conflicts.digest };
  const partial = [{ path: PLUGIN_MAIN_ENTRY, choice: "hand-to-buddy" }] as const;
  const choices = [
    { path: PLUGIN_MAIN_ENTRY, choice: "hand-to-buddy" },
    { path: PLUGIN_MANIFEST_ENTRY, choice: "hand-to-buddy" },
  ] as const;

  // A choice left out keeps the merge waiting, and nothing is written.
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install", resolutions: { upstream: pin, choices: partial } })).toMatchObject({
    kind: "conflicts",
  });
  expect(await head(user, session)).toBe(before);

  // A choice pinned to another version or another digest is refused, not settled against today's row.
  await expect(
    user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install", resolutions: { upstream: { version: "9.9.9", digest: pin.digest }, choices } }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.mergeStale } });
  await expect(
    user.caller.buddy.mergeUpstream({
      sessionId: session.id,
      from: "install",
      resolutions: { upstream: { version: pin.version, digest: "0".repeat(64) }, choices },
    }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.mergeStale } });
  expect(await head(user, session)).toBe(before);

  const merged = await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install", resolutions: { upstream: pin, choices } });
  expect(merged).toMatchObject({ kind: "merged", fromVersion: "1.0.0", toVersion: "1.0.0", handedToBuddy: [PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY] });

  // Each handed file carries the diff3 markers, labelled with the row's slug and the imported base.
  const markers = ["<<<<<<< yours", "// v1", "// mine", "||||||| forked 1.0.0", "// v1", "=======", "// v1", "// user", ">>>>>>> the installed forked 1.0.0"];
  expect((await run(root, user, session, "cat main.js")).stdout).toBe(`${markers.join("\n")}\n`);

  const messages = (await user.caller.buddy.sessionHistory({ sessionId: session.id })).entries.map((entry) => entry.message);
  expect(messages[0]).toBe("merge the installed forked 1.0.0; conflicts handed to the familiar: main.js, manifest.json");
});

test("a session the buddy built from scratch merges from the user's install with an empty base", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.startSession({ name: "built" });
  await run(root, user, session, `${write(PLUGIN_MANIFEST_ENTRY, JSON.stringify(manifest("1.0.0")))} && ${write(PLUGIN_MAIN_ENTRY, "// mine\n")}`);
  await upgraded(root, user, pluginId, bundle(root, manifest("1.0.0"), "// user\n"));

  // The session reaches no import, so nothing is common history: both sides' main differs and waits.
  const conflicted = await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" });
  expect(conflicted).toMatchObject({ kind: "conflicts", fromVersion: "1.0.0" });
  expect(conflicted.kind === "conflicts" ? conflicted.conflicts.map((file) => file.path) : []).toContain(PLUGIN_MAIN_ENTRY);
});

test("a merge from the install takes no base from an import that forked another plugin", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const forked = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const other = await installed(root, user, bundle(root, manifest("1.0.0", { id: "other" }), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId: forked } });
  // The session's manifest now names the other install, whose row changes outside the buddy.
  await run(root, user, session, write(PLUGIN_MANIFEST_ENTRY, JSON.stringify(manifest("1.0.0", { id: "other" }))));
  await upgraded(root, user, other, bundle(root, manifest("1.0.0", { id: "other" }), "// v2\n"));

  // The fork import belongs to another plugin, so it is no base: main differs on both sides and waits.
  const conflicted = await user.caller.buddy.mergeUpstream({ sessionId: session.id, from: "install" });
  expect(conflicted).toMatchObject({ kind: "conflicts" });
  expect(conflicted.kind === "conflicts" ? conflicted.conflicts.map((file) => file.path) : []).toContain(PLUGIN_MAIN_ENTRY);
});

test("a fork whose own manifest widens reach shows the widening, and only a fresh approval of it installs", SLOW, async () => {
  // The source plugin runs before the fork lands, so the root spawns the real plugin broker.
  await using root = await buddyRoot({ pluginSpawn: spawn });
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  await root.services.plugin.setGrant({ caller: user.principal, pluginId, grant: [], acknowledgedNetHosts: [], enable: true });
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  const untouched = await user.caller.buddy.reviewSession({ sessionId: session.id });
  expect(untouched).toMatchObject({ plugin: { diffBase: "import", files: [], review: { widening: { capabilities: [], netHosts: [] } } } });

  await run(root, user, session, write(PLUGIN_MANIFEST_ENTRY, JSON.stringify(manifest("1.0.1", { capabilities: ["chat.read"] }))));
  const widened = await user.caller.buddy.reviewSession({ sessionId: session.id });
  expect(widened).toMatchObject({
    plugin: {
      diffBase: "import",
      files: [{ path: PLUGIN_MANIFEST_ENTRY, change: "changed" }],
      review: { installed: { id: pluginId, version: "1.0.0" }, widening: { capabilities: ["chat.read"] }, manifest: { capabilities: ["chat.read"] } },
    },
  });
  // An approval of the screen from before the widening names a head that has moved on.
  await expect(user.caller.buddy.installSession({ sessionId: session.id, pin: pluginOf(untouched).pin, enable: false })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale },
  });
  expect((await user.caller.plugin.list()).find((plugin) => plugin.id === pluginId)).toMatchObject({ version: "1.0.0", status: "enabled" });

  expect(await user.caller.buddy.installSession({ sessionId: session.id, pin: pluginOf(widened).pin, enable: false })).toMatchObject({
    id: pluginId,
    version: "1.0.1",
    status: "enabled",
    reconsentPending: false,
    grantedCapabilities: ["chat.read"],
  });
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({ plugin: { diffBase: "installed", files: [] } });
});

test("files changed on both sides wait for a choice per file, pinned to the upstream they were chosen against", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const withUi = (version: string, description: string): PluginManifest =>
    manifest(version, { description, capabilities: ["ui.surface"], uiEntry: PLUGIN_UI_ENTRY });
  const upstream = (version: string, main: string): Uint8Array =>
    bundle(root, withUi(version, "base"), `// ${main}\n`, {
      [PLUGIN_UI_ENTRY]: strToU8(`// ui ${main}\n`),
      [ICON]: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
    });
  const pluginId = await installed(root, user, upstream("1.0.0", "v1"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  const edits = [write(PLUGIN_MANIFEST_ENTRY, JSON.stringify(withUi("1.0.0", "mine"))), "printf '// mine\\n' > main.js", "rm ui.js", `rm ${ICON}`];
  await run(root, user, session, edits.join(" && "));
  await upgraded(root, user, pluginId, upstream("2.0.0", "v2"));
  const before = await head(user, session);
  const conflicted = [PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, PLUGIN_UI_ENTRY, ICON];

  const atV2 = await user.caller.buddy.mergeUpstream({ sessionId: session.id });
  // Text files carry their sides, a side the user removed reads as absent, and the image is no text, so it carries none.
  expect(atV2).toMatchObject({
    kind: "conflicts",
    fromVersion: "1.0.0",
    toVersion: "2.0.0",
    conflicts: [
      { path: PLUGIN_MAIN_ENTRY, binary: false, base: "// v1\n", ours: "// mine\n", theirs: "// v2\n" },
      { path: PLUGIN_MANIFEST_ENTRY, binary: false },
      { path: PLUGIN_UI_ENTRY, binary: false, base: "// ui v1\n", ours: null, theirs: "// ui v2\n" },
      { path: ICON, binary: true, base: null, ours: null, theirs: null },
    ],
  });
  const pinV2 = atV2.kind === "conflicts" ? { version: atV2.toVersion, digest: atV2.digest } : { version: "", digest: "" };

  // A choice left out keeps the merge waiting, and nothing is written.
  const partial = [{ path: PLUGIN_MAIN_ENTRY, choice: "hand-to-buddy" }] as const;
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: pinV2, choices: partial } })).toMatchObject({
    kind: "conflicts",
    conflicts: conflicted.map((path) => expect.objectContaining({ path })),
  });
  expect(await head(user, session)).toBe(before);

  // Upstream moves on: choices made against 2.0.0 are refused by name.
  await upgraded(root, user, pluginId, upstream("3.0.0", "v3"));
  const choices = [
    { path: PLUGIN_MANIFEST_ENTRY, choice: "hand-to-buddy" },
    { path: PLUGIN_MAIN_ENTRY, choice: "hand-to-buddy" },
    { path: PLUGIN_UI_ENTRY, choice: "take-upstream" },
    { path: ICON, choice: "take-upstream" },
  ] as const;
  await expect(user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: pinV2, choices } })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.mergeStale },
  });
  expect(await head(user, session)).toBe(before);

  const atV3 = await user.caller.buddy.mergeUpstream({ sessionId: session.id });
  const pinV3 = atV3.kind === "conflicts" ? { version: atV3.toVersion, digest: atV3.digest } : { version: "", digest: "" };
  // The version and the digest are each checked: one field off is stale on its own.
  await expect(
    user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: { version: "9.9.9", digest: pinV3.digest }, choices } }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.mergeStale } });
  await expect(
    user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: { version: pinV3.version, digest: "0".repeat(64) }, choices } }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.mergeStale } });
  // An image cannot carry conflict markers.
  const imageHandOff = choices.map((entry) => (entry.path === ICON ? { path: ICON, choice: "hand-to-buddy" as const } : entry));
  await expect(user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: pinV3, choices: imageHandOff } })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.handOffBinary },
  });
  expect(await head(user, session)).toBe(before);

  const merged = await user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: pinV3, choices } });
  expect(merged).toMatchObject({ kind: "merged", fromVersion: "1.0.0", toVersion: "3.0.0", handedToBuddy: [PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY] });

  const shown = await run(root, user, session, `cat main.js ui.js && grep -c '"description":"mine"' ${PLUGIN_MANIFEST_ENTRY} && ls ${ICON}`);
  const markers = ["<<<<<<< yours", "// mine", `||||||| ${SLUG} 1.0.0`, "// v1", "=======", "// v3", `>>>>>>> ${SLUG} 3.0.0`];
  expect(shown.stdout).toBe([...markers, "// ui v3", "1", ICON, ""].join("\n"));
  // The merge's own message names the upstream it read and every conflict it handed over.
  expect((await user.caller.buddy.sessionHistory({ sessionId: session.id })).entries.map((entry) => entry.message)[0]).toBe(
    `merge ${SLUG} 3.0.0; conflicts handed to the familiar: main.js, manifest.json`,
  );
});

test("a showcase fork carries its authored source alone and reads as current against what this server ships", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const version = (await requireShowcaseManifest(SHOWCASE)).version;
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "showcase", slug: SHOWCASE } });

  const listing = (await run(root, user, session, "ls")).stdout.split("\n");
  expect(listing).toEqual(expect.arrayContaining(["main.ts", PLUGIN_MANIFEST_ENTRY]));
  // The shipped bundle's built entry stays out, so the fork compiles as it stands and installs only what it builds.
  expect(listing).not.toContain(PLUGIN_MAIN_ENTRY);
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toEqual({ kind: "current", version });
  // The session's root names the source and version it forked.
  expect((await user.caller.buddy.sessionHistory({ sessionId: session.id })).entries.map((entry) => entry.message)).toStrictEqual([`${SHOWCASE} ${version}`]);
});

test("a fork of a showcase plugin this server does not ship is refused", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  await expect(user.caller.buddy.forkPlugin({ name: "missing", source: { kind: "showcase", slug: "not-shipped" } })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.importRefused },
  });
});

// The server reads the shipped showcase source beside the `@orb/showcase-plugins` module, so a newer shipped version
// is a newer package on disk. The case copies that package, unchanged, into a temp layout and runs the composed root in
// a fresh Node process whose resolve hook loads the copy: no in-process import can move where the module reads from.
// The driver changes the copy's files between verbs, as a server upgrade changes what ships.
test("a showcase fork follows a newer shipped source, and refuses one that breaks the workspace rules", SLOW, async () => {
  await using resources = new AsyncDisposableStack();
  const layout = await mkdtemp(join(tmpdir(), "buddy-showcase-upstream-"));
  resources.defer(() => rm(layout, { recursive: true, force: true }));
  const shipped = join(layout, "showcase-plugins");
  await mkdir(join(shipped, "src"), { recursive: true });
  await copyFile(join(SHOWCASE_PACKAGE, "package.json"), join(shipped, "package.json"));
  await copyFile(join(SHOWCASE_PACKAGE, "src", "index.ts"), join(shipped, "src", "index.ts"));
  await cp(join(SHOWCASE_PACKAGE, "bundles"), join(shipped, "bundles"), { recursive: true });
  await symlink(join(SHOWCASE_PACKAGE, "dist"), join(shipped, "dist"), "junction");
  await symlink(join(SHOWCASE_PACKAGE, "node_modules"), join(shipped, "node_modules"), "junction");
  const sourceDir = join(shipped, "bundles", SHOWCASE);
  const version = (await requireShowcaseManifest(SHOWCASE)).version;
  const newer = "99.0.0";

  const hooks = [
    'import { registerHooks } from "node:module";',
    `const copy = ${JSON.stringify(pathToFileURL(join(shipped, "src", "index.ts")).href)};`,
    'registerHooks({ resolve: (specifier, context, next) => (specifier === "@orb/showcase-plugins" ? { url: copy, shortCircuit: true } : next(specifier, context)) });',
  ].join("\n");
  const driver = join(layout, "driver.mjs");
  await writeFile(
    driver,
    [
      'import { readFile, writeFile } from "node:fs/promises";',
      'import { join } from "node:path";',
      `const { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createServerHarness } = await import(${JSON.stringify(COMPOSED_DOOR)});`,
      "const [sourceDir, slug, newer, oversize] = process.argv.slice(2);",
      "const codeOf = (call) => call.then(() => null, (error) => error.cause?.code ?? String(error));",
      "await using root = await createServerHarness();",
      "await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });",
      "const account = await root.actor();",
      "const caller = await root.internalCallerFor(account.id);",
      'const model = await caller.connection.create({ providerId: "custom-openai", credentialId: null, baseUrl: CORPUS_PROVIDER_ENDPOINT, model: CORPUS_TEXT_MODEL, allowBackground: true, declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } }, server: { detectServer: false } } });',
      `await caller.buddy.hatch({ grants: [${JSON.stringify(RUN_CHANGES.action)}], connectionId: model.id });`,
      "const principal = await root.principalFor(account.id);",
      'const session = await caller.buddy.forkPlugin({ name: "fork", source: { kind: "showcase", slug } });',
      "const shell = async (script) => (await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script })).stdout;",
      "const before = await caller.buddy.mergeUpstream({ sessionId: session.id });",
      "await shell(\"printf '// mine\\\\n' >> main.ts\");",
      'const manifestPath = join(sourceDir, "manifest.json");',
      'const shippedManifest = JSON.parse(await readFile(manifestPath, "utf8"));',
      "await writeFile(manifestPath, JSON.stringify({ ...shippedManifest, version: newer }));",
      'await writeFile(join(sourceDir, "notes.ts"), "// upstream\\n");',
      "const merged = await caller.buddy.mergeUpstream({ sessionId: session.id });",
      'const files = await shell("tail -n 1 main.ts && cat notes.ts && grep -c " + newer + " manifest.json");',
      'await writeFile(join(sourceDir, "big.bin"), new Uint8Array(Number(oversize)));',
      'const forkRefused = await codeOf(caller.buddy.forkPlugin({ name: "too-big", source: { kind: "showcase", slug } }));',
      "const mergeRefused = await codeOf(caller.buddy.mergeUpstream({ sessionId: session.id }));",
      "const sessions = (await caller.buddy.listSessions()).map((listed) => listed.name);",
      "process.stdout.write(JSON.stringify({ before, merged, files, forkRefused, mergeRefused, sessions }));",
    ].join("\n"),
  );
  const { stdout } = await execNode(
    process.execPath,
    [`--import=data:text/javascript,${encodeURIComponent(hooks)}`, driver, sourceDir, SHOWCASE, newer, String(WORK_BYTES_MAX + 1)],
    {
      cwd: layout,
      env: testProcessEnv(),
    },
  );

  expect(JSON.parse(stdout)).toMatchObject({
    before: { kind: "current", version },
    merged: { kind: "merged", fromVersion: version, toVersion: newer, handedToBuddy: [] },
    // The buddy's own edit and upstream's new file both survive the merge.
    files: "// mine\n// upstream\n1\n",
    forkRefused: BUDDY_OP_CODES.importRefused,
    mergeRefused: BUDDY_OP_CODES.importRefused,
    sessions: ["fork"],
  });
});

test("forking another user's install is NOT_FOUND for the owner, an admin, a room host and a co-member", async () => {
  await using root = await buddyRoot();
  const victim = await hatchedUser(root);
  const pluginId = await installed(root, victim, bundle(root, manifest("1.0.0"), "// v1\n"));
  const roomOf = async (opener: User, handle: string): Promise<Awaited<ReturnType<typeof root.services.chat.startChat>>["chat"]["id"]> => {
    const character = await root.services.character.create({
      principal: opener.principal,
      input: { handle: characterHandleSchema.parse(handle), name: handle, description: `${handle} description` },
    });
    return (await root.services.chat.startChat({ principal: opener.principal, characterIds: [character.id], opening: "none" })).chat.id;
  };
  const joinRoom = async (inviter: User, member: User, chatId: Awaited<ReturnType<typeof roomOf>>): Promise<void> => {
    const invite = await seedChatInvite(root, { principal: inviter.principal, chatId, input: { invitedHandle: member.principal.handle } });
    await seedInvitedChatParticipant(root, { principal: member.principal, inviteId: invite.inviteId });
  };
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  await ownerCaller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(ownerCaller) });
  const owner: User = { principal: await root.principalFor(root.ownerId), caller: ownerCaller };
  const admin = await hatchedUser(root, "admin");
  const host = await hatchedUser(root);
  const coMember = await hatchedUser(root);
  await joinRoom(host, victim, await roomOf(host, "host-room"));
  await joinRoom(victim, coMember, await roomOf(victim, "victim-room"));

  const refused = { owner, admin, host, coMember } satisfies Record<string, User>;
  for (const [label, user] of Object.entries(refused)) {
    await expect(user.caller.buddy.forkPlugin({ name: "stolen", source: { kind: "install", pluginId } }), label).toThrowTRPCError("NOT_FOUND");
    expect(await user.caller.buddy.listSessions(), label).toEqual([]);
  }
  // The same NOT_FOUND an id nobody holds gets, and the owner's own fork as the control.
  await expect(
    owner.caller.buddy.forkPlugin({ name: "missing", source: { kind: "install", pluginId: root.idSource.typeId(ID_PREFIX.plugin) } }),
  ).toThrowTRPCError("NOT_FOUND");
  expect(await victim.caller.buddy.forkPlugin({ name: "own", source: { kind: "install", pluginId } })).toMatchObject({ name: "own" });
  expect(nonEmpty(await victim.caller.buddy.listSessions()).map((listed) => listed.name)).toEqual(["own"]);
});

test("a session that did not start from a plugin has no upstream, and one with no bundle does not install", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const empty = await user.caller.buddy.startSession({ name: "empty" });
  await expect(user.caller.buddy.mergeUpstream({ sessionId: empty.id })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notFork } });
  await expect(user.caller.buddy.reviewSession({ sessionId: empty.id })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notBundle } });
  // A showcase fork holds source and no build yet, so it has nothing to install until the buddy builds it.
  const showcase = await user.caller.buddy.forkPlugin({ name: "showcase", source: { kind: "showcase", slug: SHOWCASE } });
  await expect(user.caller.buddy.reviewSession({ sessionId: showcase.id })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.notBundle, message: "this session holds no build of its current source; build it first" },
  });
});

test("a fork's image is a plugin file and no issue, while an image copied to a proposal path is named as not UTF-8 and reaches no card", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n", { [ICON]: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)) }));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({ proposals: [], issues: [] });

  const proposalPath = `${BUDDY_RULE_PROPOSALS_DIR}copied.json`;
  await run(root, user, session, `mkdir -p ${BUDDY_RULE_PROPOSALS_DIR} && cp ${ICON} ${proposalPath}`);
  expect(await user.caller.buddy.reviewSession({ sessionId: session.id })).toMatchObject({
    proposals: [],
    issues: [`${proposalPath}: not UTF-8 text`],
  });
});
