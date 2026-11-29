// @subject packages/server/src/domain/buddy/verbs/fork.ts
// @subject packages/server/src/domain/buddy/substrate/fork.ts
// @subject packages/server/src/domain/plugin/verbs/bundle-files.ts
// A buddy fork through the composed root and the tRPC door (D365). A fork starts a session from one of the caller's
// installs or a shipped showcase plugin and records its source and version. The upstream merge is file-level and
// three-way: one-side changes merge by themselves, both-side changes wait for the caller's choice pinned to that
// upstream, and the result installs through the plugin domain's own consent path.
import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import type { PluginCapability, PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, PLUGIN_UI_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { CharacterHandle, PluginId } from "@orb/kit/ids";
import { castId, ID_PREFIX } from "@orb/kit/ids";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import {
  createServerHarness,
  makeAssetBytes,
  makePluginBundle,
  requireShowcaseBundle,
  requireShowcaseManifest,
  seedChatInvite,
  seedInvitedChatParticipant,
} from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { strToU8, unzipSync, zipSync } from "fflate";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { WORK_BYTES_MAX } from "#workbench/limits.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Session = Awaited<ReturnType<Caller["buddy"]["forkPlugin"]>>;

const SLOW = { tags: ["slow" as const], timeout: 120_000 };
const SLUG = "forked";
const SHOWCASE = "scene-chips";
const ICON = "ui/assets/icon.png";

interface User {
  readonly principal: Principal;
  readonly caller: Caller;
}

async function hatchedUser(root: ServerTestHarness, role?: "admin"): Promise<User> {
  const account = await root.actor(role === undefined ? {} : { role });
  const caller = await root.internalCallerFor(account.id);
  await caller.buddy.hatch();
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

async function head(user: User, session: Session): Promise<string | undefined> {
  return (await user.caller.buddy.listSessions()).find((listed) => listed.id === session.id)?.headSnapshotId;
}

test("a fork installed over its source row, then a newer upstream over that row, merges and reinstalls through consent", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });

  await run(root, user, session, "printf '// mine\\n' >> main.js");
  const first = await user.caller.buddy.installSession({ sessionId: session.id });
  expect(first).toMatchObject({ id: pluginId, version: "1.0.0" });
  // The row now holds the fork's own output, so it is no upstream change.
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toEqual({ kind: "current", version: "1.0.0" });

  // The newer upstream widens reach and leaves main.js as the fork's base had it.
  await upgraded(root, user, pluginId, bundle(root, manifest("1.1.0", { capabilities: ["chat.read"] }), "// v1\n"));
  const merged = await user.caller.buddy.mergeUpstream({ sessionId: session.id });
  expect(merged).toMatchObject({ kind: "merged", fromVersion: "1.0.0", toVersion: "1.1.0", handedToBuddy: [] });
  expect(await head(user, session)).toBe(merged.kind === "merged" ? merged.snapshotId : "not merged");

  expect((await run(root, user, session, "cat main.js")).stdout).toBe("// v1\n// mine\n");
  expect(await user.caller.buddy.installSession({ sessionId: session.id })).toMatchObject({
    id: pluginId,
    version: "1.1.0",
    status: "disabled",
    reconsentPending: true,
    grantedCapabilities: [],
    declaredCapabilities: ["chat.read"],
  });
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toEqual({ kind: "current", version: "1.1.0" });

  // The next merge's base is the 1.1.0 import, so only upstream changed the manifest since.
  await upgraded(root, user, pluginId, bundle(root, manifest("1.2.0", { capabilities: ["chat.read"] }), "// v1\n"));
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toMatchObject({ kind: "merged", fromVersion: "1.1.0", toVersion: "1.2.0" });
});

test("a fork whose own manifest widens reach stops for approval when the user installs it", SLOW, async () => {
  // The source plugin runs before the fork lands, so the root spawns the real plugin broker.
  await using root = await buddyRoot({ pluginSpawn: spawn });
  const user = await hatchedUser(root);
  const pluginId = await installed(root, user, bundle(root, manifest("1.0.0"), "// v1\n"));
  await root.services.plugin.setGrant({ caller: user.principal, pluginId, grant: [], acknowledgedNetHosts: [], enable: true });
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId } });

  await run(root, user, session, write(PLUGIN_MANIFEST_ENTRY, JSON.stringify(manifest("1.0.1", { capabilities: ["chat.read"] }))));
  const before = (await user.caller.plugin.list()).find((plugin) => plugin.id === pluginId);
  expect(before).toMatchObject({ status: "enabled", reconsentPending: false });
  expect(await user.caller.buddy.installSession({ sessionId: session.id })).toMatchObject({
    id: pluginId,
    version: "1.0.1",
    status: "disabled",
    reconsentPending: true,
    grantedCapabilities: [],
  });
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
  const edits = [
    write(PLUGIN_MANIFEST_ENTRY, JSON.stringify(withUi("1.0.0", "mine"))),
    "printf '// mine\\n' > main.js",
    "printf '// ui mine\\n' > ui.js",
    `rm ${ICON}`,
  ];
  await run(root, user, session, edits.join(" && "));
  await upgraded(root, user, pluginId, upstream("2.0.0", "v2"));
  const before = await head(user, session);
  const conflicted = [PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, PLUGIN_UI_ENTRY, ICON];

  const atV2 = await user.caller.buddy.mergeUpstream({ sessionId: session.id });
  expect(atV2).toMatchObject({ kind: "conflicts", fromVersion: "1.0.0", toVersion: "2.0.0", conflicts: conflicted });
  const pinV2 = atV2.kind === "conflicts" ? { version: atV2.toVersion, digest: atV2.digest } : { version: "", digest: "" };

  // A choice left out keeps the merge waiting, and nothing is written.
  const partial = [{ path: PLUGIN_MAIN_ENTRY, choice: "hand-to-buddy" }] as const;
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: pinV2, choices: partial } })).toMatchObject({
    kind: "conflicts",
    conflicts: conflicted,
  });
  expect(await head(user, session)).toBe(before);

  // Upstream moves on: choices made against 2.0.0 are refused by name.
  await upgraded(root, user, pluginId, upstream("3.0.0", "v3"));
  const choices = [
    { path: PLUGIN_MANIFEST_ENTRY, choice: "keep-theirs" },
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
  // An image cannot carry conflict markers.
  const imageHandOff = choices.map((entry) => (entry.path === ICON ? { path: ICON, choice: "hand-to-buddy" as const } : entry));
  await expect(user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: pinV3, choices: imageHandOff } })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.handOffBinary },
  });
  expect(await head(user, session)).toBe(before);

  const merged = await user.caller.buddy.mergeUpstream({ sessionId: session.id, resolutions: { upstream: pinV3, choices } });
  expect(merged).toMatchObject({ kind: "merged", fromVersion: "1.0.0", toVersion: "3.0.0", handedToBuddy: [PLUGIN_MAIN_ENTRY] });

  const shown = await run(root, user, session, `cat main.js ui.js && grep -c '"description":"mine"' ${PLUGIN_MANIFEST_ENTRY} && ls ${ICON}`);
  const markers = ["<<<<<<< yours", "// mine", `||||||| ${SLUG} 1.0.0`, "// v1", "=======", "// v3", `>>>>>>> ${SLUG} 3.0.0`];
  expect(shown.stdout).toBe([...markers, "// ui v3", "1", ICON, ""].join("\n"));
});

test("a showcase fork carries its authored source and follows a newer shipped bundle", async () => {
  const shipped = { newer: false };
  const newer = async (slug: string): Promise<Uint8Array> => {
    const current = await requireShowcaseManifest(slug);
    return makePluginBundle({ ...current, version: "99.0.0" }, "// newer\n", 0);
  };
  await using root = await buddyRoot({ showcaseBundles: (slug) => (shipped.newer ? newer(slug) : requireShowcaseBundle(slug)) });
  const user = await hatchedUser(root);
  const version = (await requireShowcaseManifest(SHOWCASE)).version;
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "showcase", slug: SHOWCASE } });

  const listing = await run(root, user, session, "ls");
  expect(listing.stdout.split("\n")).toEqual(expect.arrayContaining(["main.ts", PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY]));
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toEqual({ kind: "current", version });

  shipped.newer = true;
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toMatchObject({ kind: "merged", fromVersion: version, toVersion: "99.0.0" });
  expect((await run(root, user, session, "cat main.js && ls main.ts")).stdout).toBe("// newer\nmain.ts\n");
});

test("an upstream whose files break the workspace rules is refused at the fork and at the merge", async () => {
  const shipped: { bytes: Uint8Array | null } = { bytes: null };
  await using root = await buddyRoot({ showcaseBundles: (slug) => (shipped.bytes === null ? requireShowcaseBundle(slug) : Promise.resolve(shipped.bytes)) });
  const user = await hatchedUser(root);
  const valid = unzipSync(await requireShowcaseBundle(SHOWCASE));
  const breaking = {
    traversal: { "../outside.js": strToU8("x") },
    absolute: { "/etc/outside.js": strToU8("x") },
    backslash: { "dir\\outside.js": strToU8("x") },
    oversize: { "big.bin": new Uint8Array(WORK_BYTES_MAX + 1) },
  } as const satisfies Record<string, Record<string, Uint8Array>>;

  const session = await user.caller.buddy.forkPlugin({ name: "kept", source: { kind: "showcase", slug: SHOWCASE } });
  for (const [label, extra] of Object.entries(breaking)) {
    shipped.bytes = zipSync({ ...valid, ...extra });
    await expect(user.caller.buddy.forkPlugin({ name: label, source: { kind: "showcase", slug: SHOWCASE } }), label).rejects.toMatchObject({
      cause: { code: BUDDY_OP_CODES.importRefused },
    });
    await expect(user.caller.buddy.mergeUpstream({ sessionId: session.id }), label).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.importRefused } });
  }
  expect((await user.caller.buddy.listSessions()).map((listed) => listed.name)).toEqual(["kept"]);
});

test("forking another user's install is NOT_FOUND for the owner, an admin, a room host and a co-member", async () => {
  await using root = await buddyRoot();
  const victim = await hatchedUser(root);
  const pluginId = await installed(root, victim, bundle(root, manifest("1.0.0"), "// v1\n"));
  const roomOf = async (opener: User, handle: string): Promise<Awaited<ReturnType<typeof root.services.chat.startChat>>["chat"]["id"]> => {
    const character = await root.services.character.create({
      principal: opener.principal,
      input: { handle: castId<CharacterHandle>(handle), name: handle, description: `${handle} description` },
    });
    return (await root.services.chat.startChat({ principal: opener.principal, characterIds: [character.id], opening: "none" })).chat.id;
  };
  const join = async (inviter: User, member: User, chatId: Awaited<ReturnType<typeof roomOf>>): Promise<void> => {
    const invite = await seedChatInvite(root, { principal: inviter.principal, chatId, input: { invitedHandle: member.principal.handle } });
    await seedInvitedChatParticipant(root, { principal: member.principal, inviteId: invite.inviteId });
  };
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  await ownerCaller.buddy.hatch();
  const owner: User = { principal: await root.principalFor(root.ownerId), caller: ownerCaller };
  const admin = await hatchedUser(root, "admin");
  const host = await hatchedUser(root);
  const coMember = await hatchedUser(root);
  await join(host, victim, await roomOf(host, "host-room"));
  await join(victim, coMember, await roomOf(victim, "victim-room"));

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
  await expect(user.caller.buddy.installSession({ sessionId: empty.id })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notBundle } });
  const showcase = await user.caller.buddy.forkPlugin({ name: "showcase", source: { kind: "showcase", slug: SHOWCASE } });
  expect(await user.caller.buddy.installSession({ sessionId: showcase.id })).toMatchObject({ slug: SHOWCASE });
});
