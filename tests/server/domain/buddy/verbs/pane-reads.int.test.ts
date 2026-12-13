// @subject packages/server/src/domain/buddy/verbs/pane-reads.ts
// @subject packages/server/src/domain/buddy/verbs/sessions.ts
// @subject packages/server/src/infra/plugin-host/warm-runtime-pool.ts
// The buddy pane's three reads through the composed root and the tRPC door (D349, D364): a session's file list, the
// buddy principal's broker test-run budgets, and the cap defaults, the bound connection's own pricing and a session's
// latest build against its caps. Each is the buddy's user's alone: the owner role, an admin, a room host and a room
// co-member meet the same not found an unknown id gets, and each is refused before hatch and while the switch is off.

import { spawn } from "node:child_process";
import { characterHandleSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { BuddyDb } from "@orb/db";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { finiteReplies, present } from "@orb/testkit/iso";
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
  freshBuddyDb,
  SECRET_BOX_TEST_KEY,
  seedBuddyLoopEntry,
  seedChatInvite,
  seedInvitedChatParticipant,
} from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Declared = NonNullable<Parameters<ServerTestHarness["services"]["connection"]["create"]>[0]["declared"]>;
type Completion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const USAGE_TOKENS = USAGE.promptTokens + USAGE.completionTokens;
const REPLY: Completion = { text: "Done.", toolCalls: [], usage: USAGE };
const PRICING = { inputPerMTok: 3, outputPerMTok: 15 };
const UNPRICED: Declared = {
  kind: "generation",
  generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
  server: { detectServer: false },
};
const PRICED: Declared = {
  kind: "generation",
  generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
  server: { detectServer: false },
  routes: [
    { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { pricing: PRICING } },
    { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { pricing: PRICING } },
  ],
};
/** A row of the wrong kind for the buddy's chat task: binding it is a real resolve failure, never "no model". */
const EMBEDDING: Declared = { kind: "embedding", embedding: { dims: 3 }, server: { detectServer: false } };
/** A compaction entry's body, as the build path writes one: spend the pane counts among a build's turns. */
const COMPACTION = {
  kind: "compaction",
  summary: "so far",
  openState: "here",
  throughSeq: 0,
  manual: false,
  usage: { tokensIn: 7, tokensOut: 2, costUsd: null },
} as const;

interface Member {
  readonly principal: Principal;
  readonly caller: Caller;
}

interface PaneRoot extends AsyncDisposable {
  readonly root: ServerTestHarness;
  /** A new account with a hatched buddy. */
  readonly member: () => Promise<Member>;
  /** The buddy's model role bound to a new connection that declares `declared`: a no-cost endpoint the corpus
   *  answers, or with `hosted` a connection that has a cost, which no build here runs on. */
  readonly bindModel: (member: Member, declared: Declared, hosted?: "hosted") => Promise<void>;
}

async function paneRoot(replies: { readonly take: () => Completion }, buddyDb?: BuddyDb): Promise<PaneRoot> {
  await using construction = new AsyncDisposableStack();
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
      providerFetch: (input, init) => provider.execute(new Request(input, init)),
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      ...(buddyDb === undefined ? {} : { buddyDb }),
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const stack = construction.move();
  return {
    root,
    member: async (): Promise<Member> => {
      const user = await root.actor();
      const caller = await root.internalCallerFor(user.id);
      await caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(caller) });
      return { principal: await root.principalFor(user.id), caller };
    },
    bindModel: async ({ principal, caller }, declared, hosted): Promise<void> => {
      const credential =
        hosted === undefined ? null : await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "pane-reads-key" });
      const connection = await root.services.connection.create({
        principal,
        providerId: hosted === undefined ? CUSTOM_OPENAI_PROVIDER_ID : OPENROUTER_PROVIDER_ID,
        credentialId: credential?.id ?? null,
        baseUrl: hosted === undefined ? CORPUS_PROVIDER_ENDPOINT : null,
        model: CORPUS_TEXT_MODEL,
        allowBackground: true,
        declared,
      });
      await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
    },
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

/** The roles D362 refuses beside the buddy's user, each with a hatched buddy of its own: the owner role, an admin, a
 *  room host the user sits in the room of, and a co-member the user invited. */
async function strangersOf(pane: PaneRoot, user: Member): Promise<Record<"owner" | "admin" | "host" | "coMember", Member>> {
  const { root } = pane;
  const hatched = async (id: UserId): Promise<Member> => {
    const caller = await root.internalCallerFor(id);
    await caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(caller) });
    return { principal: await root.principalFor(id), caller };
  };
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
  const host = await pane.member();
  const coMember = await pane.member();
  await joinRoom(host, user, await roomOf(host, "host-room"));
  await joinRoom(user, coMember, await roomOf(user, "user-room"));
  return { owner: await hatched(root.ownerId), admin: await hatched((await root.actor({ role: "admin" })).id), host, coMember };
}

const switchBuddy = async (root: ServerTestHarness, on: boolean): Promise<void> => {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: on } });
};

const runIn = (
  root: ServerTestHarness,
  { principal }: Member,
  sessionId: BuddyBranchId,
  script: string,
): ReturnType<ServerTestHarness["services"]["buddy"]["runWorkbench"]> => root.services.buddy.runWorkbench({ principal, sessionId, script });

test("sessionFiles lists the head snapshot's paths and byte sizes with no contents, and follows the head", SLOW, async () => {
  using replies = finiteReplies("files", []);
  await using pane = await paneRoot(replies);
  const user = await pane.member();
  const session = await user.caller.buddy.startSession({ name: "files" });
  expect(await user.caller.buddy.sessionFiles({ sessionId: session.id })).toEqual([]);

  // `é` is two bytes in UTF-8, so a size read as characters would be wrong.
  await runIn(pane.root, user, session.id, "mkdir -p src && printf 'abc' > src/a.ts && printf 'é' > notes.txt");
  const listed = await user.caller.buddy.sessionFiles({ sessionId: session.id });
  expect(listed).toStrictEqual([
    { path: "notes.txt", size: 2 },
    { path: "src/a.ts", size: 3 },
  ]);

  await runIn(pane.root, user, session.id, "printf 'longer text' > src/a.ts && rm notes.txt");
  expect(await user.caller.buddy.sessionFiles({ sessionId: session.id })).toStrictEqual([{ path: "src/a.ts", size: 11 }]);
});

test("every pane read is refused before hatch and while the switch is off, and each answers the user once hatched", SLOW, async () => {
  using replies = finiteReplies("refusals", []);
  await using pane = await paneRoot(replies);
  const { root } = pane;
  const stranger = await root.actor();
  const early = await root.internalCallerFor(stranger.id);
  const sessionId = root.idSource.typeId(ID_PREFIX.buddyBranch);
  const notHatched = { cause: { code: BUDDY_OP_CODES.notHatched } };
  await expect(early.buddy.sessionFiles({ sessionId })).rejects.toMatchObject(notHatched);
  await expect(early.buddy.testRunBudgets()).rejects.toMatchObject(notHatched);
  await expect(early.buddy.budget({})).rejects.toMatchObject(notHatched);

  // The control: once hatched the same caller reaches all three, and the switch turns each one off again.
  const model = await buddyModel(early);
  await early.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: model });
  const session = await early.buddy.startSession({ name: "mine" });
  expect(await early.buddy.sessionFiles({ sessionId: session.id })).toEqual([]);
  expect((await early.buddy.testRunBudgets()).workers.used).toBe(0);
  expect(await early.buddy.budget({})).toMatchObject({ connection: { connectionId: model }, workspace: null, build: null });
  await switchBuddy(root, false);
  const disabled = { cause: { code: BUDDY_OP_CODES.disabled } };
  await expect(early.buddy.sessionFiles({ sessionId: session.id })).rejects.toMatchObject(disabled);
  await expect(early.buddy.testRunBudgets()).rejects.toMatchObject(disabled);
  await expect(early.buddy.budget({})).rejects.toMatchObject(disabled);
});

test("the owner role, an admin, a room host and a co-member meet an unknown id's not found at the two session doors", SLOW, async () => {
  using replies = finiteReplies("roles", [REPLY]);
  await using pane = await paneRoot(replies);
  const { root } = pane;
  const user = await pane.member();
  await pane.bindModel(user, UNPRICED);
  const session = await user.caller.buddy.startSession({ name: "private" });
  await runIn(root, user, session.id, "printf 'secret' > plan.txt");
  builtResult(await runBuild(root, user.principal, { sessionId: session.id, text: "Hello." }));
  const strangers = await strangersOf(pane, user);
  const unknownId = root.idSource.typeId(ID_PREFIX.buddyBranch);

  for (const [role, stranger] of Object.entries(strangers)) {
    await expect(stranger.caller.buddy.sessionFiles({ sessionId: session.id }), role).toThrowTRPCError("NOT_FOUND");
    await expect(stranger.caller.buddy.budget({ sessionId: session.id }), role).toThrowTRPCError("NOT_FOUND");
    // The same answer an id nobody holds gets, so the refusal names nothing of the user's sessions.
    await expect(stranger.caller.buddy.sessionFiles({ sessionId: unknownId }), role).toThrowTRPCError("NOT_FOUND");
    await expect(stranger.caller.buddy.budget({ sessionId: unknownId }), role).toThrowTRPCError("NOT_FOUND");
  }
  // The controls: the user reads both, and the strangers' own reads of nothing still answer.
  expect(await user.caller.buddy.sessionFiles({ sessionId: session.id })).toStrictEqual([{ path: "plan.txt", size: 6 }]);
  expect((await user.caller.buddy.budget({ sessionId: session.id })).build).not.toBeNull();
  expect((await strangers.admin.caller.buddy.budget({})).build).toBeNull();
});

test("budget carries the bound connection's own pricing, the session's workspace limit against its spend, and its latest build's steps", SLOW, async () => {
  using replies = finiteReplies("budget", [REPLY, REPLY]);
  const held = await freshBuddyDb();
  await using pane = await paneRoot(replies, held.db);
  const { root } = pane;
  const user = await pane.member();
  const session = await user.caller.buddy.startSession({ name: "limits" });
  const { caller, principal } = user;
  const sessionId = session.id;
  const zero = { tokens: 0, usd: 0 };

  // The user clears the model the hatch bound: the connection reads null, the workspace shows no limit, and nothing refuses.
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: null });
  expect(await caller.buddy.budget({ sessionId: session.id })).toStrictEqual({
    connection: null,
    workspace: { sessionId, limit: null, spent: zero },
    build: null,
  });

  // A connection with a cost shows the rates it states, as stated, and the money limit; one that states none shows null.
  await caller.buddy.setLimit({ sessionId: session.id, limit: { tokens: 5000, usd: 1.5 } });
  await pane.bindModel(user, PRICED, "hosted");
  const priced = await caller.buddy.budget({ sessionId: session.id });
  expect(priced.connection).toMatchObject({ model: CORPUS_TEXT_MODEL, metered: true, pricing: PRICING });
  expect(priced.workspace).toStrictEqual({ sessionId, limit: { tokens: 5000, usd: 1.5 }, spent: zero });
  await pane.bindModel(user, UNPRICED, "hosted");
  const unpriced = await caller.buddy.budget({});
  expect(unpriced.connection).toMatchObject({ metered: true, pricing: null });
  expect(present(unpriced.connection).connectionId).not.toBe(present(priced.connection).connectionId);

  // A connection with no cost shows tokens and no money: no rates, even declared ones, no money limit, no money spent.
  await pane.bindModel(user, PRICED);
  const noCost = await caller.buddy.budget({ sessionId: session.id });
  expect(noCost.connection).toMatchObject({ metered: false, pricing: null });
  expect(noCost.workspace).toStrictEqual({ sessionId, limit: { tokens: 5000, usd: null }, spent: { tokens: 0, usd: null } });

  const first = await runBuild(root, principal, { sessionId: session.id, text: "One." });
  const firstBuild = present((await caller.buddy.budget({ sessionId: session.id })).build);
  expect(firstBuild).toStrictEqual({
    workloadId: first.id,
    sessionId: session.id,
    spend: { tokens: USAGE_TOKENS, costUsd: null },
    turns: [{ seq: expect.any(Number), spend: { tokens: USAGE_TOKENS, costUsd: null } }],
  });

  // The latest build wins and its spend counts its own steps only; the workspace's spend counts both.
  const second = await runBuild(root, principal, { sessionId: session.id, text: "Two." });
  const after = await caller.buddy.budget({ sessionId });
  expect(after.build).toMatchObject({ workloadId: second.id, spend: { tokens: USAGE_TOKENS, costUsd: null } });
  expect(after.workspace?.spent).toStrictEqual({ tokens: 2 * USAGE_TOKENS, usd: null });
  expect((await caller.buddy.budget({})).build).toBeNull();

  // A compaction after the build's start is one of its turns, not only its spend: the read counts both kinds.
  await seedBuddyLoopEntry(held.db, { branchId: sessionId, seq: 50, body: COMPACTION, at: root.clock.now() });
  expect((await caller.buddy.budget({ sessionId })).build?.turns).toContainEqual({ seq: 50, spend: { tokens: 9, costUsd: null } });

  // A money-only limit on a connection with no cost shows no limit and stops nothing.
  await caller.buddy.setLimit({ sessionId: session.id, limit: { tokens: null, usd: 0.01 } });
  expect((await caller.buddy.budget({ sessionId: session.id })).workspace?.limit).toBeNull();
  // The control: on a connection with a cost the same limit shows.
  await pane.bindModel(user, UNPRICED, "hosted");
  expect((await caller.buddy.budget({ sessionId })).workspace?.limit).toStrictEqual({ tokens: null, usd: 0.01 });

  // A row edited to a kind that cannot serve the chat task after it was bound is a real failure, not "no model".
  const bound = present((await caller.buddy.budget({ sessionId })).connection);
  await caller.connection.update({ connectionId: bound.connectionId, patch: { declared: EMBEDDING } });
  const live = new AbortController();
  await expect(root.services.buddy.budget({ principal, sessionId, signal: live.signal })).rejects.toMatchObject({ kind: "forbidden" });

  // The caller's cancel ends the read as a cancel, never as "no model".
  const stopped = new AbortController();
  stopped.abort();
  await expect(root.services.buddy.budget({ principal, sessionId, signal: stopped.signal })).rejects.toMatchObject({ code: BUDDY_OP_CODES.cancelled });
});

test("testRunBudgets reads the buddy principal's Worker share while its run holds one, and no other user's", SLOW, async () => {
  using replies = finiteReplies("budgets", []);
  await using pane = await paneRoot(replies);
  const { root } = pane;
  const user = await pane.member();
  await user.caller.buddy.setGrants({ actions: [HOST_COMMAND_ACTION.js] });
  const session = await user.caller.buddy.startSession({ name: "runs" });
  const strangers = await strangersOf(pane, user);

  const idle = await user.caller.buddy.testRunBudgets();
  expect(idle.workers.used).toBe(0);
  expect(idle.queue.used).toBe(0);
  expect(idle.workers.limit).toBeGreaterThanOrEqual(1);
  expect(idle.queue.limit).toBeGreaterThanOrEqual(1);

  // A script that spins holds its Worker until the CPU window ends it, so the buddy's share reads one in use meanwhile.
  const held = runIn(root, user, session.id, `printf '%s' 'for (;;) {}' | js`);
  await expect.poll(async () => (await user.caller.buddy.testRunBudgets()).workers.used, { timeout: 30_000 }).toBe(1);
  for (const [role, stranger] of Object.entries(strangers)) {
    expect((await stranger.caller.buddy.testRunBudgets()).workers.used, role).toBe(0);
  }
  const ended = await held;
  if (ended.kind !== "finished") {
    throw new Error(`the run stopped: ${ended.limit}: ${ended.detail}`);
  }
  // The limit the door names is the one the host ended the script at.
  expect(ended.stderr).toContain(`the run passed its ${String(idle.run.scriptCpuMs)}ms CPU window`);
  await expect.poll(async () => (await user.caller.buddy.testRunBudgets()).workers.used).toBe(0);

  const stalled = await runIn(root, user, session.id, `printf '%s' '(async () => { await new Promise(() => {}); })()' | js`);
  expect(stalled).toMatchObject({ kind: "finished" });
  expect(stalled.kind === "finished" ? stalled.stderr : "").toContain(`did not settle within its ${String(idle.run.scriptWallMs)}ms wall`);
});
