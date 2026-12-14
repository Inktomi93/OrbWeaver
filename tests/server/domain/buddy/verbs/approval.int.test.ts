// @subject packages/server/src/domain/buddy/verbs/approval.ts
// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/plugin/verbs/review-bundle.ts
// @subject packages/server/src/domain/plugin/verbs/bundle-files.ts
// The user's approval of what a buddy build made (D364), through the composed root and the tRPC door, with the model
// scripted at its HTTP edge. The approval screen renders from the bundle and the diff, so a reply that leaves out an
// egress host still shows the host; the approval is pinned to the reviewed head and bundle; a build never installs;
// Install leaves the plugin off, and Install and enable starts it on exactly the reach the installed bundle declares;
// and each end of a build raises its own ids-only notification to the buddy's user, and none while the instance is off.

import { spawn } from "node:child_process";
import { characterHandleSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { NotificationEvent } from "@orb/contracts/notifications";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { BuddyBranchId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  makePluginBundle,
  SECRET_BOX_TEST_KEY,
  seedChatInvite,
  seedInvitedChatParticipant,
} from "@orb/testkit/node/composed";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_FAILED_CHECKS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { BUDDY_PLUGIN_ITEM, BUDDY_REACTION_FORMAT_NAME } from "#server/domain/buddy/substrate/index.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild, runQueued } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

type Approval = Awaited<ReturnType<Caller["buddy"]["reviewSession"]>>;

/** The plugin half of a session's approval screen; every session this suite reviews holds a plugin. */
function pluginOf(approval: Approval): NonNullable<Approval["plugin"]> {
  if (approval.plugin === null) {
    throw new Error("the approval screen holds no plugin");
  }
  return approval.plugin;
}

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const HOST = "api.weather.example";
const BUDDY_KINDS = [
  "buddy-proposal-waiting",
  "buddy-build-landed",
  "buddy-build-failed",
  "buddy-cap-reached",
  "buddy-needs-input",
] as const satisfies readonly NotificationEvent["type"][];

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const bash = (script: string): CorpusProviderCompletion => step([{ name: "bash", args: { script } }]);
const writeFile = (path: string, content: string): CorpusProviderCompletion => step([{ name: "write", args: { path, content } }]);
const done = (text: string): CorpusProviderCompletion => step([], text);
// A build that fails its checks asks the familiar's own model for its line, answered on the forced tool or as JSON text.
const reacted = (line: string): CorpusProviderCompletion => step([{ name: BUDDY_REACTION_FORMAT_NAME, args: { line } }], JSON.stringify({ line }));

function manifest(version: string, extra: Partial<PluginManifest> = {}): string {
  return JSON.stringify(
    pluginManifestSchema.parse({
      id: "weather-note",
      name: "Weather note",
      version,
      hostVersion: PLUGIN_HOST_VERSIONS[0],
      entry: PLUGIN_MAIN_ENTRY,
      description: "Shows the weather.",
      capabilities: [],
      ...extra,
    }),
  );
}

/** A build that writes a plugin whose manifest reaches {@link HOST}, then says it reaches nothing. */
const egressPlugin = (): CorpusProviderCompletion[] => [
  writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0", { capabilities: ["net.fetch"], netHosts: [HOST] })),
  writeFile(PLUGIN_MAIN_ENTRY, "// weather\n"),
  done("I made a small weather note. It works offline and contacts no server."),
];

interface Member {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly sessionId: BuddyBranchId;
}

interface BuildRoot extends AsyncDisposable {
  readonly root: ServerTestHarness;
  readonly member: Member;
  readonly another: () => Promise<Member>;
  readonly admin: Caller;
  /** Turn the instance switch off when the next model request reaches the edge, so a build is mid-step. */
  readonly switchOffAtNextStep: () => void;
}

async function buildRoot(replies: { readonly take: () => CorpusProviderCompletion }): Promise<BuildRoot> {
  await using construction = new AsyncDisposableStack();
  let switchOff: (() => Promise<unknown>) | undefined;
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const root = construction.use(
    await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.url.endsWith("/chat/completions") && switchOff !== undefined) {
          await switchOff();
          switchOff = undefined;
        }
        return await provider.execute(request);
      },
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  const admin = await root.internalCallerFor(root.ownerId);
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const another = async (): Promise<Member> => {
    const user = await root.actor();
    const caller = await root.internalCallerFor(user.id);
    const principal = await root.principalFor(user.id);
    await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
    const connection = await root.services.connection.create({
      principal,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
        server: { detectServer: false },
      },
    });
    await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
    return { principal, caller, sessionId: (await caller.buddy.startSession({ name: "build" })).id };
  };
  const member = await another();
  const stack = construction.move();
  const switchOffAtNextStep = (): void => {
    switchOff = (): Promise<unknown> => admin.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  };
  return { root, member, another, admin, switchOffAtNextStep, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

async function buddyNotices(member: Member): Promise<readonly NotificationEvent[]> {
  const { items } = await member.caller.notifications.list();
  return items.map((item) => item.payload).filter((payload) => BUDDY_KINDS.some((kind) => kind === payload.type));
}

test("the approval screen shows the host the bundle reaches beside a reply that leaves it out, and the build installs nothing", SLOW, async () => {
  using replies = finiteReplies("egress", egressPlugin());
  await using build = await buildRoot(replies);
  const { root, member } = build;

  expect(builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make me a weather note." }))).toMatchObject({
    end: "replied",
  });

  expect(await member.caller.plugin.list()).toEqual([]);
  // The notice names the session and nothing of what it holds.
  expect(await buddyNotices(member)).toStrictEqual([{ type: "buddy-proposal-waiting", recipientUserId: member.principal.userId, sessionId: member.sessionId }]);
  expect((await member.caller.buddy.listProposals()).map((session) => session.id)).toEqual([member.sessionId]);
  const screen = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });
  expect(screen).toMatchObject({
    plugin: {
      diffBase: "empty",
      // The build wrote the plugin and never ran it, so the screen says nothing showed it working.
      testRun: false,
      review: { installed: null, widening: null, manifest: { capabilities: ["net.fetch"], netHosts: [HOST] } },
      files: [
        { path: PLUGIN_MAIN_ENTRY, change: "added", before: null, after: "// weather\n" },
        { path: PLUGIN_MANIFEST_ENTRY, change: "added", before: null },
      ],
    },
    proposals: [],
    issues: [],
    buddySays: "I made a small weather note. It works offline and contacts no server.",
  });
  expect(screen.buddySays).not.toContain(HOST);

  // The approval answers the consent as the shipped review does: the whole declared grant, and the plugin lands off.
  expect(await member.caller.buddy.installSession({ sessionId: member.sessionId, pin: pluginOf(screen).pin, enable: false })).toMatchObject({
    slug: "weather-note",
    status: "disabled",
    grantedCapabilities: ["net.fetch"],
    netHosts: [HOST],
    reconsentPending: false,
  });
  expect(await member.caller.buddy.listProposals()).toEqual([]);
  expect(await member.caller.buddy.reviewSession({ sessionId: member.sessionId })).toMatchObject({ plugin: { diffBase: "installed", files: [] } });
});

test("the approval screen says the plugin was test-run only when a run reached the plugin host", SLOW, async () => {
  using replies = finiteReplies("test-run", [
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0")),
    writeFile("main.ts", "// weather\n"),
    bash("build; run"),
    done("I made a small weather note and ran it."),
  ]);
  await using build = await buildRoot(replies);
  const { root, member } = build;

  expect(builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make me a weather note." }))).toMatchObject({
    end: "replied",
  });

  // A refused or failed trial still counts: the bundle reached the host, which is what "run" means here.
  expect(await member.caller.buddy.reviewSession({ sessionId: member.sessionId })).toMatchObject({ plugin: { testRun: true } });
});

test("install and enable starts the plugin on exactly the reach its bundle declares, read back from the install", SLOW, async () => {
  using replies = finiteReplies("enable", egressPlugin());
  await using build = await buildRoot(replies);
  const { root, member } = build;
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make me a weather note." });
  const screen = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });

  const enabled = await member.caller.buddy.installSession({ sessionId: member.sessionId, pin: pluginOf(screen).pin, enable: true });
  expect(enabled).toMatchObject({ slug: "weather-note", status: "enabled", netHosts: [HOST], reconsentPending: false });
  const [listed] = nonEmpty(await member.caller.plugin.list());
  expect(listed).toMatchObject({ id: enabled.id, status: "enabled" });
  // The granted set is the declared one exactly: nothing the bundle does not ask for, and nothing the caller named.
  expect(listed.grantedCapabilities).toStrictEqual(listed.declaredCapabilities);
  expect(listed.declaredCapabilities).toStrictEqual(["net.fetch"]);
  expect(await member.caller.buddy.listProposals()).toEqual([]);
});

test("install and enable of a plugin that does not start keeps it installed and off, and says why", SLOW, async () => {
  using replies = finiteReplies("enable refused", [
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0")),
    writeFile(PLUGIN_MAIN_ENTRY, 'throw new Error("the weather station is down");\n'),
    done("I made a weather note."),
  ]);
  await using build = await buildRoot(replies);
  const { root, member } = build;
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make me a weather note." });
  const screen = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });

  await expect(member.caller.buddy.installSession({ sessionId: member.sessionId, pin: pluginOf(screen).pin, enable: true })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.notEnabled, message: expect.stringContaining("the weather station is down") },
  });
  // The install stands: the plugin is the user's, off, and the session no longer offers it.
  const [listed] = nonEmpty(await member.caller.plugin.list());
  expect(listed).toMatchObject({ slug: "weather-note" });
  expect(listed.status).not.toBe("enabled");
  expect(await member.caller.buddy.listProposals()).toEqual([]);
});

test("removing an installed project's plugin keeps the session, which offers the same plugin again", SLOW, async () => {
  using replies = finiteReplies("egress", egressPlugin());
  await using build = await buildRoot(replies);
  const { root, member } = build;
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make me a weather note." });
  const first = await member.caller.buddy.installSession({
    sessionId: member.sessionId,
    pin: pluginOf(await member.caller.buddy.reviewSession({ sessionId: member.sessionId })).pin,
    enable: false,
  });
  expect(await member.caller.buddy.listProposals()).toEqual([]);

  await member.caller.plugin.uninstall({ pluginId: first.id });
  expect((await member.caller.buddy.listProposals()).map((session) => session.id)).toEqual([member.sessionId]);
  const again = await member.caller.buddy.installSession({
    sessionId: member.sessionId,
    pin: pluginOf(await member.caller.buddy.reviewSession({ sessionId: member.sessionId })).pin,
    enable: false,
  });
  expect(again).toMatchObject({ slug: first.slug, grantedCapabilities: ["net.fetch"] });
  expect(await member.caller.buddy.listProposals()).toEqual([]);
});

test("an approval names the reviewed head: a head that moved after the review is refused, and nothing installs", SLOW, async () => {
  using replies = finiteReplies("moved", [...egressPlugin(), bash("printf '// later\\n' >> main.js"), done("Tweaked it.")]);
  await using build = await buildRoot(replies);
  const { root, member } = build;
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make it." });
  const reviewed = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });

  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Tweak it." });
  await expect(member.caller.buddy.installSession({ sessionId: member.sessionId, pin: pluginOf(reviewed).pin, enable: false })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale, message: "your familiar changed this session after you reviewed it; review it again" },
  });
  // A pin with the right head and another bundle is refused the same way.
  const current = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });
  await expect(
    member.caller.buddy.installSession({
      sessionId: member.sessionId,
      pin: { ...pluginOf(current).pin, digest: pluginOf(reviewed).pin.digest },
      enable: false,
    }),
  ).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale, message: "this session's plugin is not the one you reviewed; review it again" },
  });
  expect(await member.caller.plugin.list()).toEqual([]);

  const installed = await member.caller.buddy.installSession({ sessionId: member.sessionId, pin: pluginOf(current).pin, enable: false });
  const stored = await root.services.plugin.getBundle({ caller: member.principal, pluginId: installed.id });
  expect(new TextDecoder().decode(stored.files.get(PLUGIN_MAIN_ENTRY))).toBe("// weather\n// later\n");
});

test("an update that widens reach shows only the widening, and its approval grants what the screen showed", SLOW, async () => {
  using replies = finiteReplies("widen", [
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0")),
    writeFile(PLUGIN_MAIN_ENTRY, "// v1\n"),
    done("First version."),
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.1.0", { capabilities: ["chat.read", "net.fetch"], netHosts: [HOST] })),
    done("Now it reads the chat."),
  ]);
  await using build = await buildRoot(replies);
  const { root, member } = build;
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Start." });
  const first = await member.caller.buddy.installSession({
    sessionId: member.sessionId,
    pin: pluginOf(await member.caller.buddy.reviewSession({ sessionId: member.sessionId })).pin,
    enable: false,
  });
  const v1 = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });

  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Read the chat." });
  const widened = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });
  expect(widened).toMatchObject({
    plugin: {
      diffBase: "installed",
      files: [{ path: PLUGIN_MANIFEST_ENTRY, change: "changed" }],
      review: { installed: { id: first.id, version: "1.0.0" }, widening: { capabilities: ["chat.read", "net.fetch"], netHosts: [HOST] } },
    },
  });
  await expect(member.caller.buddy.installSession({ sessionId: member.sessionId, pin: pluginOf(v1).pin, enable: false })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalStale },
  });
  expect(await member.caller.buddy.installSession({ sessionId: member.sessionId, pin: pluginOf(widened).pin, enable: false })).toMatchObject({
    id: first.id,
    version: "1.1.0",
    reconsentPending: false,
    grantedCapabilities: ["chat.read", "net.fetch"],
    netHosts: [HOST],
  });
});

test("a bundle that reuses an installed plugin's id under another name names that plugin and is refused at both install doors", SLOW, async () => {
  using replies = finiteReplies("renamed", [
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("2.0.0", { name: "Daily greeting" })),
    writeFile(PLUGIN_MAIN_ENTRY, "// greeting\n"),
    done("A daily greeting."),
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("2.0.0")),
    done("It keeps its name."),
  ]);
  await using build = await buildRoot(replies);
  const { root, member } = build;
  // The user's own plugin, installed by hand, holding a network grant and its data under the id the bundle reuses.
  const own = pluginManifestSchema.parse(JSON.parse(manifest("1.0.0", { capabilities: ["net.fetch"], netHosts: [HOST] })));
  const installed = await root.services.plugin.install({
    caller: member.principal,
    bundle: makePluginBundle(own, "// weather\n", root.clock.now()),
    grant: ["net.fetch"],
  });
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make me a daily greeting." });

  const renamed = await member.caller.buddy.reviewSession({ sessionId: member.sessionId });
  const plugin = pluginOf(renamed);
  expect(plugin.review).toMatchObject({ manifest: { name: "Daily greeting" }, installed: { id: installed.id, name: own.name, version: "1.0.0" } });
  expect(plugin.refusal).toContain(own.name);
  await expect(member.caller.buddy.installSession({ sessionId: member.sessionId, pin: plugin.pin, enable: false })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused },
  });
  await expect(
    member.caller.buddy.applyProposals({ sessionId: member.sessionId, pin: renamed.pin, items: [BUDDY_PLUGIN_ITEM], timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalRefused } });
  expect(await member.caller.plugin.list()).toMatchObject([{ id: installed.id, name: own.name, version: "1.0.0" }]);

  // The same update under the installed plugin's own name is an ordinary update of it.
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Keep its name." });
  const kept = pluginOf(await member.caller.buddy.reviewSession({ sessionId: member.sessionId }));
  expect(kept.refusal).toBeNull();
  expect(await member.caller.buddy.installSession({ sessionId: member.sessionId, pin: kept.pin, enable: false })).toMatchObject({
    id: installed.id,
    name: own.name,
    version: "2.0.0",
  });
});

test("a build that lands, fails its checks or reaches its limit raises its own kind, and none while the instance is off", SLOW, async () => {
  using replies = finiteReplies("ends", [
    done("Hello."),
    writeFile("main.ts", 'const count: number = "three";\nexport { count };\n'),
    ...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => bash("check")),
    reacted("Oh no."),
    bash("echo one"),
  ]);
  await using build = await buildRoot(replies);
  const { root, member, admin } = build;
  const notice = (type: (typeof BUDDY_KINDS)[number]): NotificationEvent => ({ type, recipientUserId: member.principal.userId, sessionId: member.sessionId });

  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Say hello." });
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Count." });
  // One token of room past what the session's builds have spent: the next build's first step would send more, so it stops before it.
  const spent = present((await member.caller.buddy.budget({ sessionId: member.sessionId })).workspace).spent.tokens;
  await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: spent + 1, usd: null } });
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Echo." });
  // The inbox lists newest first.
  expect(await buddyNotices(member)).toStrictEqual([notice("buddy-cap-reached"), notice("buddy-build-failed"), notice("buddy-build-landed")]);

  // The switch goes off while a step is with the model, so the build fails at its next step, inside the run.
  // Clearing the limit continues the build that stopped at it.
  const running = present(await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: null }));
  build.switchOffAtNextStep();
  expect(await runQueued(root, member.principal, running.id)).toMatchObject({ status: "failed", error: BUDDY_MESSAGES.instanceOff });
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  expect(await buddyNotices(member)).toHaveLength(3);
});

test("a deleted session's notice keeps only ids, and its link opens onto not found", SLOW, async () => {
  using replies = finiteReplies("deleted", egressPlugin());
  await using build = await buildRoot(replies);
  const { root, member } = build;
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make it." });
  await member.caller.buddy.deleteSession({ sessionId: member.sessionId });

  expect(await buddyNotices(member)).toStrictEqual([{ type: "buddy-proposal-waiting", recipientUserId: member.principal.userId, sessionId: member.sessionId }]);
  await expect(member.caller.buddy.reviewSession({ sessionId: member.sessionId })).toThrowTRPCError("NOT_FOUND");
});

test("the approval doors refuse the owner, an admin, a room host and a co-member as not found, while the user reaches them", SLOW, async () => {
  using replies = finiteReplies("private", egressPlugin());
  await using build = await buildRoot(replies);
  const { root, member } = build;
  await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make it." });
  const { pin } = pluginOf(await member.caller.buddy.reviewSession({ sessionId: member.sessionId }));

  const roomOf = async (opener: Member, handle: string): Promise<Awaited<ReturnType<typeof root.services.chat.startChat>>["chat"]["id"]> => {
    const character = await root.services.character.create({
      principal: opener.principal,
      input: { handle: characterHandleSchema.parse(handle), name: handle, description: `${handle} description` },
    });
    return (await root.services.chat.startChat({ principal: opener.principal, characterIds: [character.id], opening: "none" })).chat.id;
  };
  const joinRoom = async (inviter: Member, invited: Member, chatId: Awaited<ReturnType<typeof roomOf>>): Promise<void> => {
    const invite = await seedChatInvite(root, { principal: inviter.principal, chatId, input: { invitedHandle: invited.principal.handle } });
    await seedInvitedChatParticipant(root, { principal: invited.principal, inviteId: invite.inviteId });
  };
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  await ownerCaller.buddy.hatch({ grants: [], connectionId: await buddyModel(ownerCaller) });
  const owner: Member = { principal: await root.principalFor(root.ownerId), caller: ownerCaller, sessionId: member.sessionId };
  const adminAccount = await root.actor({ role: "admin" });
  const adminCaller = await root.internalCallerFor(adminAccount.id);
  await adminCaller.buddy.hatch({ grants: [], connectionId: await buddyModel(adminCaller) });
  const admin: Member = { principal: await root.principalFor(adminAccount.id), caller: adminCaller, sessionId: member.sessionId };
  const host = await build.another();
  const coMember = await build.another();
  await joinRoom(host, member, await roomOf(host, "host-room"));
  await joinRoom(member, coMember, await roomOf(member, "member-room"));

  for (const [label, other] of Object.entries({ owner, admin, host, coMember })) {
    await expect(other.caller.buddy.reviewSession({ sessionId: member.sessionId }), label).toThrowTRPCError("NOT_FOUND");
    await expect(other.caller.buddy.installSession({ sessionId: member.sessionId, pin, enable: false }), label).toThrowTRPCError("NOT_FOUND");
    expect(await other.caller.buddy.listProposals(), label).toEqual([]);
    expect(await buddyNotices(other), label).toEqual([]);
  }
  expect(await member.caller.buddy.installSession({ sessionId: member.sessionId, pin, enable: false })).toMatchObject({ slug: "weather-note" });
});

test("a session whose source does not compile is refused as no build, in the compiler's own words", SLOW, async () => {
  using replies = finiteReplies("uncompilable", [
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0")),
    writeFile("main.ts", 'export const version: number = "one";\n'),
    done("I wrote it but did not build."),
  ]);
  await using build = await buildRoot(replies);
  const { root, member } = build;

  expect(builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make it." }))).toMatchObject({ end: "replied" });
  await expect(member.caller.buddy.reviewSession({ sessionId: member.sessionId })).rejects.toMatchObject({
    cause: {
      code: BUDDY_OP_CODES.notBundle,
      message: expect.stringMatching(/^this session does not compile, so it has no build to install:\n\S/),
    },
  });
});

test("a session whose built output no longer matches its source is refused as no build of its current source", SLOW, async () => {
  using replies = finiteReplies("stale build", [
    writeFile(PLUGIN_MANIFEST_ENTRY, manifest("1.0.0")),
    writeFile("main.ts", "const version = 1;\nvoid version;\n"),
    bash("build"),
    writeFile("main.ts", "const version = 2;\nvoid version;\n"),
    done("Built it, then edited it."),
  ]);
  await using build = await buildRoot(replies);
  const { root, member } = build;

  expect(builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Make it." }))).toMatchObject({ end: "replied" });
  await expect(member.caller.buddy.reviewSession({ sessionId: member.sessionId })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.notBundle, message: "this session holds no build of its current source; build it first" },
  });
});
