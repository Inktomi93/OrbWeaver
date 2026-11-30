// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A build on a wire whose backend runs the tool rounds itself (the Agent SDK), scripted at its external process: the
// stops that end a build between steps are asked again after every round, so an ask, a run of failed checks, a lost
// standing and the workspace limit each end the build before the round after them runs.

import { spawn } from "node:child_process";
import { mkdtemp, rm, watch, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, declaredCapabilitySchema } from "@orb/contracts/inference";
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
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { createSdkProcessSpawner } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { BUDDY_FAILED_CHECKS_MAX } from "#server/domain/buddy/contract/loop.ts";
import type { SdkRoundsScript } from "../../connection/verbs/sdk-rounds-child.ts";
import { SDK_ROUNDS_HOLD_FILES, SDK_ROUNDS_STOPPED } from "../../connection/verbs/sdk-rounds-child.ts";
import { MODEL, SDK_TOKEN } from "../../connection/verbs/sdk-wire.fixtures.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Round = SdkRoundsScript["rounds"][number];

const USAGE = { input: 300, output: 20 };
const bashArgs = z.object({ script: z.string() });
const AFTER = "echo after";
const bash = (script: string): Round[number] => ({ name: "bash", args: { script } });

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
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"], tools: { parallel: false } } }),
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const sessionId = (await caller.buddy.startSession({ name: "rounds" })).id;
  const stack = construction.move();
  return { root, principal, caller, sessionId, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

async function toolScripts(buddy: SdkBuddy): Promise<readonly string[]> {
  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  return transcript.flatMap((entry) =>
    entry.kind === "tool" ? [entry.name === "bash" ? bashArgs.parse(JSON.parse(entry.arguments)).script : entry.name] : [],
  );
}

async function stepReply(buddy: SdkBuddy): Promise<string> {
  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  return transcript.findLast((entry) => entry.kind === "assistant")?.text ?? "";
}

test("an ask ends the SDK's rounds where it is made, and the build waits on its user", { tags: ["slow"], timeout: 120_000 }, async () => {
  await using buddy = await sdkBuddy({ rounds: [[{ name: BUDDY_ASK_TOOL, args: { question: "Which bar?" } }], [bash(AFTER)]] });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Rename my bar." }));

  expect(result.end).toBe("replied");
  expect(await toolScripts(buddy)).toStrictEqual([BUDDY_ASK_TOOL]);
  expect(await stepReply(buddy)).toMatch(new RegExp(`^${SDK_ROUNDS_STOPPED}1: `, "u"));
});

test("a run of failed checks ends the SDK's rounds and the build", { tags: ["slow"], timeout: 120_000 }, async () => {
  const failing = Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, (): Round => [bash("check")]);
  await using buddy = await sdkBuddy({
    rounds: [[{ name: "write", args: { path: "main.ts", content: "const count: number = 'many';\n" } }], ...failing, [bash(AFTER)]],
  });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Count things." }));

  expect(result.end).toBe("failed-checks");
  // Positive control: every scripted check ran before the stop.
  expect(await toolScripts(buddy)).toStrictEqual(["write", ...failing.map(() => "check")]);
});

test("a buddy switched off between rounds runs no further round", { tags: ["slow"], timeout: 120_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "sdk-rounds-"));
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(() => rm(dir, { recursive: true, force: true }));
  await using buddy = await sdkBuddy({ rounds: [[bash("echo before")], [bash(AFTER)]], hold: { afterRound: 1, dir } });
  const owner = await buddy.root.internalCallerFor(buddy.root.ownerId);

  const ready = (async (): Promise<void> => {
    for await (const change of watch(dir)) {
      if (change.filename === SDK_ROUNDS_HOLD_FILES.ready) {
        return;
      }
    }
  })();
  const built = runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi twice." });
  await ready;
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await writeFile(join(dir, SDK_ROUNDS_HOLD_FILES.go), "");
  expect((await built).status).toBe("failed");

  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  expect(await toolScripts(buddy)).toStrictEqual(["echo before"]);
});

test("the workspace limit ends the SDK's rounds on the step's estimate, which the stop names, and charges the reported usage", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  await using buddy = await sdkBuddy({ rounds: [[bash("echo before")], [bash(AFTER)]] });
  // Any send passes this limit, so the first round's estimate reaches it while nothing is charged yet.
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 1, usd: null } });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi twice." }));

  expect(result.end).toBe("capped");
  expect(await toolScripts(buddy)).toStrictEqual(["echo before"]);
  expect(await stepReply(buddy)).toMatch(/estimated tokens/u);
  expect(result.spend.tokens).toBe(USAGE.input + USAGE.output);
});
