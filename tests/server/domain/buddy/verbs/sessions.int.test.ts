// @subject packages/server/src/domain/buddy/verbs/sessions.ts
// @subject packages/server/src/domain/buddy/verbs/delete.ts
// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts
// The buddy's sessions through the composed root and the tRPC door (D363, D365). A session is a branch in the buddy
// database: a finished run commits its changes there and the next run starts from them. Every session verb acts for
// its caller's own buddy only. Deleting a buddy removes its principal first and its workspace second, and the boot
// sweep removes the workspace rows a removal left behind. A session whose build is still running is never deleted:
// the branch would lose the commit the build's end makes.

import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { finiteReplies, nonEmpty, present } from "@orb/testkit/iso";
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
} from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";
import { runQueued } from "./build-run.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Session = Awaited<ReturnType<Caller["buddy"]["startSession"]>>;

interface Buddy {
  readonly id: Awaited<ReturnType<ServerTestHarness["actor"]>>["id"];
  readonly caller: Caller;
  readonly run: (session: Session, script: string) => Promise<WorkbenchRunResult>;
}

async function turnBuddyOn(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

/** A hatched buddy for `userId`: its tRPC caller, and a workbench run on one of its sessions. */
async function hatched(root: ServerTestHarness, userId: Buddy["id"]): Promise<Buddy> {
  const caller = await root.internalCallerFor(userId);
  await caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(userId);
  return {
    id: userId,
    caller,
    run: (session, script) => root.services.buddy.runWorkbench({ principal, sessionId: session.id, script }),
  };
}

test("a finished run commits its changes to the session and the next run starts from them; another session starts empty", async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, (await root.actor()).id);
  const first = await buddy.caller.buddy.startSession({ name: "first" });
  const second = await buddy.caller.buddy.startSession({ name: "second" });

  expect(await buddy.run(first, "mkdir -p src && printf 'kept\\n' > src/main.ts && printf 'gone' > tmp.txt")).toMatchObject({ kind: "finished", exitCode: 0 });
  expect(await buddy.run(first, "rm tmp.txt && cat src/main.ts && ls")).toMatchObject({ exitCode: 0, stdout: "kept\nsrc\n" });
  expect(await buddy.run(first, "ls")).toMatchObject({ stdout: "src\n" });
  expect(await buddy.run(second, "ls | wc -l")).toMatchObject({ stdout: "0\n" });

  const listed = await buddy.caller.buddy.listSessions();
  expect(listed.map((session) => session.name)).toEqual(["first", "second"]);
  // Two committing runs moved the first head; the second session's head is still its empty root.
  const [firstListed, secondListed] = nonEmpty(listed);
  expect(firstListed.headSnapshotId).not.toBe(first.headSnapshotId);
  expect(present(secondListed).headSnapshotId).toBe(second.headSnapshotId);
});

test("a run that changes nothing commits nothing, and a taken session name is refused", async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, (await root.actor()).id);
  const session = await buddy.caller.buddy.startSession({ name: "only" });

  expect(await buddy.run(session, "echo read-only")).toMatchObject({ exitCode: 0, stdout: "read-only\n" });
  expect((await buddy.caller.buddy.listSessions())[0]?.headSnapshotId).toBe(session.headSnapshotId);
  await expect(buddy.caller.buddy.startSession({ name: "only" })).toThrowTRPCError("CONFLICT");
});

test("another user's session is not found to every session verb, the owner and admin included, and stays intact", async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const member = await hatched(root, (await root.actor()).id);
  const session = await member.caller.buddy.startSession({ name: "mine" });
  await member.run(session, "printf 'x' > kept.txt");
  // The root's owner holds the owner role and admin rights; a second member is an ordinary user.
  for (const otherId of [root.ownerId, (await root.actor()).id]) {
    const other = await hatched(root, otherId);
    await expect(other.caller.buddy.deleteSession({ sessionId: session.id })).toThrowTRPCError("NOT_FOUND");
    await expect(other.run(session, "ls")).rejects.toMatchObject({ ref: { kind: "buddy_branch", id: session.id } });
    expect(await other.caller.buddy.listSessions()).toEqual([]);
  }
  expect(await member.run(session, "cat kept.txt")).toMatchObject({ stdout: "x" });

  await member.caller.buddy.deleteSession({ sessionId: session.id });
  expect(await member.caller.buddy.listSessions()).toEqual([]);
});

test("deleting a session while its build runs is refused, and the build's end still commits", { tags: ["slow"], timeout: 120_000 }, async () => {
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  using replies = finiteReplies("delete-while-building", [{ text: "Held.", toolCalls: [], usage: { promptTokens: 40, completionTokens: 8, costUsd: 0.01 } }]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  let held = false;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!held && request.url.endsWith("/chat/completions")) {
      held = true;
      entered.resolve();
      await gate.promise;
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness({ providerFetch: edge, startJobs: false });
  await turnBuddyOn(root);
  const buddy = await hatched(root, (await root.actor()).id);
  const principal = await root.principalFor(buddy.id);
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
  await buddy.caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const session = await buddy.caller.buddy.startSession({ name: "busy" });

  const { id } = await buddy.caller.buddy.send({ sessionId: session.id, text: "Hold." });
  const running = runQueued(root, principal, id);
  await entered.promise;
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  const refused = await buddy.caller.buddy.deleteSession({ sessionId: session.id }).then(
    () => null,
    (error: unknown) => error,
  );
  gate.resolve();
  expect(refused).toMatchObject({ code: "CONFLICT", message: BUDDY_MESSAGES.building });
  await running;
  // The branch survived, so the build's end had a home for its commit.
  expect((await buddy.caller.buddy.listSessions()).map((listed) => listed.id)).toEqual([session.id]);
});

test("the session verbs are refused before hatch", async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const principal = await root.principalFor(member.id);

  await expect(caller.buddy.startSession({ name: "early" })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
  await expect(caller.buddy.listSessions()).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
  const sessionId = root.idSource.typeId(ID_PREFIX.buddyBranch);
  await expect(root.services.buddy.runWorkbench({ principal, sessionId, script: "true" })).rejects.toMatchObject({ code: BUDDY_OP_CODES.notHatched });
  // The control: the same caller reaches the verbs once hatched.
  await caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(caller) });
  expect(await caller.buddy.listSessions()).toEqual([]);
});

test("deleting a buddy removes its principal and its workspace, so a new hatch starts with no sessions", async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, (await root.actor()).id);
  const session = await buddy.caller.buddy.startSession({ name: "before" });
  await buddy.run(session, "printf 'x' > a.txt");
  const principal = await root.principalFor(buddy.id);

  await buddy.caller.buddy.delete();
  await expect(buddy.run(session, "true")).rejects.toMatchObject({ code: BUDDY_OP_CODES.notHatched });
  await buddy.caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(buddy.caller) });
  expect(await buddy.caller.buddy.listSessions()).toEqual([]);
  // A delete with no buddy is a no-op, and the new buddy works.
  await root.services.buddy.delete({ principal });
  await buddy.caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(buddy.caller) });
  const after = await buddy.caller.buddy.startSession({ name: "before" });
  expect(await buddy.run(after, "ls | wc -l")).toMatchObject({ stdout: "0\n" });
});

test("the orphan sweep purges the workspace of a removed agent principal and keeps every live one", async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const gone = await hatched(root, (await root.actor()).id);
  const live = await hatched(root, (await root.actor()).id);
  await gone.run(await gone.caller.buddy.startSession({ name: "orphaned" }), "printf 'x' > a.txt");
  const kept = await live.caller.buddy.startSession({ name: "kept" });
  await live.run(kept, "printf 'y' > b.txt");

  // The delete verb's first step alone: the principal is gone and its workspace rows are left, as after a crash.
  expect(await root.app.sessions.deleteAgentPrincipal(gone.id)).not.toBeNull();
  expect(await root.services.buddy.sweepOrphans()).toBe(1);
  expect(await root.services.buddy.sweepOrphans()).toBe(0);

  await gone.caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(gone.caller) });
  expect(await gone.caller.buddy.listSessions()).toEqual([]);
  expect((await live.caller.buddy.listSessions()).map((session) => session.name)).toEqual(["kept"]);
  expect(await live.run(kept, "cat b.txt")).toMatchObject({ stdout: "y" });
});
