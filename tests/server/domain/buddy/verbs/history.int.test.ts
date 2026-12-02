// @subject packages/server/src/domain/buddy/substrate/history.ts
// @subject packages/workbench/src/git-command.ts
// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts
// The buddy's in-sandbox `git` through the composed root and the real bash child (D365). status, diff, add and restore
// run in the child over /work and its index; commit, log, branch and checkout cross to the host, which keeps the
// session's snapshot history in the buddy database and asks `canAgent` for the workspace-write grant first.

import type { AgentAction } from "@orb/contracts/identity";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { hostRefusalText } from "#workbench/host-result.ts";
import { HOST_REFUSED_EXIT } from "#workbench/refusal-line.ts";
import { buddyModel } from "../buddy-model.ts";

type Finished = Extract<WorkbenchRunResult, { readonly kind: "finished" }>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

interface Buddy {
  readonly caller: Caller;
  readonly head: () => Promise<string>;
  readonly run: (script: string) => Promise<Finished>;
}

const SESSION = "main";
const SLOW = { tags: ["slow" as const], timeout: 90_000 };
const SNAPSHOT_ID = "buddy_snapshot_[0-9a-z]+";

/** A hatched buddy with `grants` and one session named {@link SESSION}. */
async function buddyWith(root: ServerTestHarness, grants: readonly AgentAction[]): Promise<Buddy> {
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants, connectionId: await buddyModel(caller) });
  const session = await caller.buddy.startSession({ name: SESSION });
  const principal = await root.principalFor(member.id);
  return {
    caller,
    head: async () => nonEmpty(await caller.buddy.listSessions())[0].headSnapshotId,
    run: async (script): Promise<Finished> => {
      const result = await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script });
      if (result.kind !== "finished") {
        throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
      }
      return result;
    },
  };
}

async function enableBuddy(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

test("status, add, commit and log reach the session's history, and a clean tree at the end adds no snapshot", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const buddy = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  const root0 = await buddy.head();

  const first = await buddy.run("printf 'one\\n' > a.txt && git status && git add a.txt && git status && git commit -m first && git log");
  const pattern = new RegExp(`^\\?\\? a\\.txt\\nA  a\\.txt\\n\\[${SESSION} (${SNAPSHOT_ID})\\] first\\n\\1 first\\n${root0} ${SESSION}\\n$`, "u");
  expect(first).toMatchObject({ exitCode: 0, stderr: "" });
  expect(first.stdout).toMatch(pattern);
  const committed = pattern.exec(first.stdout)?.[1];
  expect(await buddy.head()).toBe(committed);

  // The tree matched the commit when the run ended, so the second run sees exactly two snapshots.
  expect(await buddy.run("git log | wc -l && git status")).toMatchObject({ stdout: "2\n" });
});

test("a tree still dirty at the end of the run commits one snapshot past the last commit", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const buddy = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  await buddy.run("printf a > a.txt && git add -A && git commit -m one && printf b > b.txt");

  const next = await buddy.run("git log && cat b.txt");
  expect(next.stdout).toMatch(new RegExp(`^${SNAPSHOT_ID} workbench run\\n${SNAPSHOT_ID} one\\n${SNAPSHOT_ID} ${SESSION}\\nb$`, "u"));
});

test("diff shows the work-tree change and restore puts the indexed file back, so nothing is committed", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const buddy = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  await buddy.run("printf 'a\\n' > a.txt && git add a.txt && git commit -m a");
  const head = await buddy.head();

  const restored = await buddy.run("printf 'b\\n' > a.txt && git diff && git restore a.txt && cat a.txt && git status");
  expect(restored).toMatchObject({ exitCode: 0, stdout: "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,1 @@\n-a\n+b\na\n" });
  // A staged change leaves the work-tree diff empty and shows under --staged; restoring both puts the head back.
  const staged = await buddy.run(
    "printf 'c\\n' > a.txt && git add a.txt && git diff && git diff --staged && git restore --staged a.txt && git restore a.txt && cat a.txt",
  );
  expect(staged).toMatchObject({ exitCode: 0, stdout: "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,1 @@\n-a\n+c\na\n" });
  expect(await buddy.head()).toBe(head);
});

test("checking out an earlier snapshot is undo: /work takes its files and the run's end commits them on top", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const buddy = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  await buddy.run("printf v1 > a.txt && git add -A && git commit -m v1");
  const v1 = await buddy.head();
  await buddy.run("printf v2 > a.txt && git add -A && git commit -m v2");

  expect(await buddy.run(`git checkout ${v1} && cat a.txt`)).toMatchObject({ stdout: `checked out ${v1} into /work\nv1` });
  expect(await buddy.run("cat a.txt && echo && git log | wc -l")).toMatchObject({ stdout: "v1\n4\n" });
});

test("another user's snapshot id checks out nothing, and /work keeps its own files", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const other = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  await other.run("printf secret > s.txt && git add -A && git commit -m theirs");
  const theirs = await other.head();
  const mine = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  const empty = await mine.head();

  const refused = await mine.run(`printf x > keep.txt; git checkout ${theirs}; echo $?; ls`);
  expect(refused).toMatchObject({ stdout: "1\nkeep.txt\n", stderr: `git: no snapshot or session named '${theirs}'\n` });
  // The control: the same command on the caller's own empty root snapshot re-seeds /work.
  expect(await mine.run(`git checkout ${empty} && ls | wc -l`)).toMatchObject({ stdout: `checked out ${empty} into /work\n0\n` });
});

test("branch starts a session at the current head and lists the caller's sessions", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const buddy = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  const head = await buddy.head();

  expect(await buddy.run("git branch feature && git branch")).toMatchObject({ stdout: `started session 'feature' at ${head}\n* ${SESSION}\n  feature\n` });
  const sessions = await buddy.caller.buddy.listSessions();
  expect(sessions.map(({ name, headSnapshotId }) => [name, headSnapshotId])).toEqual([
    [SESSION, head],
    ["feature", head],
  ]);
  expect(await buddy.run("git branch feature; echo $?")).toMatchObject({ stdout: "1\n", stderr: "git: a session named 'feature' already exists\n" });
});

test("without the workspace-write grant the history is refused, while the local subcommands still read /work", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const buddy = await buddyWith(root, []);
  const result = await buddy.run("printf a > a.txt; git status; echo status=$?; git add a.txt; git commit -m a; echo commit=$?; git log; echo log=$?");
  expect(result.stdout).toBe(`?? a.txt\nstatus=0\ncommit=${String(HOST_REFUSED_EXIT)}\nlog=${String(HOST_REFUSED_EXIT)}\n`);
  const refusal = hostRefusalText("git", { cause: "agent", refusal: "not-granted", action: HOST_COMMAND_ACTION.git });
  const unkept = hostRefusalText(RUN_CHANGES.name, { cause: "agent", refusal: "not-granted", action: RUN_CHANGES.action });
  // The run's own write is not kept either: the same grant holds for the changes a finished run returns.
  expect(result).toMatchObject({ exitCode: HOST_REFUSED_EXIT, stderr: `${refusal}${refusal}${unkept}` });
});

test("a name the workspace refuses and a symbolic link are refused where they are written, so no commit holds one", SLOW, async () => {
  await using root = await createServerHarness();
  await enableBuddy(root);
  const buddy = await buddyWith(root, [HOST_COMMAND_ACTION.git]);
  await buddy.run("printf x > ok.txt && git add -A && git commit -m ok");
  const head = await buddy.head();

  expect(await buddy.run("printf y > 'a:b'")).toMatchObject({ exitCode: 1, stderr: "bash: EINVAL: the path breaks the workspace path rules, '/a:b'\n" });
  expect(await buddy.run("ln -s ok.txt link")).toMatchObject({ exitCode: 1, stderr: expect.stringMatching(/EINVAL: \/work holds no symbolic links/u) });
  // The control: the legal file is the whole tree and the head never moved.
  expect(await buddy.run("ls && git status")).toMatchObject({ stdout: "ok.txt\n" });
  expect(await buddy.head()).toBe(head);
});
