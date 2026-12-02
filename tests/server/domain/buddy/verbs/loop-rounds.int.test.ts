// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A build on a wire whose backend runs the tool rounds itself (the Agent SDK), scripted at its external process with
// the frames the real runtime sends: the stops that end a build between steps are asked before every call and again
// after every round, so an ask, a run of failed checks, a lost standing and the workspace limit each refuse the calls
// after them, in the same batch or the next round. The runtime shows a hook's stop reason to no output, so the build's
// own result keeps the limit stop's estimate.

import { spawn } from "node:child_process";
import { mkdtemp, rm, watch, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, declaredCapabilitySchema } from "@orb/contracts/inference";
import type { BuddyBranchId } from "@orb/kit/ids";
import { estimateTokens } from "@orb/kit/tokens";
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
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { createSdkProcessSpawner } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { BUDDY_FAILED_CHECKS_MAX } from "#server/domain/buddy/contract/loop.ts";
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
}

/** A hatched buddy whose role is bound to an Agent SDK connection, the SDK's process scripted to run `rounds`. */
async function sdkBuddy(script: Omit<SdkRoundsScript, "usage">): Promise<SdkBuddy & AsyncDisposable> {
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
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: provider.execute,
      startJobs: false,
      logLevel: "error",
      secretBoxKey: SECRET_BOX_TEST_KEY,
      sdkSpawn: createSdkProcessSpawner(new URL("../../connection/verbs/sdk-rounds-child.ts", import.meta.url), [
        JSON.stringify({ ...script, usage: USAGE }),
        MODEL,
      ]),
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
  return { root, principal, caller, sessionId, [Symbol.asyncDispose]: () => stack.disposeAsync() };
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
