// @subject packages/server/src/domain/buddy/verbs/history.ts
// @subject packages/server/src/domain/buddy/substrate/history-diff.ts
// A session's history through the composed root and the tRPC door (D365): its snapshots newest first as a git log, a
// snapshot read against its parent file by file, and a restore that returns the workspace to an earlier snapshot as a new
// one. A restore is refused while a build is live, while the session's latest build row has not ended, and when a build
// starts between its own first check and its write. Every door acts for the caller's own session: another user's session
// and snapshots read as not found, and a fork's parentless import root counts its files like any other entry.

import { BUDDY_HISTORY_PAGE_MAX } from "@orb/contracts/buddy";
import type { WorkloadRowAnyKind } from "@orb/contracts/workloads";
import { ID_PREFIX } from "@orb/kit/ids";
import { finiteReplies, nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createDbStatementHold,
  createServerHarness,
  freshBuddyDb,
  seedOpenBuddyBuild,
} from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";
import { runQueued } from "./build-run.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Session = Awaited<ReturnType<Caller["buddy"]["startSession"]>>;

interface Buddy {
  readonly caller: Caller;
  readonly principal: Awaited<ReturnType<ServerTestHarness["principalFor"]>>;
  readonly session: Session;
  readonly run: (script: string) => Promise<WorkbenchRunResult>;
}

/** The head, the version before it and the session's root, of a history that holds three versions. */
function threeOf<T>(entries: readonly T[]): readonly [T, T, T] {
  return [present(entries[0]), present(entries[1]), present(entries[2])];
}

const SLOW = { tags: ["slow" as const], timeout: 120_000 };

async function turnBuddyOn(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

/** A hatched buddy with one session, and a workbench run on it. */
async function hatched(root: ServerTestHarness, name: string): Promise<Buddy> {
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(caller) });
  const session = await caller.buddy.startSession({ name });
  const principal = await root.principalFor(member.id);
  return { caller, principal, session, run: (script) => root.services.buddy.runWorkbench({ principal, sessionId: session.id, script }) };
}

/** A session with its root and two runs: one adds a.txt, the next changes it and adds b.txt. */
async function twoRuns(buddy: Buddy): Promise<void> {
  expect(await buddy.run("printf 'one\\n' > a.txt")).toMatchObject({ kind: "finished", exitCode: 0 });
  expect(await buddy.run("printf 'two\\n' > a.txt && printf 'b\\n' > b.txt")).toMatchObject({ kind: "finished", exitCode: 0 });
}

type Completion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

/** One answer with no tool calls: a build that ends without changing the workspace. */
const ANSWER: Completion = { text: "Held.", toolCalls: [], usage: { promptTokens: 40, completionTokens: 8 } };

/** The corpus provider over one reply plan, as the other buddy suites script a build. */
function corpus(completion: () => Completion): ReturnType<typeof createCorpusProviderExecution> {
  return createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion,
  });
}

/** An edge that holds the first completion until the case releases it, then answers from `provider`. */
function heldAtFirstCompletion(provider: ReturnType<typeof createCorpusProviderExecution>): {
  readonly edge: typeof fetch;
  readonly entered: Promise<void>;
  readonly release: () => void;
} {
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  let held = false;
  return {
    entered: entered.promise,
    release: () => gate.resolve(),
    edge: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (!held && request.url.endsWith("/chat/completions")) {
        held = true;
        entered.resolve();
        await gate.promise;
      }
      return await provider.execute(request);
    },
  };
}

/** Queue a build on the session and run it without waiting; the case awaits the returned promise after releasing the gate. */
function startBuild(root: ServerTestHarness, buddy: Buddy): Promise<WorkloadRowAnyKind> {
  return buddy.caller.buddy.send({ sessionId: buddy.session.id, text: "Hold." }).then(({ id }) => runQueued(root, buddy.principal, id));
}

test("the history lists the session's snapshots newest first, each with what made it and its files against its parent", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);

  const { entries, next } = await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id });
  expect(next).toBeNull();
  expect(entries.map(({ kind, files }) => ({ kind, files }))).toEqual([
    { kind: "run", files: { added: 1, changed: 1, removed: 0 } },
    { kind: "run", files: { added: 1, changed: 0, removed: 0 } },
    { kind: "start", files: { added: 0, changed: 0, removed: 0 } },
  ]);
  const [head, middle, rootEntry] = threeOf(entries);
  // The log is the session's own line: each entry's parent is the next entry, and the head is the session's head.
  expect(head.id).toBe((await buddy.caller.buddy.listSessions())[0]?.headSnapshotId);
  expect([head.parentId, middle.parentId, rootEntry.parentId]).toEqual([middle.id, rootEntry.id, null]);
  expect(head.author).toBe("agent");
});

test("a snapshot's diff is its changed files against its parent as text on both sides and the first run's diff is its one added file", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  const [head, middle, rootEntry] = threeOf((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries);

  expect(await buddy.caller.buddy.snapshotDiff({ sessionId: buddy.session.id, snapshotId: head.id })).toEqual([
    { path: "a.txt", change: "changed", binary: false, base: "one\n", head: "two\n" },
    { path: "b.txt", change: "added", binary: false, base: null, head: "b\n" },
  ]);
  // Against an explicit snapshot: the head against the session's empty root is both files as added.
  expect(
    (await buddy.caller.buddy.snapshotDiff({ sessionId: buddy.session.id, snapshotId: head.id, against: rootEntry.id })).map((file) => file.change),
  ).toEqual(["added", "added"]);
  // A root has no parent: its diff is empty, and the first run's diff is its one added file.
  expect(await buddy.caller.buddy.snapshotDiff({ sessionId: buddy.session.id, snapshotId: rootEntry.id })).toEqual([]);
  expect(await buddy.caller.buddy.snapshotDiff({ sessionId: buddy.session.id, snapshotId: middle.id })).toEqual([
    { path: "a.txt", change: "added", binary: false, base: null, head: "one\n" },
  ]);
});

test("a restore returns the files as a new snapshot the caller authors, keeps every earlier one and moves no grant", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  const before = await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id });
  const [head, middle] = threeOf(before.entries);
  const grants = await buddy.caller.buddy.grants();

  const { snapshotId } = await buddy.caller.buddy.restoreSnapshot({ sessionId: buddy.session.id, snapshotId: middle.id });

  const after = await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id });
  // History is kept: the restore is a new head on top of everything that was there.
  expect(after.entries.map((entry) => entry.id)).toEqual([snapshotId, ...before.entries.map((entry) => entry.id)]);
  expect(after.entries[0]).toMatchObject({
    id: snapshotId,
    kind: "restore",
    author: "owner",
    parentId: head.id,
    message: `restore to ${middle.message}`,
    files: { added: 0, changed: 1, removed: 1 },
  });
  // The workspace holds the restored snapshot's files exactly.
  expect(await buddy.caller.buddy.snapshotDiff({ sessionId: buddy.session.id, snapshotId, against: middle.id })).toEqual([]);
  expect((await buddy.caller.buddy.sessionFiles({ sessionId: buddy.session.id })).map((file) => file.path)).toEqual(["a.txt"]);
  expect(await buddy.caller.buddy.grants()).toEqual(grants);
  // The next run starts from the restored files.
  expect(await buddy.run("cat a.txt && ls")).toMatchObject({ stdout: "one\na.txt\n" });
});

test("a restore to the files the session already holds is refused with its own code", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  const [head] = nonEmpty((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries);

  await expect(buddy.caller.buddy.restoreSnapshot({ sessionId: buddy.session.id, snapshotId: head.id })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.nothingToRestore },
  });
});

test("the history pages: a page holds the cap, its next starts the following page, and no snapshot repeats or is skipped", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  const [, middle, rootEntry] = threeOf((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries);
  // Alternating restores write one snapshot each without a bash child: the root's empty files, then the first run's.
  const total = BUDDY_HISTORY_PAGE_MAX + 5;
  for (let step = 3; step < total; step += 1) {
    await buddy.caller.buddy.restoreSnapshot({ sessionId: buddy.session.id, snapshotId: step % 2 === 0 ? middle.id : rootEntry.id });
  }

  const first = await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id });
  expect(first.entries).toHaveLength(BUDDY_HISTORY_PAGE_MAX);
  const from = first.next;
  expect(from).not.toBeNull();
  const second = await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id, ...(from === null ? {} : { cursor: from }) });
  expect(second.next).toBeNull();
  const ids = [...first.entries, ...second.entries].map((entry) => entry.id);
  expect(ids).toHaveLength(total);
  expect(new Set(ids).size).toBe(total);
  // Newest first all the way down: each entry's parent is the one after it, across the page break.
  const parents = [...first.entries, ...second.entries].map((entry) => entry.parentId);
  expect(parents).toEqual([...ids.slice(1), null]);
});

test("another user's session and snapshots are not found through every history door", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const mine = await hatched(root, "mine");
  await twoRuns(mine);
  const theirs = await hatched(root, "theirs");
  const [head] = nonEmpty((await mine.caller.buddy.sessionHistory({ sessionId: mine.session.id })).entries);
  const [theirRoot] = nonEmpty((await theirs.caller.buddy.sessionHistory({ sessionId: theirs.session.id })).entries);

  // Their caller naming my session, and my caller naming their snapshot in my own session, both read as not found.
  await expect(theirs.caller.buddy.sessionHistory({ sessionId: mine.session.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(theirs.caller.buddy.snapshotDiff({ sessionId: mine.session.id, snapshotId: head.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(theirs.caller.buddy.restoreSnapshot({ sessionId: mine.session.id, snapshotId: head.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(mine.caller.buddy.snapshotDiff({ sessionId: mine.session.id, snapshotId: theirRoot.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(mine.caller.buddy.restoreSnapshot({ sessionId: mine.session.id, snapshotId: theirRoot.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(mine.caller.buddy.sessionHistory({ sessionId: mine.session.id, cursor: theirRoot.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  // The refused restore wrote nothing to my session.
  expect((await mine.caller.buddy.sessionHistory({ sessionId: mine.session.id })).entries).toHaveLength(3);
});

test("a snapshot diff refuses an against from another session of the same owner", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  const other = await buddy.caller.buddy.startSession({ name: "other" });
  const [head] = nonEmpty((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries);
  const [theirRoot] = nonEmpty((await buddy.caller.buddy.sessionHistory({ sessionId: other.id })).entries);

  // The head is mine; the against is the other session's root, which my head does not reach. Its files exist and are
  // mine to read, so only the session's own reach check refuses the pair.
  await expect(buddy.caller.buddy.snapshotDiff({ sessionId: buddy.session.id, snapshotId: head.id, against: theirRoot.id })).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});

test("a restore while a build runs in the session is refused, and the build's end still commits", SLOW, async () => {
  using replies = finiteReplies("restore-live-build", [ANSWER]);
  const held = heldAtFirstCompletion(corpus(() => replies.take()));
  await using root = await createServerHarness({ providerFetch: held.edge, startJobs: false });
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  const before = (await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries;
  const [, middle] = threeOf(before);

  const running = startBuild(root, buddy);
  await held.entered;
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  const refused = await buddy.caller.buddy.restoreSnapshot({ sessionId: buddy.session.id, snapshotId: middle.id }).then(
    () => null,
    (error: unknown) => error,
  );
  held.release();
  expect(refused).toMatchObject({ code: "CONFLICT", message: BUDDY_MESSAGES.building });
  await running;
  // The refused restore wrote no snapshot, so the session's line is the one it had.
  expect((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries.map((entry) => entry.id)).toStrictEqual(
    before.map((entry) => entry.id),
  );
});

test("a restore is refused when the session's latest build row never ended, with no run live", SLOW, async () => {
  using replies = finiteReplies("restore-open-build", [ANSWER]);
  const provider = corpus(() => replies.take());
  const held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db, providerFetch: provider.execute, startJobs: false });
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  // One ended build gives the crash seed a row to copy; then the planted row is the session's newest, still open.
  const { id } = await buddy.caller.buddy.send({ sessionId: buddy.session.id, text: "Done." });
  await runQueued(root, buddy.principal, id);
  await seedOpenBuddyBuild(held.db, { branchId: buddy.session.id, workloadId: root.idSource.typeId(ID_PREFIX.workload), at: root.clock.now() });
  const [, middle] = threeOf((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries);

  await expect(buddy.caller.buddy.restoreSnapshot({ sessionId: buddy.session.id, snapshotId: middle.id })).rejects.toMatchObject({
    code: "CONFLICT",
    message: BUDDY_MESSAGES.building,
  });
});

test("a restore is refused when a build starts after its first check and before its write", SLOW, async () => {
  using replies = finiteReplies("restore-race-build", [ANSWER]);
  const held = heldAtFirstCompletion(corpus(() => replies.take()));
  const hold = createDbStatementHold();
  using buddyDb = await freshBuddyDb(hold.wrap);
  await using root = await createServerHarness({ buddyDb: buddyDb.db, providerFetch: held.edge, startJobs: false });
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  await twoRuns(buddy);
  const before = (await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries;
  const [, middle] = threeOf(before);

  // The restore's file-hash read is held after its live-run check passed: a build that starts now is live at the write.
  const gate = hold.hold(/from "buddy_snapshot_files"/u);
  const restoring = buddy.caller.buddy.restoreSnapshot({ sessionId: buddy.session.id, snapshotId: middle.id }).then(
    () => null,
    (error: unknown) => error,
  );
  await gate.reached;
  gate.disarm();
  const running = startBuild(root, buddy);
  await held.entered;
  gate.release();
  const refused = await restoring;
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  held.release();
  expect(refused).toMatchObject({ code: "CONFLICT", message: BUDDY_MESSAGES.building });
  await running;
  expect((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.session.id })).entries.map((entry) => entry.id)).toStrictEqual(
    before.map((entry) => entry.id),
  );
});

test("a fork's parentless import root counts its files like any other entry", SLOW, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root);
  const buddy = await hatched(root, "main");
  const session = await buddy.caller.buddy.forkPlugin({ name: "import", source: { kind: "showcase", slug: "scene-chips" } });
  const files = await buddy.caller.buddy.sessionFiles({ sessionId: session.id });
  const [importRoot] = nonEmpty((await buddy.caller.buddy.sessionHistory({ sessionId: session.id })).entries);

  // The root has no parent, and the whole imported bundle is added: the count comes from the entry's own hash read.
  expect(files.length).toBeGreaterThan(0);
  expect(importRoot).toMatchObject({ parentId: null, files: { added: files.length, changed: 0, removed: 0 } });
});
