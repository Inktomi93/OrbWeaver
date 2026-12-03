// @subject packages/server/src/domain/buddy/verbs/agent-tools.ts
// @subject packages/server/src/domain/buddy/verbs/set-grants.ts
// The buddy's write and edit tools through the composed root, with the model scripted at its HTTP edge: what each call
// answers, what counts as shown to the model, and the refusals that leave the workspace as it was.

import { spawn } from "node:child_process";
import { BUDDY_WORKSPACE_CAPS } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import type { BuddyBranchId } from "@orb/kit/ids";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
  seedSnapshotsToCap,
} from "@orb/testkit/node/composed";
import { WORK_BYTES_MAX } from "#workbench/limits.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

type BuddyDb = Awaited<ReturnType<typeof freshBuddyDb>>["db"];

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };

type Reply = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
const step = (name: string, args: Record<string, unknown>): Reply => ({ text: "", toolCalls: [{ name, argumentsJson: JSON.stringify(args) }], usage: USAGE });
const write = (path: string, content: string): Reply => step("write", { path, content });
const edit = (path: string, oldText: string, newText: string): Reply => step("edit", { path, oldText, newText });
const bash = (script: string): Reply => step("bash", { script });
const done: Reply = { text: "Done.", toolCalls: [], usage: USAGE };

interface Buddy {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  readonly sessionId: BuddyBranchId;
}

async function hatched(
  replies: { readonly take: () => Reply },
  grants: Parameters<Buddy["caller"]["buddy"]["setGrants"]>[0]["actions"],
  buddyDb?: BuddyDb,
): Promise<Buddy & AsyncDisposable> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false, ...(buddyDb === undefined ? {} : { buddyDb }) }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants, connectionId: await buddyModel(caller) });
  const sessionId = (await caller.buddy.startSession({ name: "tools" })).id;
  const stack = construction.move();
  return { root, principal: await root.principalFor(member.id), caller, sessionId, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

async function build(buddy: Buddy, text: string): Promise<void> {
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text }));
}

/** The workbench's own read of `path`, which no tool call of the scripted model made. */
async function fileText(buddy: Buddy, path: string): Promise<string> {
  const run = await buddy.root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: buddy.sessionId, script: `cat ${path}` });
  return run.kind === "finished" ? run.stdout : `stopped: ${run.detail}`;
}

async function toolEntries(buddy: Buddy): Promise<readonly { readonly name: string; readonly isError: boolean; readonly result: string }[]> {
  return (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId }))
    .filter((entry) => entry.kind === "tool")
    .map((entry) => ({ name: entry.name, isError: entry.isError, result: entry.result }));
}

test(
  "a write and an edit answer their path and size, and what the model was shown, in a bash run or an earlier edit, is what an edit may name",
  SLOW,
  async () => {
    const content = "alpha\nbeta\n";
    using replies = finiteReplies("tools-seen", [
      write("notes.txt", content),
      bash("printf 'one two\\n' > seen.txt; cat seen.txt"),
      edit("seen.txt", "one two", "three four"),
      // "three four" was shown by no call but the previous edit's new text.
      edit("seen.txt", "three four", "five"),
      // Shown by the bash run, absent from this file: nothing to replace is a refusal, not a silent no-op.
      edit("notes.txt", "one two", "x"),
      write("dup.txt", "x x\n"),
      edit("dup.txt", "x", "y"),
      edit("absent.txt", "x", "y"),
      write("../escape.txt", "x"),
      done,
    ]);
    await using buddy = await hatched(replies, ["workspace-write"]);

    await build(buddy, "Work the files.");

    const entries = await toolEntries(buddy);
    expect(entries.map((entry) => entry.isError)).toStrictEqual([false, false, false, false, true, false, true, true, true]);
    expect(JSON.parse(entries[0]?.result ?? "null")).toStrictEqual({ path: "notes.txt", characters: content.length });
    expect(JSON.parse(entries[2]?.result ?? "null")).toStrictEqual({ path: "seen.txt" });
    // Each refusal names the path and what was wrong: the model reads it and retries against the same workspace.
    expect(JSON.parse(entries[6]?.result ?? "null")).toStrictEqual({
      error: "edit: the old text occurs 2 times in dup.txt; include more of it so it occurs once",
    });
    expect(JSON.parse(entries[7]?.result ?? "null")).toStrictEqual({ error: 'edit: /work holds no file "absent.txt"' });
    expect(JSON.parse(entries[8]?.result ?? "null")).toStrictEqual({ error: 'write: "../escape.txt" is not a path inside /work' });
    expect(await fileText(buddy, "seen.txt")).toBe("five\n");
    expect(await fileText(buddy, "notes.txt")).toBe(content);
    expect(await fileText(buddy, "dup.txt")).toBe("x x\n");
    // Every commit names the call that made it, and the bash run keeps its own one line: the Den's history is read
    // newest first, with the session's root named for the session.
    expect((await buddy.caller.buddy.sessionHistory({ sessionId: buddy.sessionId })).entries.map((entry) => entry.message)).toStrictEqual([
      "write dup.txt",
      "edit seen.txt",
      "edit seen.txt",
      "workbench run",
      "write notes.txt",
      "tools",
    ]);
    const listed = await buddy.root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: buddy.sessionId, script: "ls /work; ls /" });
    expect(listed).toMatchObject({ kind: "finished", stdout: expect.not.stringContaining("escape") });
  },
);

test("an edit never rewrites a file that is not UTF-8 text", SLOW, async () => {
  const bytes = Buffer.from([0xff, 0x61, 0x62, 0x63]);
  using replies = finiteReplies("tools-binary", [bash("printf '/2FiYw==' | base64 -d > bin.dat; cat bin.dat"), edit("bin.dat", "abc", "xyz"), done]);
  await using buddy = await hatched(replies, ["workspace-write"]);

  await build(buddy, "Touch the binary.");

  const entries = await toolEntries(buddy);
  expect(entries.map((entry) => entry.isError)).toStrictEqual([false, true]);
  expect(JSON.parse(entries[1]?.result ?? "null")).toStrictEqual({ error: "edit: bin.dat is not UTF-8 text; use write to replace it" });
  const stored = await buddy.root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: buddy.sessionId, script: "base64 bin.dat" });
  expect(stored).toMatchObject({ kind: "finished", stdout: `${bytes.toString("base64")}\n` });
});

test("a write or an edit with no workspace-write grant changes nothing, and an emptied grant set revokes the one before it", SLOW, async () => {
  using replies = finiteReplies("tools-grants", [write("kept.txt", "alpha\n"), done, write("late.txt", "x"), edit("kept.txt", "alpha", "beta"), done]);
  await using buddy = await hatched(replies, ["workspace-write"]);

  await build(buddy, "Write while granted.");
  expect(await fileText(buddy, "kept.txt")).toBe("alpha\n");

  await buddy.caller.buddy.setGrants({ actions: [] });
  await build(buddy, "Write while revoked.");

  const entries = await toolEntries(buddy);
  expect(entries.map((entry) => entry.isError)).toStrictEqual([false, true, true]);
  // The grant refusal reads the same on both verbs, each under its own call's name.
  expect(JSON.parse(entries[1]?.result ?? "null")).toStrictEqual({ error: "write: refused: the familiar holds no grant for workspace-write" });
  expect(JSON.parse(entries[2]?.result ?? "null")).toStrictEqual({ error: "edit: refused: the familiar holds no grant for workspace-write" });
  expect(await fileText(buddy, "kept.txt")).toBe("alpha\n");
  expect(await fileText(buddy, "late.txt")).toBe("");
});

test("a write past the workspace byte cap and a run the host stops are refused as tool errors, and the next call still works", SLOW, async () => {
  // Each flat 8 MiB copy stays under the shell's string limit; sixty of them pass the child's heap.
  const fill = `x=a; for i in $(seq 23); do x=$x$x; done; for i in $(seq 60); do declare "v$i=\${x/a/$i}"; done; echo filled`;
  using replies = finiteReplies("tools-caps", [write("big.txt", "x".repeat(WORK_BYTES_MAX + 1)), bash(fill), write("small.txt", "ok\n"), done]);
  await using buddy = await hatched(replies, ["workspace-write"]);

  await build(buddy, "Overfill the workspace.");

  const entries = await toolEntries(buddy);
  expect(entries.map((entry) => entry.isError)).toStrictEqual([true, true, false]);
  // A write past the run's own /work cap says which cap and what the file set would weigh; the stopped run says which
  // limit ended it and why.
  expect(JSON.parse(entries[0]?.result ?? "null")).toStrictEqual({
    error: "write: the workspace would hold 8388609 bytes, over the 8388608-byte limit",
  });
  expect(JSON.parse(entries[1]?.result ?? "null")).toStrictEqual({ error: "the run stopped (heap): the run passed its 256 MiB heap limit" });
  expect(await fileText(buddy, "big.txt")).toBe("");
  expect(await fileText(buddy, "small.txt")).toBe("ok\n");
});

test("a write the stored snapshot cap refuses answers the cap and stores no file", SLOW, async () => {
  using held = await freshBuddyDb();
  using replies = finiteReplies("tools-store-cap", [write("capped.txt", "x"), done]);
  await using buddy = await hatched(replies, ["workspace-write"], held.db);
  // The familiar's workspace sits exactly on its snapshot cap, so the commit's own snapshot is the one past it.
  await seedSnapshotsToCap(held.db, { branchId: buddy.sessionId, cap: BUDDY_WORKSPACE_CAPS.snapshots });

  await build(buddy, "Write past the stored cap.");

  const entries = await toolEntries(buddy);
  expect(entries.map((entry) => entry.isError)).toStrictEqual([true]);
  // The commit's cap refusal is the call's answer, not a thrown fault: the model reads the cap that it passed.
  expect(JSON.parse(entries[0]?.result ?? "null")).toStrictEqual({
    error: `write: the workspace holds its limit of ${String(BUDDY_WORKSPACE_CAPS.snapshots)} snapshots`,
  });
  // The refused commit stored no snapshot and moved no head, so /work still holds no such file.
  expect(await fileText(buddy, "capped.txt")).toBe("");
});
