// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts
// @subject packages/server/src/domain/buddy/persistence/build-logs.ts
// @subject packages/workbench/src/run.ts
// The model's copy of a buddy run through the composed root (D366): the run's output is compressed, the full output
// is logged on the session, and `logs <id>` returns it byte for byte. A repeat of the session's previous run of a
// script becomes the marker. A run that read a /work file or ran `logs` is shown in full, since the model may edit
// against it. `logs` reads only the caller's own session, and another session's or user's id reads as absent.

import type { BuddyBuildLogId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { REPEATED_OUTPUT_MARKER } from "@orb/kit/output-compression";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { hostRefusalText } from "#workbench/host-result.ts";
import { HOST_REFUSED_EXIT } from "#workbench/refusal-line.ts";
import { fullOutputFooter } from "#workbench/run.ts";
import { buddyModel } from "../buddy-model.ts";

type Finished = Extract<WorkbenchRunResult, { readonly kind: "finished" }>;
type RunScript = (script: string) => Promise<Finished>;

// Every case here runs against a healthy store, so each finished run has a log to point `logs` at. The id is optional
// on the result because a faulting store costs the log (and never the run), so this is where that assumption is checked.
function loggedId(result: Finished): BuddyBuildLogId {
  if (result.logId === undefined) {
    throw new Error("the run's full output was not logged");
  }
  return result.logId;
}

interface Buddy {
  /** A run in the buddy's first session. */
  readonly run: RunScript;
  /** A run in a second session of the same buddy. */
  readonly other: RunScript;
}

async function buddyOf(root: ServerTestHarness, grants: readonly (typeof HOST_COMMAND_ACTION)[keyof typeof HOST_COMMAND_ACTION][]): Promise<Buddy> {
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  // Every run here keeps its /work changes, so later runs read what an earlier one wrote.
  await caller.buddy.hatch({ grants: [RUN_CHANGES.action, ...grants], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
  const runIn =
    (sessionId: Awaited<ReturnType<typeof caller.buddy.startSession>>["id"]): RunScript =>
    async (script: string): Promise<Finished> => {
      const result = await root.services.buddy.runWorkbench({ principal, sessionId, script });
      if (result.kind !== "finished") {
        throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
      }
      return result;
    };
  return { run: runIn((await caller.buddy.startSession({ name: "first" })).id), other: runIn((await caller.buddy.startSession({ name: "second" })).id) };
}

async function rootWithBuddies(): Promise<ServerTestHarness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness());
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

// Five identical lines, a coloured line and a NUL: each part of the scrub has something to drop.
const NOISY = "for i in 1 2 3 4 5; do echo same; done; printf '\\033[31mred\\033[0m\\n'; printf 'a\\000b\\n'";
const NOISY_STDOUT = "same\nsame\nsame\nsame\nsame\n\u001B[31mred\u001B[0m\na\u0000b\n";

test("a run's model copy is compressed, and logs returns the full output byte for byte, NUL included", { tags: ["slow"], timeout: 60_000 }, async () => {
  await using root = await rootWithBuddies();
  const { run } = await buddyOf(root, [HOST_COMMAND_ACTION.logs]);

  const noisy = await run(NOISY);
  expect(noisy.stdout).toBe(NOISY_STDOUT);
  expect(noisy.shown).toStrictEqual({ stdout: `same [repeated 5 times]\nred\na\u0000b\n${fullOutputFooter(loggedId(noisy))}`, stderr: "" });

  const read = await run(`logs ${loggedId(noisy)}`);
  expect(read).toMatchObject({ exitCode: 0, stdout: NOISY_STDOUT, stderr: "" });
  // A run that ran `logs` is shown in full: the model reads the log as it was.
  expect(read.shown).toStrictEqual({ stdout: NOISY_STDOUT, stderr: "" });
});

test("a repeat of the session's previous run of a script gets the marker, and another session's run does not count", {
  tags: ["slow"],
  timeout: 60_000,
}, async () => {
  await using root = await rootWithBuddies();
  const { run, other } = await buddyOf(root, []);

  expect((await run("echo once")).shown).toStrictEqual({ stdout: "once\n", stderr: "" });
  const repeat = await run("echo once");
  expect(repeat.stdout).toBe("once\n");
  expect(repeat.shown).toStrictEqual({ stdout: `${REPEATED_OUTPUT_MARKER}\n${fullOutputFooter(loggedId(repeat))}`, stderr: "" });
  expect((await other("echo once")).shown).toStrictEqual({ stdout: "once\n", stderr: "" });
  // A different script with the same output is not a repeat.
  expect((await run("echo once # again")).shown).toStrictEqual({ stdout: "once\n", stderr: "" });
});

test("a run that reads a /work file is shown in full, never collapsed or marked as a repeat", { tags: ["slow"], timeout: 60_000 }, async () => {
  await using root = await rootWithBuddies();
  const { run } = await buddyOf(root, []);
  const lines = "for i in 1 2 3 4 5; do echo same; done";
  await run(`${lines} > src.txt`);

  // The control: the same lines from no file read collapse.
  const control = await run(lines);
  expect(control.shown.stdout).toBe(`same [repeated 5 times]\n${fullOutputFooter(loggedId(control))}`);
  for (const script of ["cat src.txt", "cat src.txt"]) {
    const read = await run(script);
    expect(read.shown).toStrictEqual({ stdout: "same\nsame\nsame\nsame\nsame\n", stderr: "" });
  }
});

test("logs reads only the caller's own session: another session's, another user's and an unknown id each read as absent", {
  tags: ["slow"],
  timeout: 90_000,
}, async () => {
  await using root = await rootWithBuddies();
  const owner = await buddyOf(root, [HOST_COMMAND_ACTION.logs]);
  const stranger = await buddyOf(root, [HOST_COMMAND_ACTION.logs]);
  const logId = loggedId(await owner.run("echo private"));

  expect(await owner.run(`logs ${logId}`)).toMatchObject({ exitCode: 0, stdout: "private\n" });
  const absent = (id: string): string => `logs: this session holds no run output ${JSON.stringify(id)}\n`;
  const unknown = root.idSource.typeId(ID_PREFIX.buddyBuildLog);
  for (const [read, id] of [
    [owner.other, logId],
    [stranger.run, logId],
    [owner.run, unknown],
    [owner.run, "not-an-id"],
  ] as const) {
    expect(await read(`logs ${id}`)).toMatchObject({ exitCode: 1, stdout: "", stderr: absent(id) });
  }
});

test("logs is refused and reads nothing when the buddy lacks its grant", { tags: ["slow"], timeout: 60_000 }, async () => {
  await using root = await rootWithBuddies();
  const { run } = await buddyOf(root, []);
  const logId = loggedId(await run("echo kept"));

  expect(await run(`logs ${logId}; echo exit=$?`)).toMatchObject({
    stdout: `exit=${String(HOST_REFUSED_EXIT)}\n`,
    stderr: hostRefusalText("logs", { cause: "agent", refusal: "not-granted", action: HOST_COMMAND_ACTION.logs }),
  });
});
