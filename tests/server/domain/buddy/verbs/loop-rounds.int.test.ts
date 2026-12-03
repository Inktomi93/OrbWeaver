// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A build on a wire whose backend runs the tool rounds itself (the Agent SDK), scripted at its external process with
// the frames the real runtime sends: the stops that end a build between steps are asked before every call and again
// after every round, so an ask, a run of failed checks, a lost standing and the workspace limit each refuse the calls
// after them, in the same batch or the next round. The step's own round ceiling is a gate stop too, so the turn ends
// before the runtime's own max-turns error can drop the rounds' record and spend. The runtime shows a hook's stop
// reason to no output, so the build's own result keeps the limit stop's estimate.

import { spawn } from "node:child_process";
import { mkdtemp, rm, watch, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, declaredCapabilitySchema } from "@orb/contracts/inference";
import type { BuddyBranchId } from "@orb/kit/ids";
import { estimateTokens } from "@orb/kit/tokens";
import { finiteReplies, nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { OwnedBuddyDb, ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { createSdkProcessSpawner } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { BUDDY_FAILED_CHECKS_MAX, BUDDY_ROUNDS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { selectBuild } from "#server/domain/buddy/persistence/builds.ts";
import type { SdkRoundsScript } from "../../connection/verbs/sdk-rounds-child.ts";
import { SDK_ROUNDS_HOLD_FILES, SDK_ROUNDS_STOPPED } from "../../connection/verbs/sdk-rounds-child.ts";
import { MODEL, SDK_TOKEN } from "../../connection/verbs/sdk-wire.fixtures.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild, runQueued } from "./build-run.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Round = SdkRoundsScript["rounds"][number];

const USAGE = { input: 300, output: 20 };
const bashArgs = z.object({ script: z.string() });
const AFTER = "echo after";
const bash = (script: string): Round[number] => ({ name: "bash", args: { script } });
const BROKEN = { name: "write", args: { path: "main.ts", content: "const count: number = 'many';\n" } } as const;

interface SdkBuddy {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly caller: Caller;
  readonly sessionId: BuddyBranchId;
  /** The model turns the stand-in was asked for: one per send, never two for one step. */
  readonly spawns: { count: number };
}

/** A hatched buddy whose role is bound to an Agent SDK connection, the SDK's process scripted to run `rounds`. */
async function sdkBuddy(script: Omit<SdkRoundsScript, "usage">, buddyDb?: OwnedBuddyDb["db"]): Promise<SdkBuddy & AsyncDisposable> {
  // The hatch judges its corpus model; no step reaches it, because the build runs on the SDK connection.
  using replies = finiteReplies("hatch", []);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const turn = createSdkProcessSpawner(new URL("../../connection/verbs/sdk-rounds-child.ts", import.meta.url), [
    JSON.stringify({ ...script, usage: USAGE }),
    MODEL,
  ]);
  const spawns = { count: 0 };
  const counted: typeof turn = (options) => {
    spawns.count += 1;
    return turn(options);
  };
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: provider.execute,
      startJobs: false,
      logLevel: "error",
      secretBoxKey: SECRET_BOX_TEST_KEY,
      sdkSpawn: counted,
      ...(buddyDb === undefined ? {} : { buddyDb }),
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
  const credential = await root.services.credentials.add({ principal, provider: "claude-sub", key: SDK_TOKEN });
  const connection = await root.services.connection.create({
    principal,
    providerId: "claude-sub",
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    allowBackground: true,
    // The window the fold used to only guess for this scripted id: stated here so the role's window rule holds, and 8192
    // so the rounds below still run in small-window mode.
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"], context: { window: 8192 }, tools: { parallel: false } } }),
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const sessionId = (await caller.buddy.startSession({ name: "rounds" })).id;
  const stack = construction.move();
  return { root, principal, caller, sessionId, spawns, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

/** Each stored call as its script (bash) or its tool name, and whether it answered an error. */
async function toolRuns(buddy: SdkBuddy): Promise<readonly (readonly [string, boolean])[]> {
  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  return transcript.flatMap((entry) =>
    entry.kind === "tool" ? [[entry.name === "bash" ? bashArgs.parse(JSON.parse(entry.arguments)).script : entry.name, entry.isError] as const] : [],
  );
}

async function stepReply(buddy: SdkBuddy): Promise<string> {
  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  return transcript.findLast((entry) => entry.kind === "assistant")?.text ?? "";
}

// The case's go file opens the stand-in's hold once the case has changed the host.
async function heldAfter(dir: string): Promise<void> {
  for await (const change of watch(dir)) {
    if (change.filename === SDK_ROUNDS_HOLD_FILES.ready) {
      return;
    }
  }
}

const SLOW = { tags: "slow", timeout: 120_000 } as const;

test("an ask holds the SDK's round, and the answer resumes the same build into its next round", SLOW, async () => {
  await using buddy = await sdkBuddy({ rounds: [[{ name: BUDDY_ASK_TOOL, args: { question: "Which bar?" } }], [bash(AFTER)]] });

  const { id } = await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "Rename my bar." });
  const ran = runQueued(buddy.root, buddy.principal, id);
  // The notice is raised once the ask is published, so waiting on it is what makes the answer land in the open ask.
  await expect
    .poll(async () => (await buddy.caller.notifications.list()).items.map((item) => item.payload.type), { timeout: 30_000 })
    .toStrictEqual(["buddy-needs-input"]);
  // The session waits on its user while the build still runs: the SDK stores the step only when its turn ends, so the
  // wait is read from the live run as well as the record.
  expect((await buddy.caller.buddy.listSessions()).map((listed) => listed.asking)).toStrictEqual([true]);
  expect((await buddy.caller.buddy.status()).activity).toBe("asking");

  // The answer resumes THAT build: the same workload row, and the runtime's next round runs inside it.
  expect((await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "The Lantern" })).id).toBe(id);
  expect(builtResult(await ran).end).toBe("replied");
  // The record keeps the batch's own order, and the ask is round 1's only call (D370 rules the await, never a reorder):
  // the question is answered, then round 2's echo runs and lands after it.
  expect(await toolRuns(buddy)).toStrictEqual([
    [BUDDY_ASK_TOOL, false],
    [AFTER, false],
  ]);
  expect(await stepReply(buddy)).toBe("ran 2 rounds");
});

test("an ask in a batch holds the calls after it until the answer lands", SLOW, async () => {
  await using buddy = await sdkBuddy({ rounds: [[{ name: BUDDY_ASK_TOOL, args: { question: "Which bar?" } }, bash(AFTER)]] });

  const { id } = await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "Rename my bar." });
  const ran = runQueued(buddy.root, buddy.principal, id);
  await expect
    .poll(async () => (await buddy.caller.notifications.list()).items.map((item) => item.payload.type), { timeout: 30_000 })
    .toStrictEqual(["buddy-needs-input"]);
  // The runtime runs a round's calls one at a time, so the echo waits behind the open question and has not run.
  expect(await toolRuns(buddy)).toStrictEqual([]);

  expect((await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "The Lantern" })).id).toBe(id);
  expect(builtResult(await ran).end).toBe("replied");
  // The ask lands where the model wrote it, then the call it held lands after it (D370 rules the await, never a reorder).
  expect(await toolRuns(buddy)).toStrictEqual([
    [BUDDY_ASK_TOOL, false],
    [AFTER, false],
  ]);
});

test("a run of failed checks ends the SDK's rounds and the build", SLOW, async () => {
  const failing = Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, (): Round => [bash("check")]);
  await using buddy = await sdkBuddy({ rounds: [[BROKEN], ...failing, [bash(AFTER)]] });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Count things." }));

  expect(result.end).toBe("failed-checks");
  // Positive control: every scripted check ran before the stop.
  expect(await toolRuns(buddy)).toStrictEqual([["write", false], ...failing.map(() => ["check", false])]);
});

test("a run of failed checks refuses the calls after it in its own batch", SLOW, async () => {
  const failing = Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => bash("check"));
  await using buddy = await sdkBuddy({ rounds: [[BROKEN, ...failing, bash(AFTER)]] });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Count things." }));

  expect(result).toMatchObject({ end: "failed-checks", failedCheck: { exitCode: 1 } });
  expect(await toolRuns(buddy)).toStrictEqual([["write", false], ...failing.map(() => ["check", false]), [AFTER, true]]);
});

test("a buddy switched off between rounds runs no further round", SLOW, async () => {
  const dir = await mkdtemp(join(tmpdir(), "sdk-rounds-"));
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(() => rm(dir, { recursive: true, force: true }));
  await using buddy = await sdkBuddy({ rounds: [[bash("echo before")], [bash(AFTER)]], hold: { afterCall: 1, dir } });
  const owner = await buddy.root.internalCallerFor(buddy.root.ownerId);

  const ready = heldAfter(dir);
  const built = runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi twice." });
  await ready;
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await writeFile(join(dir, SDK_ROUNDS_HOLD_FILES.go), "");
  expect((await built).status).toBe("failed");

  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  expect(await toolRuns(buddy)).toStrictEqual([["echo before", false]]);
});

test("a buddy switched off partway through a batch runs none of the batch's later calls", SLOW, async () => {
  const dir = await mkdtemp(join(tmpdir(), "sdk-rounds-"));
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(() => rm(dir, { recursive: true, force: true }));
  await using buddy = await sdkBuddy({ rounds: [[bash("echo before"), bash(AFTER)]], hold: { afterCall: 1, dir } });
  const owner = await buddy.root.internalCallerFor(buddy.root.ownerId);

  const ready = heldAfter(dir);
  const built = runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi twice." });
  await ready;
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await writeFile(join(dir, SDK_ROUNDS_HOLD_FILES.go), "");
  expect((await built).status).toBe("failed");

  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  expect(await toolRuns(buddy)).toStrictEqual([
    ["echo before", false],
    [AFTER, true],
  ]);
});

test(
  "the workspace limit refuses a call its step's estimate passes, the build's result keeps the estimate, and the ledger charges the reported usage",
  SLOW,
  async () => {
    await using buddy = await sdkBuddy({ rounds: [[bash("echo before")], [bash(AFTER)]] });
    // Any send passes this limit, so the step's first send already reaches it while nothing is charged yet.
    await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 1, usd: null } });

    const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi twice." }));

    expect(result.end).toBe("capped");
    expect(await toolRuns(buddy)).toStrictEqual([["echo before", true]]);
    expect(result.limitEstimate).toBeGreaterThan(1);
    expect(await stepReply(buddy)).toBe(`${SDK_ROUNDS_STOPPED}1`);
    expect(result.spend.tokens).toBe(USAGE.input + USAGE.output);
  },
);

test("the workspace limit refuses the calls after the one whose size passes it, in the same batch", SLOW, async () => {
  // The stand-in reads its script from argv, which caps one argument near 128 KiB.
  const content = "x".repeat(100_000);
  const limit = Math.floor(estimateTokens(content) / 2);
  await using buddy = await sdkBuddy({ rounds: [[{ name: "write", args: { path: "big.txt", content } }, bash(AFTER)]] });
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: limit, usd: null } });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Write it." }));

  expect(result.end).toBe("capped");
  // Positive control: the step's send alone fit, so the write ran; the echo after it was refused.
  expect(await toolRuns(buddy)).toStrictEqual([
    ["write", false],
    [AFTER, true],
  ]);
  expect(result.limitEstimate).toBeGreaterThan(limit);
  expect(result.spend.tokens).toBe(USAGE.input + USAGE.output);
});

test("the workspace limit weighs a call's result, so a big output refuses the call after it", SLOW, async () => {
  const dir = await mkdtemp(join(tmpdir(), "sdk-rounds-"));
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(() => rm(dir, { recursive: true, force: true }));
  // The printing call's script is a few characters, so the size it adds to the step is its result: the stored output,
  // clipped at the cap, is the whole of it. The echo after it is weighed beside that result and nothing else.
  await using buddy = await sdkBuddy({ rounds: [[bash("seq 1 20000"), bash(AFTER)]], hold: { afterCall: 1, dir } });

  const ready = heldAfter(dir);
  const built = runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Print a lot." });
  await ready;
  // The step stores nothing until its turn ends and the workspace has spent nothing yet, so the fill it reports now is
  // the one send its calls are weighed with. The limit holds that send twice and no more.
  const sending = present((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 2 * sending, usd: null } });
  await writeFile(join(dir, SDK_ROUNDS_HOLD_FILES.go), "");

  const result = builtResult(await built);

  expect(result.end).toBe("capped");
  // Positive control: the send alone fit, so the printing call ran; the echo after it was refused on the estimate that
  // call's own result added. An estimate that subtracts the result lets the echo run.
  expect(await toolRuns(buddy)).toStrictEqual([
    ["seq 1 20000", false],
    [AFTER, true],
  ]);
  // The refusal names the estimate that passed the limit — the step's send beside its next one — never the send less
  // that next. The number it states is past the limit the call passed, and a blank reason names none.
  const [refused] = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).flatMap((entry) =>
    entry.kind === "tool" && entry.isError ? [entry] : [],
  );
  const shown = Number(present(/about (\d+) estimated tokens this step would pass it/u.exec(present(refused).result)?.[1]));
  expect(shown).toBeGreaterThan(2 * sending);
});

test("a round's send is charged before the next round's calls, so the limit weighs the whole step", SLOW, async () => {
  const dir = await mkdtemp(join(tmpdir(), "sdk-rounds-"));
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(() => rm(dir, { recursive: true, force: true }));
  await using buddy = await sdkBuddy({ rounds: [[bash("echo tiny")], [bash(AFTER)]], hold: { afterCall: 1, dir } });

  const ready = heldAfter(dir);
  const built = runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi twice." });
  await ready;
  // Three sends' worth: the send this step made, the estimate that send leaves behind, and the call of the round
  // after it. The first round fits on its own; only charging its send before the next round refuses that round's call.
  const sending = present((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 3 * sending, usd: null } });
  await writeFile(join(dir, SDK_ROUNDS_HOLD_FILES.go), "");

  const result = builtResult(await built);

  expect(result.end).toBe("capped");
  expect(await toolRuns(buddy)).toStrictEqual([
    ["echo tiny", false],
    [AFTER, true],
  ]);
  // The premise both gates rest on: one round's call adds a token or two, well inside the send the limit covers.
  const first = present((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).find((entry) => entry.kind === "tool"));
  const carried = estimateTokens(first.arguments) + estimateTokens(first.result);
  expect(carried).toBeGreaterThan(0);
  expect(2 * sending + carried).toBeLessThanOrEqual(3 * sending);
});

test("an ask abandoned under the SDK wire ends asked from the live run, where the record holds no step", SLOW, async () => {
  using held = await freshBuddyDb();
  await using buddy = await sdkBuddy({ rounds: [[{ name: BUDDY_ASK_TOOL, args: { question: "Which bar?" } }]] }, held.db);

  const { id } = await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "Rename my bar." });
  const ran = runQueued(buddy.root, buddy.principal, id);
  await expect
    .poll(async () => (await buddy.caller.notifications.list()).items.map((item) => item.payload.type), { timeout: 30_000 })
    .toStrictEqual(["buddy-needs-input"]);
  expect((await buddy.caller.buddy.status()).activity).toBe("asking");

  await buddy.caller.workloads.cancel({ id });
  await ran;

  // The runtime stores a step only when its turn ends, and the cancel ended this one first, so the question never
  // reached the record. The live run names the abandonment; the record alone would read as a bare cancel.
  expect((await selectBuild(held.db, buddy.principal.userId, id))?.outcome).toBe("asked");
  expect(await toolRuns(buddy)).toStrictEqual([]);
});

test("a stream cut after the runtime ran its round is not retaken: the call's side effects ran once, in one send", SLOW, async () => {
  await using buddy = await sdkBuddy({ rounds: [[bash(AFTER)]], truncateAfterRound: 1 });
  const spawned = buddy.spawns.count;

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Echo." }));

  // The cut arrived with the round's call already run, so a retake would replay a finished call: the step ends
  // truncated on the one send it made.
  expect(result).toMatchObject({ end: "truncated", reply: "", steps: 0 });
  expect(buddy.spawns.count - spawned).toBe(1);
});

test("a read in one round is seen by the edit after it, before the step is stored", SLOW, async () => {
  // The runtime runs a round's calls itself and stores the step only when its turn ends, so the record holds neither
  // call when the edit asks what the model has seen. The step's live seen list is the carrier; a dropped push refuses
  // the edit as text the model was never shown, and the read after it prints the old text.
  await using buddy = await sdkBuddy({
    rounds: [[bash("printf 'MARKER' > f.txt; cat f.txt"), { name: "edit", args: { path: "f.txt", oldText: "MARKER", newText: "FIXED" } }], [bash("cat f.txt")]],
  });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Rename the marker." }));

  expect(result).toMatchObject({ end: "replied", reply: "ran 2 rounds" });
  expect(await toolRuns(buddy)).toStrictEqual([
    ["printf 'MARKER' > f.txt; cat f.txt", false],
    ["edit", false],
    ["cat f.txt", false],
  ]);
  const read = await buddy.root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: buddy.sessionId, script: "cat f.txt" });
  expect(read.kind === "finished" ? read.stdout : read.detail).toBe("FIXED");
});

test("an edit on a run's first call may not name text only the workspace holds", SLOW, async () => {
  // The run's live seen list starts empty and is cleared after every step, so only the first call of a run reads that
  // start. A file the host wrote directly was never shown to the model: the edit must be refused, whatever the file
  // holds. The file's sentence is the mutant sentinel, so a bare initializer cannot pass this as a real show.
  await using buddy = await sdkBuddy({ rounds: [[{ name: "edit", args: { path: "f.txt", oldText: "Stryker", newText: "Nobody" } }]] });
  const seed = await buddy.root.services.buddy.runWorkbench({
    principal: buddy.principal,
    sessionId: buddy.sessionId,
    script: "printf 'Stryker was here' > f.txt",
  });
  expect(seed.kind).toBe("finished");

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Rename it." }));

  expect(result.end).toBe("replied");
  expect(await toolRuns(buddy)).toStrictEqual([["edit", true]]);
  const read = await buddy.root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: buddy.sessionId, script: "cat f.txt" });
  expect(read.kind === "finished" ? read.stdout : read.detail).toBe("Stryker was here");
});

test("a step that keeps calling stops at its own round ceiling, and the rounds it ran are stored and charged", SLOW, async () => {
  // A model that never stops calling: the stand-in runs one round per assistant turn, asking the host's hooks after
  // each, until the host or the runtime's own ceiling stops it. Each round appends to a file the host workspace keeps,
  // so the count is the rounds that actually ran.
  await using buddy = await sdkBuddy({ rounds: [], untilMaxTurns: bash("echo round >> rounds.txt") });
  const spawned = buddy.spawns.count;

  const row = await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Keep going." });

  // The step's own round ceiling stops the turn through the runtime's gate — still a success frame — so the step it ran
  // is stored and charged, and the build ends at the named step limit rather than the runtime's own error.
  expect(row).toMatchObject({ status: "succeeded", poison: false });
  const result = builtResult(row);
  expect(result).toMatchObject({ end: "step-limit", steps: 1 });
  expect(result.spend.tokens).toBe(USAGE.input + USAGE.output);
  // One runtime turn was ever asked for.
  expect(buddy.spawns.count - spawned).toBe(1);
  // Every round the ceiling admitted is on the record, in the order it ran, with no error entry: the rounds the workspace
  // already holds are the rounds the record shows.
  const ran = await toolRuns(buddy);
  expect(ran).toHaveLength(BUDDY_ROUNDS_MAX);
  expect(nonEmpty(ran).every(([, isError]) => !isError)).toBe(true);
  // Positive control: the host workspace holds exactly the rounds the record names. The runtime's own ceiling (one turn
  // per admitted round plus the reply) would have admitted one round more before erroring.
  const counted = await buddy.root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: buddy.sessionId, script: "wc -l < rounds.txt" });
  expect(counted.kind === "finished" ? counted.stdout.trim() : counted.detail).toBe(String(BUDDY_ROUNDS_MAX));
});
