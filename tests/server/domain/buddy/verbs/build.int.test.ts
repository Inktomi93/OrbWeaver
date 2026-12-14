// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/workload-contributions.ts
// @subject packages/server/src/domain/workloads/substrate/authorize.ts
// @subject packages/server/src/infra/plugin-host/process-runtime.ts
// A buddy build (D364) through the composed root: `buddy.send` queues a `buddy-build` workload and the harness's
// one-shot driver runs it, with the model scripted at its HTTP edge. A build stops before the step that would cross its
// workspace's token limit and at its money limit, and a raised limit continues the same build; it stops after a run of
// failed checks, on a cancel and at the instance switch; the queue holds one active build per user, and different
// owners' builds run beside each other on the agent lane's two workers, a question held open included; a rerun after a
// restart continues the build it began; a cancel ends a build's open js guest
// through the plugin broker; and another user's build is invisible to an admin. The build's own trace is
// read here too: its steps, the reasoning each asked for, the compaction that cut the record and why, the command each
// ran, a refusal's code, and — with the wire capture on — the request and reply each step carried, keyed by the one ref
// both halves share, the turn's warnings, and its other runner events.

import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import type { BuddyStepRecord } from "@orb/contracts/buddy";
import { BUDDY_ASK_TOOL, BUDDY_REACTION_COOLDOWN_MS, buddyBashResultSchema } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, EFFORT_SPELLING, OPENROUTER_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { PLUGIN_CAPABILITY_ERROR_NAME } from "@orb/contracts/plugin";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import type { LogLevel } from "@orb/contracts/settings";
import type { WorkloadRowAnyKind } from "@orb/contracts/workloads";
import { BUDDY_BUILD_WORKLOAD_KIND, WORKLOAD_NOT_ADMISSIBLE } from "@orb/contracts/workloads";
import { buddyReactions, notifications, workloads } from "@orb/db";
import { toError } from "@orb/kit/error-message";
import type { BuddyBranchId, WorkloadId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { reclaimLocksOnBoot } from "@orb/server/entry/boot";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { OwnedBuddyDb, OwnedDb, ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createDbStatementHold,
  createServerHarness,
  freshBuddyDb,
  freshDb,
  guestRunner,
  installGuest,
  refuseWrites,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { bootGrantFor } from "@orb/testkit/node/helpers";
import { HOST_REFUSED_EXIT } from "@orb/workbench";
import { BUDDY_MESSAGES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_FAILED_CHECKS_MAX, failedChecksReason, LOOP_STEPS_MAX, unrunRefusal } from "#server/domain/buddy/contract/loop.ts";
import { selectBuild } from "#server/domain/buddy/persistence/builds.ts";
import { BUDDY_REACTION_FORMAT_NAME } from "#server/domain/buddy/substrate/index.ts";
import { COMPACTION_FORMAT } from "#server/domain/buddy/substrate/prompt.ts";
import { DEFAULT_BUDDY_IDLE_CEILING_MINUTES } from "#server/domain/settings/substrate/index.ts";
import { PLUGIN_INVOCATION_ENDED, PLUGIN_INVOCATION_ENDED_PARKED } from "#server/infra/plugin-host/process-protocol.ts";
import { createPluginProcessEdge, frameField } from "../../../infra/plugin-host/process-runtime.fixtures.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, compactionSummaryOf, runBuild, runQueued, startBuild } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type HarnessEnv = NonNullable<NonNullable<Parameters<typeof createServerHarness>[0]>["env"]>;
type PluginSpawn = NonNullable<NonNullable<Parameters<typeof createServerHarness>[0]>["pluginSpawn"]>;

const USAGE = { promptTokens: 100, completionTokens: 10 };
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;
// One idle poll period of the production worker's lane loops, and the real time one drive step gives the database work
// started by a timer advance (the shape the import lane's worker case uses).
const WORKER_POLL_MS = 2000;
const DRIVE_STEP_MS = 10;
const DRIVE_STEPS = 400;

/** Advance the production worker's poll timers until `settled` holds; false when it never does within the step budget. */
async function driveWorker(root: ServerTestHarness, settled: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < DRIVE_STEPS; attempt += 1) {
    if (await settled()) {
      return true;
    }
    root.timers.advance(WORKER_POLL_MS);
    await sleep(DRIVE_STEP_MS);
  }
  return await settled();
}

function step(calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = "", usage = USAGE): CorpusProviderCompletion {
  return { text, toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })), usage };
}
const bash = (script: string, usage = USAGE): CorpusProviderCompletion => step([{ name: "bash", args: { script } }], "", usage);
const done = (text: string, usage = USAGE): CorpusProviderCompletion => step([], text, usage);
// A build that fails its checks asks the familiar's own model for its line, answered on the forced tool or as JSON text.
const reacted = (line: string): CorpusProviderCompletion => step([{ name: BUDDY_REACTION_FORMAT_NAME, args: { line } }], JSON.stringify({ line }));
// The corpus connection declares no native structured output, so a compaction answers as its forced tool call.
const summarize = (nextStep: string): CorpusProviderCompletion => step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf(nextStep) }]);
// The provider's own 400 when the prompt is past the model's window, in Anthropic's words: the classifier reads the body
// for the context-overflow kind, the one refusal the loop can answer by sending less.
const tooLong = (): CorpusProviderCompletion => ({
  text: "",
  toolCalls: [],
  refusal: 400,
  refusalMessage: "prompt is too long: 208001 tokens > 200000 maximum",
});

interface Member {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly sessionId: BuddyBranchId;
}

interface BuildRoot extends AsyncDisposable {
  readonly root: ServerTestHarness;
  /** The hatched member a case builds as, with a session and a bound buddy role. */
  readonly member: Member;
  /** Another hatched member, bound the same way. */
  readonly another: () => Promise<Member>;
  readonly admin: Caller;
}

type Bind = (
  root: ServerTestHarness,
  principal: Principal,
) => Promise<{ readonly id: Parameters<ServerTestHarness["services"]["connection"]["get"]>[0]["connectionId"] }>;

const localModel: Bind = async (root, principal) =>
  await root.services.connection.create({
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

// A route that states reasoning at a level, and the wire field that spells one: a turn's ask reaches the provider
// instead of dying on a row with no reasoning control.
const reasoningModel: Bind = async (root, principal) =>
  await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: false },
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { effort: EFFORT_SPELLING.reasoningEffort } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { effort: EFFORT_SPELLING.reasoningEffort } },
      ],
    },
  });

// What a case may swap in under the root: the buddy database a case reads back, the plugin process edge, and the wire
// capture seam a case reads a build's provider requests through.
interface RootSeams {
  readonly db?: OwnedDb["db"];
  readonly buddyDb?: OwnedBuddyDb["db"];
  readonly pluginSpawn?: PluginSpawn;
  readonly wireCapture?: boolean;
  /** A case that reads the operator log raises the level from the test posture's `silent`. */
  readonly logLevel?: LogLevel;
  /** A case that watches the production queue driver's own lanes runs with the harness's jobs, never the one-shot door. */
  readonly startJobs?: boolean;
}

async function buildRoot(providerFetch: typeof fetch, bind: Bind = localModel, env: HarnessEnv = {}, seams: RootSeams = {}): Promise<BuildRoot> {
  const { db, buddyDb, pluginSpawn = spawn, wireCapture, logLevel, startJobs = false } = seams;
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      pluginSpawn,
      providerFetch,
      startJobs,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      env,
      ...(db === undefined ? {} : { db }),
      ...(buddyDb === undefined ? {} : { buddyDb }),
      ...(wireCapture === undefined ? {} : { wireCapture }),
      ...(logLevel === undefined ? {} : { logLevel }),
    }),
  );
  const admin = await root.internalCallerFor(root.ownerId);
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const another = async (): Promise<Member> => {
    const user = await root.actor();
    const caller = await root.internalCallerFor(user.id);
    const principal = await root.principalFor(user.id);
    await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
    await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: (await bind(root, principal)).id });
    return { principal, caller, sessionId: (await caller.buddy.startSession({ name: "build" })).id };
  };
  const member = await another();
  const stack = construction.move();
  return { root, member, another, admin, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

function corpus(
  replies: { readonly take: () => CorpusProviderCompletion },
  baseUrl?: string,
  sent?: string[],
): ReturnType<typeof createCorpusProviderExecution> {
  return createCorpusProviderExecution({
    ...(baseUrl === undefined ? {} : { baseUrl }),
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent?.push(body);
      return replies.take();
    },
  });
}

async function kindsOf(member: Member): Promise<readonly string[]> {
  return (await member.caller.buddy.transcript({ sessionId: member.sessionId })).map((entry) => entry.kind);
}

test("a build stops before the step that would cross its workspace's token limit, and raising the limit continues that same build", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("token-limit", [bash("echo one"), bash("echo two"), bash("echo three"), done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  await expect(member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 3 * STEP_TOKENS - 1, usd: null } })).resolves.toBeNull();

  // Two steps spend below the limit, and a third would cross it, so the second step's call, whose result only a third
  // step could send, is refused, and the build stops on the step's reported usage as its estimate.
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Count." });
  const capped = builtResult(await runQueued(root, member.principal, id));
  expect(capped).toStrictEqual({
    end: "capped",
    reply: "",
    steps: 2,
    spend: { tokens: 2 * STEP_TOKENS, costUsd: null },
    failedCheck: null,
    limitEstimate: STEP_TOKENS,
  });
  await expect(member.caller.buddy.budget({ sessionId: member.sessionId })).resolves.toMatchObject({
    workspace: { sessionId: member.sessionId, limit: { tokens: 3 * STEP_TOKENS - 1, usd: null }, spent: { tokens: 2 * STEP_TOKENS, usd: null } },
  });

  // A limit still short of the next step continues nothing.
  await expect(member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 2 * STEP_TOKENS, usd: null } })).resolves.toBeNull();
  const raised = await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 10 * STEP_TOKENS, usd: null } });
  const continued = builtResult(await runQueued(root, member.principal, present(raised).id));
  // The same build carries on from its next step: its steps and spend run on from where it stopped, with no new message.
  expect(continued).toStrictEqual({
    end: "replied",
    reply: "Done.",
    steps: 4,
    spend: { tokens: 4 * STEP_TOKENS, costUsd: null },
    failedCheck: null,
    limitEstimate: null,
  });
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant", "tool", "assistant", "tool", "assistant", "tool", "assistant"]);
  expect((await member.caller.buddy.budget({ sessionId: member.sessionId })).build?.workloadId).toBe(id);
});

test("a connection that reported no usage sends under a token limit until the limit itself is reached", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A reply the connection counted nothing for: no usage line, so the record holds no spend to weigh a send against.
  const reportless = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
    text,
    toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  });
  using replies = finiteReplies("reportless", [reportless([{ name: "bash", args: { script: "echo one" } }]), reportless([], "Done.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  await expect(member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 1, usd: null } })).resolves.toBeNull();

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Count." }));

  // Nothing reported a prompt yet, so the send's estimate is unknown spend, never a spend that passes the limit: the
  // workspace's own count decides, and the build runs both steps.
  expect(result).toStrictEqual({
    end: "replied",
    reply: "Done.",
    steps: 2,
    spend: { tokens: 0, costUsd: null },
    failedCheck: null,
    limitEstimate: null,
  });
});

test("a step the model stopped for its output cap after a complete call goes on, and the call runs", { tags: ["slow"], timeout: 120_000 }, async () => {
  // The cap ran out with the call already whole: a step that called anything continues, so only a stepless reply is the
  // named cut.
  const cappedCall: CorpusProviderCompletion = {
    text: "",
    toolCalls: [{ name: "bash", argumentsJson: JSON.stringify({ script: "echo one" }) }],
    usage: USAGE,
    finishReason: "length",
  };
  using replies = finiteReplies("cap-with-call", [cappedCall, done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Echo." }));

  expect(result).toMatchObject({ end: "replied", reply: "Done.", steps: 2 });
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant", "tool", "assistant"]);
});

test("on a metered service the money limit stops a build, and each priced step is charged to the spend ledger", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const priced = { ...USAGE, costUsd: 0.25 };
  using replies = finiteReplies("money-cap", [bash("echo one", priced), bash("echo two", priced), bash("echo three", priced)]);
  const hosted = builtinProvider(OPENROUTER_PROVIDER_ID)?.baseUrl ?? "";
  await using build = await buildRoot(corpus(replies, hosted).execute, async (harness, principal) => {
    const credential = await harness.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "controlled-buddy-key" });
    return await harness.services.connection.create({
      principal,
      providerId: OPENROUTER_PROVIDER_ID,
      credentialId: credential.id,
      baseUrl: null,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } } },
    });
  });
  const { root, member } = build;

  await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: null, usd: 0.6 } });
  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Count." }));

  expect(result).toMatchObject({ end: "capped", steps: 3, spend: { tokens: 3 * STEP_TOKENS, costUsd: 0.75 } });
  expect((await member.caller.stats.overview())?.costUsd).toBe(0.75);
});

test("a build stops after a run of failed checks and shows the checker's own output", { tags: ["slow"], timeout: 180_000 }, async () => {
  using replies = finiteReplies("failed-checks", [
    step([{ name: "write", args: { path: "main.ts", content: 'const count: number = "three";\nexport { count };\n' } }]),
    ...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => bash("check")),
    reacted("Oh no."),
  ]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Build it." }));

  expect(result).toMatchObject({ end: "failed-checks", steps: 1 + BUDDY_FAILED_CHECKS_MAX, failedCheck: { exitCode: 1 } });
  expect(result.failedCheck?.output).toContain("main.ts");
  expect(result.failedCheck?.output).toMatch(/not assignable to type 'number'/u);
});

// The model never answers with a reply: every step calls `write` again, so nothing the model does can end this build —
// only the ceiling can. The reply plan holds one call per step the ceiling allows plus the familiar's own line about
// the end, so `finiteReplies` fails the case if a step runs past the ceiling or if one of the plan's replies is unused.
const stillWriting = (): CorpusProviderCompletion => step([{ name: "write", args: { path: "notes.md", content: "still going" } }]);

test("a model that never stops calling a tool ends at the step ceiling, and the record holds exactly the ceiling's steps", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  using replies = finiteReplies("step-ceiling", [...Array.from({ length: LOOP_STEPS_MAX }, stillWriting), reacted("That was all the steps I had.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const row = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Keep writing." });

  // The ceiling's stop is a clean end, never an error: the row succeeded, and its result names the step limit with the
  // count the loop reached.
  expect(row).toMatchObject({ status: "succeeded", poison: false });
  expect(builtResult(row)).toStrictEqual({
    end: "step-limit",
    reply: "",
    steps: LOOP_STEPS_MAX,
    spend: { tokens: LOOP_STEPS_MAX * STEP_TOKENS, costUsd: null },
    failedCheck: null,
    limitEstimate: null,
  });

  // The record holds exactly the ceiling's steps: the user's message, then per step the assistant entry and the one tool
  // entry its call wrote. The last entry answers a call the ceiling cut the build off after, so the model was still
  // asking to work when the loop stopped — the ceiling, not the model, is what ended it.
  const transcript = await member.caller.buddy.transcript({ sessionId: member.sessionId });
  expect(transcript.map((entry) => entry.kind)).toStrictEqual(["user", ...Array.from({ length: LOOP_STEPS_MAX }, () => ["assistant", "tool"]).flat()]);
  const last = present(transcript.at(-1));
  expect(last).toMatchObject({ kind: "tool", name: "write", isError: false });
  expect(JSON.parse(last.kind === "tool" ? last.arguments : "null")).toStrictEqual({ path: "notes.md", content: "still going" });

  // What the person is told through the doors the Den reads: the build's end notice in their own inbox, and a rail that
  // reads idle again — not working, and not failed.
  expect((await member.caller.notifications.list()).items.map((item) => item.payload)).toStrictEqual([
    { type: "buddy-step-limit", recipientUserId: member.principal.userId, sessionId: member.sessionId },
  ]);
  await expect(member.caller.buddy.status()).resolves.toMatchObject({ activity: "idle" });
});

test("a probe run's compile refusal is no failed check, so the build goes on", { tags: ["slow"], timeout: 180_000 }, async () => {
  // The live case: a model exploring its own registration schema writes deliberately invalid source and runs it, and the
  // refusal, printed by `run`, struck the build out though the entry had just passed its check. A `run` is a dev trial,
  // so its compile is no failed round; the model still reads every refusal, and `check` and `build` are the only two
  // commands whose compile counts (D364).
  const passing = 'const host = orb.host(1);\nhost.log.info("ready");\n';
  const probe = 'const host = orb.host(1);\nhost.ui.register({ id: "probe", anchor: "nowhere", title: "Probe", tier: "static" });\n';
  using replies = finiteReplies("probe-run", [
    step([{ name: "write", args: { path: "main.ts", content: passing } }]),
    bash("check"),
    step([{ name: "write", args: { path: "main.ts", content: probe } }]),
    ...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => bash("run")),
    done("Probed the schema, then stopped."),
  ]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Build it." }));

  expect(result).toMatchObject({ end: "replied", reply: "Probed the schema, then stopped.", failedCheck: null, steps: 7 });
  const bashCalls = (await member.caller.buddy.transcript({ sessionId: member.sessionId })).flatMap((entry) =>
    entry.kind === "tool" && entry.name === "bash" ? [entry] : [],
  );
  // Positive control: the check passed and is the record's only check; each of the three probes compiled red and its
  // answer named the refusal, so the model read what it probed for and the host counted none of it.
  expect(bashCalls.filter((call) => call.checks.length > 0).map((call) => call.checks[0]?.exitCode)).toStrictEqual([0]);
  const answers = bashCalls.slice(1).map((call) => buddyBashResultSchema.parse(JSON.parse(call.result)));
  expect(answers.map((answer) => answer.exitCode)).toStrictEqual(Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => 1));
  // The model reads every refusal: the first in full, and the repeats by the output log's pointer, which stands in for
  // identical text the host has already shown once.
  expect(answers[0]?.stderr).toContain("ui.register definition is refused");
  expect(nonEmpty(answers.slice(1)).every((answer) => answer.stdout.includes("[full output: logs "))).toBe(true);
});

test("on a wire that hands its calls back, a run of failed checks refuses the step's calls after it", { tags: ["slow"], timeout: 180_000 }, async () => {
  const after = "echo after";
  using replies = finiteReplies("failed-checks-batch", [
    step([{ name: "write", args: { path: "main.ts", content: 'const count: number = "three";\nexport { count };\n' } }]),
    step([...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => ({ name: "bash", args: { script: "check" } })), { name: "bash", args: { script: after } }]),
    reacted("Oh no."),
  ]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Build it." }));

  expect(result).toMatchObject({ end: "failed-checks", steps: 2, failedCheck: { exitCode: 1 } });
  const calls = (await member.caller.buddy.transcript({ sessionId: member.sessionId })).flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
  // Positive control: every check ran and was stored; the echo, which cannot fail when it runs, was refused.
  expect(calls.map((entry) => entry.isError)).toStrictEqual([false, ...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => false), true]);
  const refusedCall = present(calls.find((entry) => entry.isError));
  expect(JSON.parse(refusedCall.arguments)).toStrictEqual({ script: after });
  // The refused call answers with the stop that turned it away, and it ran nothing: no command, no check and no shown
  // text belong to a call the gate refused.
  expect(refusedCall).toMatchObject({
    result: JSON.stringify({ error: unrunRefusal(failedChecksReason()) }),
    seen: [],
    asked: [],
    ran: [],
    checks: [],
  });
});

test("a second build while one is active is refused by name, for any of the user's sessions, while another user's is queued", async () => {
  using replies = finiteReplies("one-active", []);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  const other = await member.caller.buddy.startSession({ name: "other" });

  await member.caller.buddy.send({ sessionId: member.sessionId, text: "First." });
  for (const sessionId of [member.sessionId, other.id]) {
    await expect(member.caller.buddy.send({ sessionId, text: "Second." })).rejects.toMatchObject({
      code: "CONFLICT",
      message: BUDDY_MESSAGES.building,
    });
  }
  const someone = await build.another();
  await expect(someone.caller.buddy.send({ sessionId: someone.sessionId, text: "Mine." })).resolves.toMatchObject({ id: expect.any(String) });
  const owners = (await root.services.workloads.list({ caller: null, kind: BUDDY_BUILD_WORKLOAD_KIND })).map((row) => row.ownerId);
  expect(new Set(owners)).toStrictEqual(new Set([member.principal.userId, someone.principal.userId]));
  expect(owners).toHaveLength(2);
});

test("another owner's build runs while the first waits on its question, and the same owner's second build is refused", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  using replies = finiteReplies("two-owners", [
    step([{ name: BUDDY_ASK_TOOL, args: { question: "Which bar?" } }]),
    step([{ name: BUDDY_ASK_TOOL, args: { question: "Which city?" } }]),
    bash("echo first"),
    done("First."),
    bash("echo second"),
    done("Second."),
  ]);
  // The real queue driver, with the harness's timers, so the case reads what the production lanes do.
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { startJobs: true });
  const { root, member } = build;
  const someone = await build.another();
  // A landing speaks its own model line; this case reads the lanes' work, so neither owner speaks reactions and every
  // scripted reply belongs to a build step.
  for (const who of [member, someone]) {
    await who.caller.settings.updateUserSettingsSection({ section: "buddy", patch: { reactions: false } });
  }
  const asking = async (who: Member): Promise<boolean> => (await who.caller.buddy.status()).activity === "asking";
  const statusOf = async (who: Member, id: WorkloadId): Promise<string> => (await root.services.workloads.get({ caller: who.principal, id })).status;

  // The agent lane claims the first owner's build and parks it on its question.
  const first = await member.caller.buddy.send({ sessionId: member.sessionId, text: "First." });
  expect(await driveWorker(root, () => asking(member))).toBe(true);

  // The second owner's build is claimed and reaches its own question while the first still holds its own: the kind no
  // longer excludes itself, and the agent lane runs a second worker.
  const second = await someone.caller.buddy.send({ sessionId: someone.sessionId, text: "Second." });
  expect(await driveWorker(root, () => asking(someone))).toBe(true);
  // Positive control: the first build has not finished, so the claim above was work run beside it.
  expect(await asking(member)).toBe(true);

  // The same owner's second build is still refused by the singular admission lock, never queued behind their own.
  // (A text on the asking session would answer its question, so the second build is asked for from another session.)
  const elsewhere = await member.caller.buddy.startSession({ name: "elsewhere" });
  await expect(member.caller.buddy.send({ sessionId: elsewhere.id, text: "One more." })).rejects.toMatchObject({
    code: "CONFLICT",
    message: BUDDY_MESSAGES.building,
  });

  // Each answer resumes its own build, and both land.
  await member.caller.buddy.send({ sessionId: member.sessionId, text: "The Lantern" });
  expect(await driveWorker(root, async () => (await statusOf(member, first.id)) === "succeeded")).toBe(true);
  await someone.caller.buddy.send({ sessionId: someone.sessionId, text: "The Spire" });
  expect(await driveWorker(root, async () => (await statusOf(someone, second.id)) === "succeeded")).toBe(true);
  expect(builtResult(await root.services.workloads.get({ caller: member.principal, id: first.id }))).toMatchObject({ end: "replied", reply: "First." });
  expect(builtResult(await root.services.workloads.get({ caller: someone.principal, id: second.id }))).toMatchObject({ end: "replied", reply: "Second." });
});

test("a restore is refused while a build runs in the session, and goes through once the build ends", { tags: ["slow"], timeout: 120_000 }, async () => {
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  using replies = finiteReplies("restore-while-building", [done("Held.")]);
  const provider = corpus(replies);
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
  await using build = await buildRoot(edge);
  const { root, member } = build;
  await root.services.buddy.runWorkbench({ principal: member.principal, sessionId: member.sessionId, script: "printf 'kept\\n' > a.txt" });
  const [head, start] = (await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries;
  const restoreStart = (): ReturnType<typeof member.caller.buddy.restoreSnapshot> =>
    member.caller.buddy.restoreSnapshot({ sessionId: member.sessionId, snapshotId: present(start).id });

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Hold." });
  const running = runQueued(root, member.principal, id);
  await entered.promise;
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  const refused = await restoreStart().then(
    () => null,
    (error: unknown) => error,
  );
  gate.resolve();
  expect(refused).toMatchObject({ code: "CONFLICT", message: BUDDY_MESSAGES.building });
  await running;
  expect((await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries[0]?.id).toBe(present(head).id);

  // The build ended, so the same restore goes through as the session's new head.
  const { snapshotId } = await restoreStart();
  expect((await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries[0]).toMatchObject({ id: snapshotId, kind: "restore" });
});

test("a restore whose write waits behind a build that starts and commits first is refused, and the build's snapshot stays on the head", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("restore-races-build", [bash("printf 'built\\n' > b.txt"), done("Built.")]);
  // The restore's snapshot write is held at the buddy database, after its live-run check passed and before it moves the head.
  const hold = createDbStatementHold();
  using buddyDb = await freshBuddyDb(hold.wrap);
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { buddyDb: buddyDb.db });
  const { root, member } = build;
  await root.services.buddy.runWorkbench({ principal: member.principal, sessionId: member.sessionId, script: "printf 'kept\\n' > a.txt" });
  const before = (await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries;
  const [head, start] = before;
  const restoreStart = (): ReturnType<typeof member.caller.buddy.restoreSnapshot> =>
    member.caller.buddy.restoreSnapshot({ sessionId: member.sessionId, snapshotId: present(start).id });

  const gate = hold.hold(/^insert into "buddy_snapshots"/u);
  const restoring = restoreStart().then(
    () => null,
    (error: unknown) => error,
  );
  await gate.reached;
  gate.disarm();
  builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Build." }));
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  gate.release();
  const refused = await restoring;

  expect(refused).toMatchObject({ code: "CONFLICT", message: BUDDY_MESSAGES.building });
  const after = (await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries;
  // The build's snapshot is the head, on the snapshot it began from, and the refused restore wrote none.
  expect(after.map((entry) => entry.kind)).not.toContain("restore");
  expect(after).toHaveLength(before.length + 1);
  expect(after[1]?.id).toBe(present(head).id);
  expect((await member.caller.buddy.sessionFiles({ sessionId: member.sessionId })).map((file) => file.path)).toEqual(["a.txt", "b.txt"]);

  // The same restore, made once the build has ended, goes through on top of the build's snapshot.
  const { snapshotId } = await restoreStart();
  expect((await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries[0]).toMatchObject({
    id: snapshotId,
    kind: "restore",
    parentId: after[0]?.id,
  });
});

test("a restore that finds a build live after its reads is refused, and the build keeps the head", { tags: ["slow"], timeout: 120_000 }, async () => {
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  using replies = finiteReplies("restore-meets-live-build", [bash("printf 'built\\n' > b.txt"), done("Built.")]);
  const provider = corpus(replies);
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
  // The restore's last read before its write is held at the buddy database, while a build starts beside it.
  const hold = createDbStatementHold();
  using buddyDb = await freshBuddyDb(hold.wrap);
  await using build = await buildRoot(edge, localModel, {}, { buddyDb: buddyDb.db });
  const { root, member } = build;
  await root.services.buddy.runWorkbench({ principal: member.principal, sessionId: member.sessionId, script: "printf 'kept\\n' > a.txt" });
  const before = (await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries;
  const [, start] = before;

  const read = hold.hold(/^select "id", "parent_id", "created_at", "kind"/u);
  const restoring = member.caller.buddy.restoreSnapshot({ sessionId: member.sessionId, snapshotId: present(start).id }).then(
    () => null,
    (error: unknown) => error,
  );
  await read.reached;
  read.disarm();
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Build." });
  const running = runQueued(root, member.principal, id);
  await entered.promise;
  read.release();
  const refused = await restoring;
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  gate.resolve();
  const built = await running;

  expect(refused).toMatchObject({ code: "CONFLICT", message: BUDDY_MESSAGES.building });
  expect(builtResult(built)).toMatchObject({ reply: "Built." });
  const after = (await member.caller.buddy.sessionHistory({ sessionId: member.sessionId })).entries;
  expect(after.map((entry) => entry.kind)).not.toContain("restore");
  expect(after).toHaveLength(before.length + 1);
  expect((await member.caller.buddy.sessionFiles({ sessionId: member.sessionId })).map((file) => file.path)).toEqual(["a.txt", "b.txt"]);
});

test("a delete of a session whose build is live is refused, and the build's commit still lands on its branch", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("delete-meets-live-build", [bash("printf 'built\\n' > b.txt"), done("Built.")]);
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const provider = corpus(replies);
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
  await using build = await buildRoot(edge);
  const { root, member } = build;
  const someone = await build.another();

  const { ran } = await startBuild(root, member.principal, { sessionId: member.sessionId, text: "Build." });
  await entered.promise;
  // Another user cannot tell a live build from an idle session: the branch is not theirs, so it reads as absent.
  const foreign = someone.caller.buddy.deleteSession({ sessionId: member.sessionId }).then(
    () => null,
    (error: unknown) => error,
  );
  // The run is live with its first request in flight: the branch may not be taken out from under it.
  const deleting = member.caller.buddy.deleteSession({ sessionId: member.sessionId }).then(
    () => null,
    (error: unknown) => error,
  );
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  gate.resolve();
  expect(await foreign).toMatchObject({ code: "NOT_FOUND" });
  expect(await deleting).toMatchObject({ code: "CONFLICT", message: BUDDY_MESSAGES.building });
  expect(builtResult(await ran)).toMatchObject({ reply: "Built." });

  // The build's closing commit landed on its branch, and the session still reads.
  expect((await member.caller.buddy.sessionFiles({ sessionId: member.sessionId })).map((file) => file.path)).toEqual(["b.txt"]);
  // Positive control: the same delete goes through once the build has ended.
  await expect(member.caller.buddy.deleteSession({ sessionId: member.sessionId })).resolves.toBeUndefined();
});

test("a cancel stops a running build in its turn, and the step it cut off leaves no entry", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("cancel", []);
  const provider = corpus(replies);
  let cancel: (() => Promise<unknown>) | undefined;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions") && cancel !== undefined) {
      await cancel();
      // The cancel aborted this request's signal at once, so the turn ends here.
      request.signal.throwIfAborted();
    }
    return await provider.execute(request);
  };
  await using build = await buildRoot(edge);
  const { root, member } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  cancel = (): Promise<unknown> => member.caller.workloads.cancel({ id });

  expect(await runQueued(root, member.principal, id)).toMatchObject({ status: "cancelled" });
  expect(await kindsOf(member)).toStrictEqual(["user"]);
});

// A `js` guest that logs, then waits on a promise that never settles: only its run's cancel or its own wall ends it.
const HUNG_GUEST = '(async () => { console.log("started"); await new Promise(() => {}); })()';

test("a cancel during a build's js run reaches its guest through the plugin broker, which ends the guest at once", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("js-cancel", [bash(`printf '%s' '${HUNG_GUEST}' | js`)]);
  const edge = createPluginProcessEdge();
  // The suite's posture silences the logger; this case reads the stop line, so it asks for info.
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { pluginSpawn: edge.spawn, logLevel: "info" });
  const { root, member } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  const command = edge.nextSent((message) => frameField(message, "kind") === "command" && frameField(message, "operation") === "snippet");
  const running = runQueued(root, member.principal, id);

  // The guest's command has gone to the broker, so the cancel finds the run's js command open.
  const commandId = frameField(await command, "id");
  using answer = edge.holdNext((message) => frameField(message, "kind") === "response" && frameField(message, "id") === commandId);
  const withdrawn = edge.nextSent((message) => frameField(message, "kind") === "cancel-command" && frameField(message, "commandId") === commandId);
  await member.caller.workloads.cancel({ id });

  expect(await running).toMatchObject({ status: "cancelled" });
  await withdrawn;
  // A cancel is the caller's own act: the stop is logged at info, never in the stopped run's warn line.
  const stopLines = root.observability.logLines(100).filter((line) => line.includes("buddy: a workbench run"));
  expect(stopLines.some((line) => line.includes("was cancelled") && line.includes(member.sessionId))).toBe(true);
  expect(nonEmpty(stopLines).some((line) => line.includes("workbench run stopped") && line.includes(member.sessionId))).toBe(false);
  // The guest ran, and the broker ended it at the cancel rather than at its own wall. A js guest holds no host call open,
  // so the end is the parked one.
  expect(frameField(await answer.reached, "value")).toStrictEqual({
    logLines: ["[info] started"],
    error: PLUGIN_INVOCATION_ENDED_PARKED,
    errorKind: "runtime",
    errorName: PLUGIN_INVOCATION_ENDED,
  });
  // The child's own ending is the step's frame, not a refusal, and a run that never finished writes no command row.
  const trace = await build.admin.buddy.trace({ workloadId: id });
  const [first] = [present(trace.steps[0])];
  expect(first.frames).toStrictEqual([
    { kind: "frame", at: expect.any(Number), step: { runId: id, step: 1 }, frame: "cancelled", detail: "the run was cancelled" },
  ]);
  expect(first.commands).toStrictEqual([]);
});

test("a host command that throws is logged as a fault and refused to the script, not crashed", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const fault = "the build log read is refused";
  const logId = createIdSource().typeId(ID_PREFIX.buddyBuildLog);
  using replies = finiteReplies("host-fault", [bash(`logs ${logId}`), done("Carried on.")]);
  // The buddy database refuses the `logs` read: the host command throws, which must reach the log and the script.
  using failing = await freshBuddyDb((client) => {
    let fired = false;
    return {
      get closed(): boolean {
        return client.closed;
      },
      execute: async (statement) => {
        const args = typeof statement === "string" ? [] : (statement.args ?? []);
        if (!fired && args.some((arg) => arg === logId)) {
          fired = true;
          throw new Error(fault);
        }
        return await client.execute(statement);
      },
      batch: (statements) => client.batch(statements),
      migrate: (statements) => client.migrate(statements),
      close: (): void => {
        client.close();
      },
    };
  });
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { buddyDb: failing.db, logLevel: "error" });
  const { root, member } = build;

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  // The script read a host-fault refusal and stopped; the fault did not end the run, so the next turn replied.
  expect(builtResult(await runQueued(root, member.principal, id))).toMatchObject({ end: "replied", steps: 2 });
  const transcript = await member.caller.buddy.transcript({ sessionId: member.sessionId });
  const tool = present(transcript.find((entry) => entry.kind === "tool"));
  expect(tool).toMatchObject({ name: "bash" });
  expect(tool.result).toContain("the command failed on the host");
  expect(tool.result).toContain(`"exitCode":${String(HOST_REFUSED_EXIT)}`);
  // The fault is on the operator log with the session it belongs to, and the trace keeps the refusal it answered.
  const logs = root.observability.logLines(100);
  expect(logs.some((line) => line.includes("a workbench host command failed") && line.includes(fault) && line.includes(member.sessionId))).toBe(true);
  const trace = await build.admin.buddy.trace({ workloadId: id });
  const first = present(trace.steps[0]);
  expect(first.refusals).toStrictEqual([
    {
      kind: "refusal",
      at: expect.any(Number),
      step: { runId: id, step: 1 },
      code: "host-fault",
      command: "logs",
      detail: "logs: refused: the command failed on the host; do not retry it; tell your user\n",
    },
  ]);
});

test("a call whose answer a killed run never stored resumes as unknown, never as one that did not run", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("interrupted", [bash("echo hi"), done("Carried on.")]);
  // The buddy database rejects the call's answer write: the step's row is committed and its answer never is, the record
  // a process killed between the two leaves behind.
  using dying = await freshBuddyDb((client) => {
    let fired = false;
    return {
      get closed(): boolean {
        return client.closed;
      },
      execute: async (statement) => {
        const answer = typeof statement !== "string" && (statement.args ?? []).some((arg) => typeof arg === "string" && arg.includes('"kind":"tool"'));
        if (answer && !fired) {
          fired = true;
          throw new Error("the process died before the call's answer was stored");
        }
        return await client.execute(statement);
      },
      batch: (statements) => client.batch(statements),
      migrate: (statements) => client.migrate(statements),
      close: (): void => {
        client.close();
      },
    };
  });
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { buddyDb: dying.db });
  const { root, member } = build;

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  expect(await runQueued(root, member.principal, id)).toMatchObject({ status: "failed" });
  // The step's row is stored and its call's answer never is: the record says the call was made, not how it went.
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant"]);

  // The next build answers the open call before it sends, with the unknown word: the command may have done its work.
  const { id: next } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Carry on." });
  expect(await runQueued(root, member.principal, next)).toMatchObject({ status: "succeeded" });
  const transcript = await member.caller.buddy.transcript({ sessionId: member.sessionId });
  const tool = present(transcript.find((entry) => entry.kind === "tool"));
  expect(tool).toMatchObject({ isError: true, name: "bash" });
  expect(tool.result).toContain("may have run");
  expect(tool.result).not.toContain("did not run");
});

test("a thrown build whose end notice also fails keeps its own error and logs the notice fault", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const noticeFailure = "the notice write is refused";
  using replies = finiteReplies("failed-notice", [bash("echo hi"), done("Done.")]);
  // The buddy database rejects the call's write, so the step throws and the build reaches its failure path.
  using dying = await freshBuddyDb((client) => {
    let fired = false;
    return {
      get closed(): boolean {
        return client.closed;
      },
      execute: async (statement) => {
        const answer = typeof statement !== "string" && (statement.args ?? []).some((arg) => typeof arg === "string" && arg.includes('"kind":"tool"'));
        if (answer && !fired) {
          fired = true;
          throw new Error("the buddy database refused the build's call write");
        }
        return await client.execute(statement);
      },
      batch: (statements) => client.batch(statements),
      migrate: (statements) => client.migrate(statements),
      close: (): void => {
        client.close();
      },
    };
  });
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { buddyDb: dying.db, logLevel: "error" });
  const { root, member } = build;
  // The failure path's end notice cannot be stored: it must not replace the error that ended the build.
  await using refused = await refuseWrites(root.db, { table: notifications, event: "INSERT", message: noticeFailure });

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  const failed = await runQueued(root, member.principal, id);
  // The row carries the build's own failure (the refused loop-entry write), not the notice's refusal.
  expect(failed).toMatchObject({ status: "failed" });
  expect(failed.error ?? "").toContain("buddy_loop_entries");
  expect(failed.error ?? "").not.toContain("notifications");
  // The refused notice is on the operator log, with the failure path it belongs to.
  const logs = root.observability.logLines(100);
  expect(logs.some((line) => line.includes("a build's side effect failed") && line.includes('"end":"failed"') && line.includes("notifications"))).toBe(true);
  // The fault covered the failed build only. Lifted, the next build's own end notice stores — the refusal was the
  // trigger, never a write the path skips.
  await refused.lift();
  const { id: next } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Again." });
  expect(await runQueued(root, member.principal, next)).toMatchObject({ status: "succeeded" });
  expect((await member.caller.notifications.list()).items.map((item) => item.payload.type)).toStrictEqual(["buddy-build-landed"]);
});

test("a successful build whose end notice is refused logs the end and the record it spared", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const noticeFailure = "the notice write is refused";
  using replies = finiteReplies("landed-notice", [done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { logLevel: "error" });
  const { root, member } = build;
  // The build lands; only its end notice cannot be stored. The log names what the spared side effect belonged to.
  await using _refused = await refuseWrites(root.db, { table: notifications, event: "INSERT", message: noticeFailure });

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  expect(await runQueued(root, member.principal, id)).toMatchObject({ status: "succeeded" });
  const logs = root.observability.logLines(100);
  expect(logs.some((line) => line.includes("a build's side effect failed") && line.includes('"end":"replied"') && line.includes(id))).toBe(true);
});

test("a build's opening reaction the database refuses is logged with its event and build, and the build goes on", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const reactionFailure = "the reaction write is refused";
  using replies = finiteReplies("reaction-spare-fields", [done("Done."), reacted("Built it.")]);
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { logLevel: "error" });
  const { root, member } = build;
  await member.caller.settings.updateUserSettingsSection({ section: "buddy", patch: { reactions: true } });
  await using _refused = await refuseWrites(root.db, { table: buddyReactions, event: "INSERT", message: reactionFailure });

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  expect(await runQueued(root, member.principal, id)).toMatchObject({ status: "succeeded" });
  // The spared side effect names the event it was for and the build it belonged to, never a bare fault.
  const logs = root.observability.logLines(100);
  expect(logs.some((line) => line.includes("a build's side effect failed") && line.includes('"event":"build-started"') && line.includes(id))).toBe(true);
});

test("a build that ends while its ceiling read is in flight leaves no watcher armed", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const gate = Promise.withResolvers<void>();
  const { promise: reading, resolve: atRead } = Promise.withResolvers<void>();
  let watching = false;
  let held = false;
  using db = await freshDb((client) => ({
    get closed(): boolean {
      return client.closed;
    },
    execute: async (statement) => {
      const sql = typeof statement === "string" ? statement : statement.sql;
      // The ceiling watch's own read of the companion row: every column, issued before the build reads anything else.
      if (watching && !held && sql.includes('from "buddies"') && sql.includes('"temperament"')) {
        held = true;
        atRead();
        await gate.promise;
      }
      return await client.execute(statement);
    },
    batch: (statements) => client.batch(statements),
    migrate: (statements) => client.migrate(statements),
    close: (): void => {
      client.close();
    },
  }));
  using replies = finiteReplies("ceiling-read", [done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { db: db.db });
  const { root, member } = build;
  watching = true;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  const ran = runQueued(root, member.principal, id);
  await reading;
  // The build ends with its ceiling read still in flight: the watch is disposed before its own read answers.
  expect(await ran).toMatchObject({ status: "succeeded" });
  const armed = root.timers.armed();
  gate.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  // The answered read found the watch disposed, so it armed nothing past its build.
  expect(root.timers.armed()).toStrictEqual(armed);
});

test("the ceiling watch a build arms is disarmed when the build ends", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("ceiling-disarm", [done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  expect(await runQueued(root, member.principal, id)).toMatchObject({ status: "succeeded" });
  // A build arms the idle ceiling over itself; its end takes that watch back rather than leaving it to fire past it.
  expect(root.timers.armed()).not.toContain(DEFAULT_BUDDY_IDLE_CEILING_MINUTES * MS_PER_MINUTE);
});

test("a build whose ceiling read fails ends itself rather than running unwatched", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const readFailure = "the companion read is refused";
  const gate = Promise.withResolvers<void>();
  const { promise: reading, resolve: atRead } = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { promise: reached, resolve: atModel } = Promise.withResolvers<void>();
  let watching = false;
  let held = false;
  using db = await freshDb((client) => ({
    get closed(): boolean {
      return client.closed;
    },
    execute: async (statement) => {
      const sql = typeof statement === "string" ? statement : statement.sql;
      if (watching && !held && sql.includes('from "buddies"') && sql.includes('"temperament"')) {
        held = true;
        atRead();
        await gate.promise;
        throw new Error(readFailure);
      }
      return await client.execute(statement);
    },
    batch: (statements) => client.batch(statements),
    migrate: (statements) => client.migrate(statements),
    close: (): void => {
      client.close();
    },
  }));
  using replies = finiteReplies("ceiling-read-fault", [done("Done.")]);
  const provider = corpus(replies);
  // The model holds its answer until either the build's signal ends it or the test lets it answer: only the watch's
  // failed read decides which, so a swallowed fault cannot pass as the same build.
  const heldModel: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!(request.method === "POST" && request.url.endsWith("/chat/completions"))) {
      return await provider.execute(request);
    }
    atModel();
    const ended = new Promise<Response>((_, reject) => {
      request.signal.addEventListener("abort", () => {
        reject(toError(request.signal.reason));
      });
    });
    const answered = release.promise.then(async () => await provider.execute(request));
    return await Promise.race([ended, answered]);
  };
  await using build = await buildRoot(heldModel, localModel, {}, { db: db.db });
  const { root, member } = build;
  watching = true;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  const ran = runQueued(root, member.principal, id);
  await reading;
  await reached;
  gate.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  release.resolve();
  // The watch could not read the user's last visit, so it ended the build through its own signal; a silent catch
  // would have let the model answer and the build land.
  expect(await ran).toMatchObject({ status: "failed" });
});

test("a build that lands while the instance is switched off raises nothing of the buddy", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const gate = Promise.withResolvers<void>();
  const { promise: ending, resolve: atEnd } = Promise.withResolvers<void>();
  using held = await freshBuddyDb((client) => {
    let parked = false;
    return {
      get closed(): boolean {
        return client.closed;
      },
      execute: async (statement) => {
        const sql = typeof statement === "string" ? statement : statement.sql;
        // The build's end row: its reaction and its notice both run once that write lands.
        if (!parked && sql.startsWith('update "buddy_builds"')) {
          parked = true;
          atEnd();
          await gate.promise;
        }
        return await client.execute(statement);
      },
      batch: (statements) => client.batch(statements),
      migrate: (statements) => client.migrate(statements),
      close: (): void => {
        client.close();
      },
    };
  });
  using replies = finiteReplies("switch-off-landed", [done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { buddyDb: held.db });
  const { root, member, admin } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  const ran = runQueued(root, member.principal, id);
  await ending;
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  gate.resolve();
  expect(await ran).toMatchObject({ status: "succeeded" });
  // A switched-off instance raises nothing of the buddy, however late the switch lands.
  expect((await member.caller.notifications.list()).items).toStrictEqual([]);
});

test("a build the queue refuses for a reason of its own is not rewritten as the buddy's busy line", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const insertFailure = "the workload insert is refused";
  using replies = finiteReplies("start-refused", []);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  await using _refused = await refuseWrites(root.db, { table: workloads, event: "INSERT", message: insertFailure });

  const failure = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." }).then(
    () => null,
    (error: unknown) => error,
  );
  // The record's fault reached the caller as itself: the refused workloads insert, never the buddy's busy sentence.
  expect(failure).toMatchObject({ message: expect.stringContaining('insert into "workloads"') });
});

test("a build that dies mid-run is continued by its rerun: no second message, and spend read from its own entries", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("resume", [bash("echo one"), done("Done.")]);
  const provider = corpus(replies);
  const dying = new AbortController();
  let calls = 0;
  let die: (() => Promise<void>) | undefined;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions")) {
      calls += 1;
      // The process dies before the second step: boot finds the row in flight and puts it back in the queue.
      if (calls === 2 && die !== undefined) {
        await die();
        dying.abort();
        request.signal.throwIfAborted();
      }
    }
    return await provider.execute(request);
  };
  await using build = await buildRoot(edge);
  const { root, member } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Count." });
  die = async (): Promise<void> => {
    await reclaimLocksOnBoot({
      logger: root.logger,
      db: bootGrantFor(root.db),
      contributions: root.app.workloadContributions,
      now: root.clock.now,
      holder: "buddy-build-restart",
      emitWorkloadEvent: root.app.workloadEvents.emitWorkloadEvent,
    });
  };

  expect(await runQueued(root, member.principal, id, dying.signal)).toMatchObject({ status: "queued" });
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant", "tool"]);
  die = undefined;
  const result = builtResult(await runQueued(root, member.principal, id));

  expect(result).toStrictEqual({
    end: "replied",
    reply: "Done.",
    steps: 2,
    spend: { tokens: 2 * STEP_TOKENS, costUsd: null },
    failedCheck: null,
    limitEstimate: null,
  });
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant", "tool", "assistant"]);
});

test("a landed build its rerun lands again says its line once, with no second call for it", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("reaction-once", [done("Done."), done("Done again.")]);
  const provider = corpus(replies);
  const dying = new AbortController();
  let calls = 0;
  let root: ServerTestHarness | undefined;
  let die: (() => Promise<void>) | undefined;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions")) {
      calls += 1;
      // Each call takes a whole cooldown, as a real build's step takes minutes, so every landing may speak.
      root?.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
      // The process dies during the landed line's call: the line falls back to the pool, and boot puts the row back.
      if (calls === 2 && die !== undefined) {
        await die();
        dying.abort();
        request.signal.throwIfAborted();
      }
    }
    return await provider.execute(request);
  };
  await using build = await buildRoot(edge);
  ({ root } = build);
  const { member } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Count." });
  const harness = build.root;
  die = async (): Promise<void> => {
    await reclaimLocksOnBoot({
      logger: harness.logger,
      db: bootGrantFor(harness.db),
      contributions: harness.app.workloadContributions,
      now: harness.clock.now,
      holder: "buddy-build-restart",
      emitWorkloadEvent: harness.app.workloadEvents.emitWorkloadEvent,
    });
  };

  expect(await runQueued(harness, member.principal, id, dying.signal)).toMatchObject({ status: "queued" });
  const said = await member.caller.buddy.companion();
  expect(said.reactions.map((reaction) => [reaction.event, reaction.source])).toStrictEqual([
    ["landed", "pool"],
    ["build-started", "pool"],
  ]);
  die = undefined;
  expect(builtResult(await runQueued(harness, member.principal, id))).toMatchObject({ end: "replied", reply: "Done again." });
  // The rerun's step was the only call: the landing it reached again had already spoken.
  expect(calls).toBe(3);
  await expect(member.caller.buddy.companion()).resolves.toMatchObject({ reactions: said.reactions });
});

test("turning the buddy off stops a running build at its next step and fails a queued one by name", { tags: ["slow"], timeout: 120_000 }, async () => {
  using held = await freshBuddyDb();
  using replies = finiteReplies("switch", [bash("echo one")]);
  const provider = corpus(replies);
  let switchOff: (() => Promise<unknown>) | undefined;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions") && switchOff !== undefined) {
      await switchOff();
      switchOff = undefined;
    }
    return await provider.execute(request);
  };
  await using build = await buildRoot(edge, localModel, {}, { buddyDb: held.db });
  const { root, member, admin } = build;
  const someone = await build.another();
  const before = await member.caller.buddy.companion();
  const running = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  const queued = await someone.caller.buddy.send({ sessionId: someone.sessionId, text: "Wait." });
  switchOff = (): Promise<unknown> => admin.settings.updateAppSettings({ partial: { buddyEnabled: false } });

  expect(await runQueued(root, member.principal, running.id)).toMatchObject({ status: "failed", error: BUDDY_MESSAGES.instanceOff });
  expect(await runQueued(root, someone.principal, queued.id)).toMatchObject({ status: "failed", error: BUDDY_MESSAGES.instanceOff });
  // The running build met the switch itself, not a cancel: its end is the failure the thrown step reached.
  expect((await selectBuild(held.db, member.principal.userId, running.id))?.outcome).toBe("failed");
  // The record is readable again once the switch is back on: the step in flight finished and no step followed it, and
  // the queued build, whose message lands only when it runs, left nothing.
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  // The user's own switch is no failure of the familiar's: only the build's start moved its focus and bond.
  const after = await member.caller.buddy.companion();
  expect(after.stats.focus - before.stats.focus).toBe(1);
  expect(after.bond.xp - before.bond.xp).toBe(1);
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant", "tool"]);
  expect(await kindsOf(someone)).toStrictEqual([]);
});

test("a continue after a capped build resumes it, and a new message starts a fresh build", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("send-resumes", [bash("echo one"), bash("echo two")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  await expect(member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 3 * STEP_TOKENS - 1, usd: null } })).resolves.toBeNull();
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Count." });
  expect(builtResult(await runQueued(root, member.principal, id))).toMatchObject({ end: "capped", steps: 2 });

  // A continue (`null`) resumes the capped build: the steps run on from two, and the row writes under the same build id.
  const resumed = await member.caller.buddy.send({ sessionId: member.sessionId, text: null });
  expect(builtResult(await runQueued(root, member.principal, resumed.id))).toMatchObject({ end: "capped", steps: 2 });
  expect((await member.caller.buddy.budget({ sessionId: member.sessionId })).build?.workloadId).toBe(id);
  // The resumed build opens on the whole build, not on its own second run: the report a watching Den reads first names the
  // two steps already stored and the tokens they spent.
  const resumedProgress = root.app.workloadEvents.getRecentWorkloadEvents(resumed.id).flatMap((event) => (event.type === "progress" ? [event.progress] : []));
  expect(resumedProgress[0]).toStrictEqual({ message: "step 2", current: 2 * STEP_TOKENS });

  // A new message carries no resume, so it starts its own build: zero steps of its own, and its own id on the row.
  const fresh = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Again." });
  expect(builtResult(await runQueued(root, member.principal, fresh.id))).toMatchObject({ end: "capped", steps: 0 });
  expect((await member.caller.buddy.budget({ sessionId: member.sessionId })).build?.workloadId).toBe(fresh.id);
});

test("a build a raised limit resumes reads open while it runs, and the visit names no second end", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using held = await freshBuddyDb();
  using replies = finiteReplies("resume-open", [bash("echo one"), bash("echo two"), done("Done.")]);
  const provider = corpus(replies);
  const { promise: reached, resolve: atThirdCall } = Promise.withResolvers<void>();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  let calls = 0;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions")) {
      calls += 1;
      // The resumed build's first send: the row was reopened before it, so a visit here reads what the pane would.
      if (calls === 3) {
        atThirdCall();
        await released;
      }
    }
    return await provider.execute(request);
  };
  await using build = await buildRoot(edge, localModel, {}, { buddyDb: held.db });
  const { root, member } = build;
  // A visit before the work makes the next one name only the builds that ended after it.
  await member.caller.buddy.greet();
  root.clock.advance(1000);
  await expect(member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 3 * STEP_TOKENS - 1, usd: null } })).resolves.toBeNull();
  const capped = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Count." });
  expect(builtResult(await runQueued(root, member.principal, capped.id))).toMatchObject({ end: "capped", steps: 2 });

  // Raising the limit resumes that build: it is open from the moment the run starts, never still the build that capped.
  const raised = await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 10 * STEP_TOKENS, usd: null } });
  const ran = runQueued(root, member.principal, present(raised).id);
  await reached;
  expect(await selectBuild(held.db, member.principal.userId, capped.id)).toMatchObject({ outcome: null, endedAt: null });
  expect((await member.caller.buddy.greet()).endedSince).toStrictEqual([]);
  release();

  expect(builtResult(await ran)).toMatchObject({ end: "replied", steps: 3 });
});

test("a second build's opening report holds only its own entries, never the build before it", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("open-report", [done("First."), done("Second.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  const first = await member.caller.buddy.send({ sessionId: member.sessionId, text: "One." });
  expect(builtResult(await runQueued(root, member.principal, first.id))).toMatchObject({ end: "replied", reply: "First.", steps: 1 });

  // The second build's record starts after the first build's close: its message and its one step are all it holds, and
  // its opening report has landed nothing yet.
  const second = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Two." });
  expect(builtResult(await runQueued(root, member.principal, second.id))).toMatchObject({ end: "replied", reply: "Second.", steps: 1 });
  const progress = root.app.workloadEvents.getRecentWorkloadEvents(second.id).flatMap((event) => (event.type === "progress" ? [event.progress] : []));
  expect(progress[0]).toStrictEqual({ message: "starting", current: 0 });
});

test("a compaction is refused while a build holds the session, and goes through once it ends", { tags: ["slow"], timeout: 120_000 }, async () => {
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  using replies = finiteReplies("compact-while-building", [done("Held."), summarize("finish.")]);
  const provider = corpus(replies);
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
  await using build = await buildRoot(edge);
  const { root, member } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Hold." });
  const running = runQueued(root, member.principal, id);
  await entered.promise;
  // Released before any assertion, so a wrong answer fails on it rather than hanging the root's teardown.
  const refused = await member.caller.buddy.compact({ sessionId: member.sessionId }).then(
    () => null,
    (error: unknown) => error,
  );
  gate.resolve();
  await running;
  expect(refused).toMatchObject({ code: "CONFLICT" });
  // Positive control: the same compaction goes through once the build has ended.
  await expect(member.caller.buddy.compact({ sessionId: member.sessionId })).resolves.toBeUndefined();
});

test("a buddy build is refused at admission with the instance off or no familiar hatched", async () => {
  using plan = finiteReplies("admit", []);
  await using build = await buildRoot(corpus(plan).execute);
  const { root, member, admin } = build;
  const input = { kind: BUDDY_BUILD_WORKLOAD_KIND, params: { sessionId: member.sessionId, text: "Go." } } as const;
  const stranger = await root.actor();
  // A trusted system start owns no row: no owner at all, or an owner who never hatched a familiar.
  await expect(root.services.workloads.start({ caller: null, funderUserId: null, ownerId: null, mode: "singular", input })).rejects.toMatchObject({
    code: WORKLOAD_NOT_ADMISSIBLE,
    message: "hatch your familiar first",
  });
  await expect(root.services.workloads.start({ caller: null, funderUserId: null, ownerId: stranger.id, mode: "singular", input })).rejects.toMatchObject({
    code: WORKLOAD_NOT_ADMISSIBLE,
    message: "hatch your familiar first",
  });
  // The instance switch is part of the admission precondition, not only the running build's guard.
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await expect(root.services.workloads.start({ caller: member.principal, ownerId: member.principal.userId, mode: "singular", input })).rejects.toMatchObject({
    code: WORKLOAD_NOT_ADMISSIBLE,
    message: BUDDY_MESSAGES.instanceOff,
  });
});

test("an admin meets another user's build as not found at every workloads door, while its owner reaches it", async () => {
  using replies = finiteReplies("private", []);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member, admin } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Mine." });
  // The control: the same admin sees the member's other kinds of work.
  const swept = await root.services.workloads.start({
    caller: member.principal,
    ownerId: member.principal.userId,
    mode: "singular",
    input: { kind: "assets-backfill", params: { dryRun: true } },
  });
  const ids = (rows: readonly WorkloadRowAnyKind[]): readonly WorkloadId[] => rows.map((row) => row.id);

  expect(ids(await admin.workloads.list())).toContain(swept.id);
  expect(ids(await admin.workloads.list())).not.toContain(id);
  await expect(admin.workloads.get({ id: swept.id })).resolves.toMatchObject({ id: swept.id });
  for (const door of [
    (): Promise<unknown> => admin.workloads.get({ id }),
    (): Promise<unknown> => admin.workloads.cancel({ id }),
    (): Promise<unknown> => admin.workloads.retry({ id }),
    (): Promise<unknown> => admin.workloads.estimateRetryModelCalls({ id }),
  ]) {
    await expect(door()).rejects.toMatchObject({ code: "NOT_FOUND" });
  }
  expect(ids(await member.caller.workloads.list())).toContain(id);
  await expect(member.caller.workloads.get({ id })).resolves.toMatchObject({ id, kind: BUDDY_BUILD_WORKLOAD_KIND, status: "queued" });
  await expect(member.caller.workloads.cancel({ id })).resolves.toStrictEqual({ status: "cancelled" });
});

// Two Workers, so with a second plugin owner on the box each owner's D349 share is one.
const SHARED_WORKERS = "2";
// Long enough for the buddy's script to have taken its Worker, and well inside the wall it holds that Worker for.
const SCRIPT_STARTED_MS = 1000;

test("a buddy's test run draws on its own broker share, so its user's plugin answers while the run holds a Worker", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const served = Promise.withResolvers<void>();
  const asks: number[] = [];
  using replies = finiteReplies("share", [bash(`printf '%s' '(async () => { await new Promise(() => {}); })()' | js`), done("Done.")]);
  const provider = corpus(replies);
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions")) {
      asks.push(performance.now());
    }
    const response = await provider.execute(request);
    served.resolve();
    return response;
  };
  await using build = await buildRoot(edge, localModel, { ["PLUGIN_BROKER_WORKER_MAX"]: SHARED_WORKERS });
  const { root, member } = build;
  const ping = { slug: "keeper", capabilities: ["storage.kv"] } as const;
  const ops = { ping: "(h) => h.storage.get('k')" };
  const bystander = await root.principalFor((await root.actor()).id);
  const theirs = guestRunner({ root, caller: bystander, pluginId: await installGuest(root, bystander, ping, ops), chatId: null });
  const mine = guestRunner({ root, caller: member.principal, pluginId: await installGuest(root, member.principal, ping, ops), chatId: null });
  expect([await theirs("ping"), await mine("ping")]).toStrictEqual([
    { ok: true, value: null },
    { ok: true, value: null },
  ]);

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Hang." });
  const running = runQueued(root, member.principal, id);
  await served.promise;
  await sleep(SCRIPT_STARTED_MS);
  const asked = performance.now();
  expect(await mine("ping")).toStrictEqual({ ok: true, value: null });
  const pingMs = performance.now() - asked;
  expect(builtResult(await running)).toMatchObject({ end: "replied", reply: "Done." });
  // The bash step held its Worker from the first model call to the second. Charged to the user, the script would hold
  // the user's one Worker, and this ping would wait out the rest of that hold.
  const [stepAsked = 0, nextAsked = 0] = asks;
  expect(pingMs).toBeLessThan((nextAsked - stepAsked - SCRIPT_STARTED_MS) / 2);
});

test("a build's trace names its steps, the command each ran, a refusal's own code and an honest absent request, and only the owner reads it", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("trace", [bash("echo one"), bash("logs 1"), done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  // Below the small-window threshold the loop loads only `check` and `git`, so a `logs` call is refused as not loaded.
  await member.caller.buddy.setContextSize({ tokens: 8000 });
  const row = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Work." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Done.", steps: 3 });

  const trace = await build.admin.buddy.trace({ workloadId: row.id });
  expect(trace.runId).toBe(row.id);
  expect(trace.steps.map((entry) => entry.step)).toStrictEqual([
    { runId: row.id, step: 1 },
    { runId: row.id, step: 2 },
    { runId: row.id, step: 3 },
  ]);
  // The read is capped by its limit: the newest records only, not the whole ring.
  expect((await build.admin.buddy.trace({ workloadId: row.id, limit: 1 })).records).toHaveLength(1);
  const [first, second, third] = [present(trace.steps[0]), present(trace.steps[1]), present(trace.steps[2])];
  expect(first.record).toMatchObject({
    kind: "step",
    step: { runId: row.id, step: 1 },
    calls: ["bash"],
    replyChars: 0,
    reasoningChars: 0,
    tokensIn: USAGE.promptTokens,
    tokensOut: USAGE.completionTokens,
  });
  expect(first.record?.tools).toContain("bash");
  // The copy's pin rides the record even when it is 0: every step here ends on a stored row the next step
  // resends, so depth 0 is the depth the wire is asked to place — not a value to read as "no pin".
  expect(trace.steps.map((entry) => entry.record?.cacheBreakpointDepth)).toStrictEqual([0, 0, 0]);
  expect(first.commands).toHaveLength(1);
  expect(first.commands[0]).toMatchObject({ step: { runId: row.id, step: 1 }, exitCode: 0, logId: expect.any(String) });
  expect(first.refusals).toStrictEqual([]);
  // The child's own `finished` frame, once per run; a finished run's exit stays its command row's.
  expect(first.frames).toStrictEqual([{ kind: "frame", at: expect.any(Number), step: { runId: row.id, step: 1 }, frame: "finished", detail: null }]);

  // A refused command the model was told about is one row, under the vocabulary the line itself uses.
  expect(second.refusals).toHaveLength(1);
  expect(second.refusals[0]).toMatchObject({ code: "not-loaded", command: "logs", step: { runId: row.id, step: 2 } });
  expect(second.commands[0]).toMatchObject({ exitCode: HOST_REFUSED_EXIT });
  expect(second.frames.map((frame) => frame.frame)).toStrictEqual(["finished"]);

  expect(third.record).toMatchObject({ calls: [], replyChars: "Done.".length });
  // Newest first across the build. A step's record lands when the model's answer does, and the calls that answer carries
  // run after it, so a step's own rows read: its record, then the refusal a call met, the child's ending frame and the
  // command row a finished run writes.
  expect(trace.records.map((record) => record.kind)).toStrictEqual(["step", "command", "frame", "refusal", "step", "command", "frame", "step"]);

  // This root runs with the wire capture off: every step says so, rather than showing a request that never happened —
  // and the build's own records exist without any provider body beside them.
  for (const entry of trace.steps) {
    expect(entry.request).toStrictEqual({ kind: "not-captured" });
    expect(entry.outcome).toBeNull();
  }

  // The read is the OWNER's: the member who ran the build is refused at the router and at the verb behind it.
  await expect(member.caller.buddy.trace({ workloadId: row.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(() => root.services.buddy.trace({ principal: member.principal, workloadId: row.id })).toThrow("requires owner privilege");
});

test("a step names whether its turn asked to reason, so a zero reasoning length reads as the route's answer or as no ask", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  // The scripted edge streams no reasoning on any route, so all three steps record `reasoningChars: 0`; only the named
  // ask tells them apart. The declared row states a level and the wire field that spells it, and states no default of
  // its own, so an unstated effort really leaves the model's default standing.
  using replies = finiteReplies("reasoning-ask", [done("Unset."), done("Off."), done("On.")]);
  await using build = await buildRoot(corpus(replies).execute, reasoningModel);
  const { root, member, admin } = build;
  const preset = async (effort: "none" | "high"): Promise<void> => {
    const row = await root.services.preset.create({
      userId: member.principal.userId,
      name: `reasoning ${effort}`,
      kind: "chat",
      config: { ...DEFAULT_PROMPT_CONFIG, params: { effort } },
    });
    await member.caller.settings.updateUserSettingsSection({ section: "buddy", patch: { preset: { kind: "preset", presetId: row.id } } });
  };
  const recordOf = async (text: string): Promise<BuddyStepRecord> => {
    const row = await runBuild(root, member.principal, { sessionId: member.sessionId, text });
    expect(builtResult(row)).toMatchObject({ end: "replied" });
    return present(present(present((await admin.buddy.trace({ workloadId: row.id })).steps[0]).record));
  };

  const unset = await recordOf("Say unset.");
  await preset("none");
  const off = await recordOf("Say off.");
  await preset("high");
  const on = await recordOf("Say on.");

  expect([unset.reasoning, off.reasoning, on.reasoning]).toStrictEqual(["unset", "off", "on"]);
  // The lengths agree while the asks do not, which is the whole point: zero under `on` is the route answering with none.
  expect([unset.reasoningChars, off.reasoningChars, on.reasoningChars]).toStrictEqual([0, 0, 0]);
  // The stated effort reached the funnel the record reads, so the two asked steps differ at the source and not only in
  // the label beside them.
  expect(off.knobs.effort).toStrictEqual({ value: "none", provenance: "explicit" });
  expect(on.knobs.effort).toStrictEqual({ value: "high", provenance: "explicit" });
  expect(unset.knobs.effort).toBeUndefined();
});

test("a compaction is one named record: it explains the prompt that fell, and the turn it folded is still what the next step reads", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("trace-compaction", [
    bash(`echo ${"x".repeat(3000)}`, { promptTokens: 17_000, completionTokens: 10 }),
    summarize("finish the greeting."),
    done("Goal: say hi. Next step: finish."),
    done("Finished."),
  ]);
  const sent: string[] = [];
  await using build = await buildRoot(corpus(replies, undefined, sent).execute);
  const { root, member, admin } = build;
  await member.caller.buddy.setContextSize({ tokens: 20_000 });
  const row = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Say hi." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Finished." });

  const trace = await admin.buddy.trace({ workloadId: row.id });
  const recorded = trace.steps.flatMap((entry) => (entry.record === null ? [] : [{ step: entry.step, record: entry.record, compactions: entry.compactions }]));
  expect(recorded.map((entry) => entry.record.tokensIn)).toStrictEqual([17_000, USAGE.promptTokens, USAGE.promptTokens]);
  // A prompt that falls below the one before it is a cut, and every cut is on the step that needed the room: the steps
  // whose `tokensIn` fell and the steps carrying a compaction are the same set, so no drop goes unannounced.
  const falls = recorded.filter((entry, index) => {
    const before = recorded[index - 1]?.record.tokensIn ?? null;
    return index > 0 && before !== null && entry.record.tokensIn !== null && entry.record.tokensIn < before;
  });
  expect(falls.map((entry) => entry.step.step)).toStrictEqual([2]);
  expect(recorded.filter((entry) => entry.compactions.length > 0).map((entry) => entry.step.step)).toStrictEqual(falls.map((entry) => entry.step.step));
  expect(present(falls[0]).compactions).toHaveLength(1);
  expect(present(falls[0]).compactions[0]).toStrictEqual({
    kind: "compaction",
    at: expect.any(Number),
    step: { runId: row.id, step: 2 },
    trigger: "pre-turn",
    throughSeq: 3,
    foldedTokens: expect.any(Number),
    keptTokens: expect.any(Number),
    tokensIn: USAGE.promptTokens,
    tokensOut: USAGE.completionTokens,
  });
  // The cut replaced three entries with one row, so the record it folded was larger than what it kept.
  const cut = present(present(falls[0]).compactions[0]);
  expect(cut.foldedTokens).toBeGreaterThan(cut.keptTokens);
  expect(recorded[0]?.compactions).toStrictEqual([]);

  // D366: a compaction changes only what is sent. The summary covers every entry the model had — the user's request
  // included — and the row that stands for them is what the step after the cut sends.
  const transcript = await member.caller.buddy.transcript({ sessionId: member.sessionId });
  const at = transcript.findIndex((entry) => entry.kind === "compaction");
  expect(transcript.slice(0, at).map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool"]);
  expect(cut.throughSeq).toBe(present(transcript[at - 1]).seq);
  expect(present(transcript[0])).toMatchObject({ kind: "user", text: "Say hi." });
  expect(sent.some((body) => body.includes("Next step: finish the greeting."))).toBe(true);
});

test("a provider's window refusal compacts once, and the trace names the overflow that cut the record", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("trace-overflow", [bash("echo hi"), tooLong(), summarize("settle the greeting."), done("Restated."), done("Made it.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member, admin } = build;
  const row = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Say hi." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Made it." });

  const trace = await admin.buddy.trace({ workloadId: row.id });
  // The refused step is retried as the same number, so its compaction, its restatement and its record share one ref; the
  // restatement then continues the build as step 3.
  expect(trace.steps.map((entry) => entry.step.step)).toStrictEqual([1, 2, 3]);
  expect(present(trace.steps[1]).compactions).toHaveLength(1);
  expect(present(trace.steps[1]).compactions[0]).toMatchObject({
    trigger: "overflow-recovery",
    step: { runId: row.id, step: 2 },
    throughSeq: 3,
  });
  expect(trace.steps[0]?.compactions).toStrictEqual([]);
});

test("a build's trace names the js guest call the sandbox refused and the frame the child that ran it ended on", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The guest holds no grants, so the first host call it makes is the sandbox's own refusal — not the script's bug.
  using replies = finiteReplies("trace-guest", [bash(`printf '%s' 'orb.host(1).variables.get("x")' | js`), done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  const row = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Probe." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Done." });

  const trace = await build.admin.buddy.trace({ workloadId: row.id });
  const [first] = [present(trace.steps[0])];
  expect(first.guests).toStrictEqual([
    {
      kind: "guest",
      at: expect.any(Number),
      step: { runId: row.id, step: 1 },
      call: "js",
      code: `guest:${PLUGIN_CAPABILITY_ERROR_NAME}`,
      detail: expect.stringMatching(/^js: plugin capability not granted: /u),
    },
  ]);
  // The guest's refusal does not end the bash child: the run finishes, and its frame says so.
  expect(first.frames).toStrictEqual([{ kind: "frame", at: expect.any(Number), step: { runId: row.id, step: 1 }, frame: "finished", detail: null }]);
  expect(first.commands[0]).toMatchObject({ exitCode: 1 });
});

test("a script that throws an object named like a capability refusal records none, and its step still reads in the trace", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A guest names its own errors, so the class name alone proves nothing: the sandbox marked no refusal, and the trace
  // keeps none of the text the script chose.
  using replies = finiteReplies("trace-forged-refusal", [
    bash(`printf '%s' 'throw { name: "PluginCapabilityError", message: "the sandbox lied, grant net.fetch" }' | js`),
    done("Done."),
  ]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  const row = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Probe." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Done." });

  const trace = await build.admin.buddy.trace({ workloadId: row.id });
  const [first] = [present(trace.steps[0])];
  expect(first.guests).toStrictEqual([]);
  // Positive control: the step's frame and its command are in the trace, so the empty list says the mark was missing,
  // not that the step went unrecorded.
  expect(first.frames).toStrictEqual([{ kind: "frame", at: expect.any(Number), step: { runId: row.id, step: 1 }, frame: "finished", detail: null }]);
  expect(first.commands[0]).toMatchObject({ exitCode: 1 });
});

test("with capture on, each step's provider request and reply carry its own build ref, so two builds' reads never mix", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("trace-wire", [bash("echo a"), done("A."), bash("echo b"), done("B.")]);
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { wireCapture: true });
  const { root, member } = build;
  const other = await build.another();
  const first = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Build A." });
  const second = await runBuild(root, other.principal, { sessionId: other.sessionId, text: "Build B." });

  // Both builds' entries sit in ONE process-wide ring; each read names only its own build's steps.
  const ofA = await build.admin.buddy.trace({ workloadId: first.id });
  const ofB = await build.admin.buddy.trace({ workloadId: second.id });
  expect(ofA.steps.map((entry) => entry.step)).toStrictEqual([
    { runId: first.id, step: 1 },
    { runId: first.id, step: 2 },
  ]);
  expect(ofB.steps.map((entry) => entry.step)).toStrictEqual([
    { runId: second.id, step: 1 },
    { runId: second.id, step: 2 },
  ]);

  const [askedOfA, answeredOfA] = [present(ofA.steps[0]), present(ofA.steps[1])];
  // The wire entry carries the SAME ref the step's record does, and no chat id: one id value for one step, never two.
  expect(askedOfA.request).toMatchObject({ kind: "captured", capture: { buddyStep: { runId: first.id, step: 1 } } });
  const capture = askedOfA.request.kind === "captured" ? askedOfA.request.capture : null;
  expect(present(capture).chatId).toBeUndefined();
  expect(present(capture).body).toMatchObject({ model: CORPUS_TEXT_MODEL });
  expect(askedOfA.record?.calls).toStrictEqual(["bash"]);
  // The request's tools and sampling are the body's own, and the reply side is the outcome's: what the step offered, what
  // the model answered with, and how much of it — never the reply's literal bytes unless the reply tap is on.
  expect(present(capture).body["tools"]).toBeInstanceOf(Array);
  expect(askedOfA.outcome).toMatchObject({
    disposition: "completed",
    contentChars: 0,
    toolCalls: [{ name: "bash", args: JSON.stringify({ script: "echo a" }) }],
  });
  expect(answeredOfA.outcome).toMatchObject({ disposition: "completed", contentChars: 2, toolCalls: [] });
  expect(answeredOfA.request).toMatchObject({ kind: "captured", capture: { buddyStep: { runId: first.id, step: 2 } } });
});

test("with capture on, a step's outcome carries the warnings its turn raised instead of an empty list", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("trace-warnings", [done("Done.")]);
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { wireCapture: true });
  const row = await runBuild(build.root, build.member.principal, { sessionId: build.member.sessionId, text: "Say done." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Done." });

  const [onlyStep] = (await build.admin.buddy.trace({ workloadId: row.id })).steps;
  // The knob this turn could not send on the custom route, exactly as the runner reported it: the buddy's carry
  // reasoning arrives with no thinking to carry. The step's outcome is where a build reads what its turn reported: an
  // empty list here is the runner's warnings dropped on the floor.
  expect(present(onlyStep).outcome?.warnings).toEqual([{ code: WARNING_CODE.samplingKnobDropped, message: expect.stringContaining("carryReasoning") }]);
});

test("with capture on, a step's outcome keeps the turn's non-warning events out of its warnings", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("trace-events", [done("Done.")]);
  const providerFetch = corpus(replies).execute;
  // Every completion states a rate-limit pair past the canary threshold, so the openai-compat wire reports a
  // `rate_limit` runner event: not a warning, and the one arm this split exists for.
  const withCanary: typeof fetch = async (input, init) => {
    const response = await providerFetch(new Request(input, init));
    const headers = new Headers(response.headers);
    headers.set("x-ratelimit-limit-requests", "100");
    headers.set("x-ratelimit-remaining-requests", "1");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
  await using build = await buildRoot(withCanary, localModel, {}, { wireCapture: true });
  const row = await runBuild(build.root, build.member.principal, { sessionId: build.member.sessionId, text: "Say done." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Done." });

  const [onlyStep] = (await build.admin.buddy.trace({ workloadId: row.id })).steps;
  // The canary is not a warning, so the step's warning arm holds the turn's dropped knobs and nothing else.
  expect(present(onlyStep).outcome?.warnings.map((warning) => warning.code)).toStrictEqual([WARNING_CODE.samplingKnobDropped]);
  // The trace joins its outcome arm by this step's ref, and that row carries the canary as an event.
  const outcomes = build.root.rings.turnOutcomes.recent().filter((outcome) => outcome.buddyStep?.runId === row.id && outcome.buddyStep.step === 1);
  expect(outcomes).toHaveLength(1);
  expect(present(outcomes[0]).events).toEqual([
    expect.objectContaining({ kind: "rate_limit", status: "allowed_warning", rateLimitType: "requests", utilization: expect.closeTo(0.99, 5) }),
  ]);
});

test("a step's record names the window it ran in and who stated it: a declared window clamps a request, and a window withdrawn under a bound role reads as the floor's guess", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("step-window", [bash("echo one"), done("A."), bash("echo two"), done("B.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member, admin } = build;
  // The declared member asks past its 32k window, so its record carries the clamp reason beside the request.
  await member.caller.buddy.setContextSize({ tokens: 40_000 });
  const declared = await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Declared." });

  // A second role accepts a stated 32k window, then the connection withdraws it before the build runs. The role is
  // still bound, and the next read falls to the generation kind's floor: the step must record the guess, not the 32k
  // the binding was made on.
  const floored = await build.another();
  const windowed = await root.services.connection.create({
    principal: floored.principal,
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
  await floored.caller.connection.setBinding({ task: BUDDY_TASK, connectionId: windowed.id });
  await floored.caller.connection.update({
    connectionId: windowed.id,
    patch: {
      declared: { kind: "generation", generation: { input: ["text"], tools: { parallel: false } }, server: { detectServer: false } },
    },
  });
  const guessed = await runBuild(root, floored.principal, { sessionId: floored.sessionId, text: "Floored." });

  const declaredStep = present((await admin.buddy.trace({ workloadId: declared.id })).steps[0]);
  const flooredStep = present((await admin.buddy.trace({ workloadId: guessed.id })).steps[0]);
  expect(present(declaredStep.record).context).toStrictEqual({
    window: 32_000,
    windowSource: "override",
    size: 32_000,
    requested: 40_000,
    clampReason: "the assigned model's window is 32000 tokens",
    smallWindow: false,
  });
  expect(present(flooredStep.record).context).toStrictEqual({
    window: 8192,
    windowSource: "guessed",
    size: 8192,
    requested: null,
    clampReason: null,
    smallWindow: true,
  });
  // The step states the reply cap itself — its own default held to this window's reply share, which is 16000 on a
  // 32k window — so the cap the reserve is derived from and the one the wire carries are the same number: the record
  // names it as the request's own, never a floor the engine chose.
  expect(present(declaredStep.record).knobs).toStrictEqual({ maxOutputTokens: { value: 16_000, provenance: "explicit" } });
});

test("a limit below the first send's size cannot stop a step before any usage is reported", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("limit-before-usage", [bash("echo one")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  // The limit sits below the fixed prefix alone, so a send weighed by its own estimated size would be refused before
  // the first model call ever reported usage.
  await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 50, usd: null } });

  const first = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Go." }));

  // Until a call has reported usage the spend is unknown, so only the limit itself can stop the send: the first step
  // runs, and the build stops on the step's own gate rather than before it.
  expect(first).toMatchObject({ end: "capped", steps: 1, spend: { tokens: STEP_TOKENS } });
});

test("a build a spent workspace caps before its first step claims no reply and counts only its own entries, and a raise continues just that build", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The first build ends on the buddy's reply, so the entry at the second build's start sequence is an assistant step
  // with usage: a filter that took it in would count a step and a spend the second build never had.
  using replies = finiteReplies("capped-at-open", [bash("echo one"), done("Done."), done("Finished.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  const first = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Go." }));
  expect(first).toMatchObject({ end: "replied", steps: 2, spend: { tokens: 2 * STEP_TOKENS } });

  // The next send is admitted (the spend is still under the limit) but its own estimate passes it, so the loop stops
  // inside the step before any model call: the new build holds the user's line alone.
  await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 2 * STEP_TOKENS + 1, usd: null } });
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Again." });
  const row = await runQueued(root, member.principal, id);
  expect(builtResult(row)).toStrictEqual({
    end: "capped",
    reply: "",
    steps: 0,
    spend: { tokens: 0, costUsd: null },
    failedCheck: null,
    limitEstimate: null,
  });
  // The opening report reads this build's record alone: the earlier build's entries sit at or before the new build's
  // start sequence, so they name no step and no spend here.
  expect(row.progress).toStrictEqual({ message: "starting", current: 0 });

  // A raised limit continues that same build, and its record still starts after the earlier build's own entries: one
  // step, one step's spend, never the earlier assistant entry that sits at the start sequence.
  const raised = await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: 100_000, usd: null } });
  const continued = builtResult(await runQueued(root, member.principal, present(raised).id));
  expect(continued).toStrictEqual({
    end: "replied",
    reply: "Finished.",
    steps: 1,
    spend: { tokens: STEP_TOKENS, costUsd: null },
    failedCheck: null,
    limitEstimate: null,
  });
});

test("a run of failed checks reports the last check's own output, and a pass before the run ends it", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  // Three failures in a row, each against the same file with a different type fault, so every check's own diagnostic
  // differs while the path does not.
  using replies = finiteReplies("failed-checks-distinct", [
    step([{ name: "write", args: { path: "main.ts", content: 'const one: number = "one";\n' } }]),
    bash("check"),
    step([{ name: "write", args: { path: "main.ts", content: "const two: string = 2;\n" } }]),
    bash("check"),
    step([{ name: "write", args: { path: "main.ts", content: "const three: boolean = 3;\n" } }]),
    bash("check"),
    reacted("Oh no."),
  ]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Build it." }));

  expect(result).toMatchObject({ end: "failed-checks", steps: 2 * BUDDY_FAILED_CHECKS_MAX });
  // The stop names the failure the run ended on, never an earlier one in the same run: the third fault is a boolean
  // assignment, the second a string assignment, so the type in the message says which check the run kept.
  const output = present(result.failedCheck).output;
  expect(output).toContain("to type 'boolean'");
  expect(output).not.toContain("to type 'string'");
});

test("a check that passes clears the failures before it, so a run must fail again from scratch", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  // fail, pass, then three more failures. A run counted over every check would stop at the third overall (the first of
  // the second run); only the checks after the last pass are the run.
  using replies = finiteReplies("failed-then-passed", [
    step([{ name: "write", args: { path: "main.ts", content: 'const bad: number = "bad";\n' } }]),
    bash("check"),
    step([{ name: "write", args: { path: "main.ts", content: "const good: number = 1;\n" } }]),
    bash("check"),
    step([{ name: "write", args: { path: "main.ts", content: "const three: string = 3;\n" } }]),
    bash("check"),
    step([{ name: "write", args: { path: "main.ts", content: "const four: undefined = 4;\n" } }]),
    bash("check"),
    step([{ name: "write", args: { path: "main.ts", content: "const five: never = 5;\n" } }]),
    bash("check"),
    reacted("Oh no."),
  ]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Build it." }));

  // Five checks ran, and only the three after the pass are a run: the build stopped on the fifth, not the third.
  expect(result).toMatchObject({ end: "failed-checks", steps: 10 });
  const output = present(result.failedCheck).output;
  expect(output).toContain("to type 'never'");
  expect(output).not.toContain("to type 'string'");
});

test("a step that calls a tool continues even when the model's own output cap ran out", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // `length` is the normalized reason for a reply that hit its cap. A step that also asked for a call is not a reply
  // cut short: the model wrote a call the build still owes an answer.
  using replies = finiteReplies("cap-with-call", [{ ...bash("echo done"), finishReason: "length" }, done("Finished.")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Go." }));

  expect(result).toMatchObject({ end: "replied", reply: "Finished.", steps: 2 });
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant", "tool", "assistant"]);
});

test("a cancel that lands while a call runs stores the call's stopped answer, never an open ask", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The script commits from inside the running child and then sleeps: its own commit on the session's head is the one
  // signal the call started, so a loaded box cannot cancel before the call runs, and no wall clock decides it.
  using replies = finiteReplies("cancel-in-call", [bash("echo started > started.txt; git add -A; git commit -m started; sleep 5")]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;
  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  const running = runQueued(root, member.principal, id);
  await expect
    .poll(async () => (await member.caller.buddy.sessionFiles({ sessionId: member.sessionId })).map((file) => file.path), { timeout: 60_000 })
    .toContain("started.txt");
  // The call is running; the cancel aborts its process, and the tool answers with the stop it met.
  await member.caller.workloads.cancel({ id });

  expect(await running).toMatchObject({ status: "cancelled" });
  const tools = (await member.caller.buddy.transcript({ sessionId: member.sessionId })).filter((entry) => entry.kind === "tool");
  // The step's call is on the record with the stop its own run met: a non-ask call is never turned into a throw, which
  // would drop the one row that says the command was stopped rather than left unknown.
  expect(tools).toHaveLength(1);
  expect(tools[0]).toMatchObject({ kind: "tool", name: "bash", isError: true });
  expect(tools[0]?.kind === "tool" ? tools[0].result : "").toContain("cancelled");
});

test("a metered open state names its priced spend and a money-only limit, and a passing check reads as the latest", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  const priced = { ...USAGE, costUsd: 0.25 };
  using replies = finiteReplies("metered-open-state", [
    step([{ name: "write", args: { path: "main.ts", content: "const ok: number = 1;\n" } }], "", priced),
    bash("check", priced),
    done("Done.", priced),
    // The build lands, and its line is the connection's own call: priced like the steps and counted against the
    // workspace, so the budget the open state reads carries the money it spent.
    step([{ name: BUDDY_REACTION_FORMAT_NAME, args: { line: "Nice." } }], JSON.stringify({ line: "Nice." }), priced),
    // The compaction's own call is priced so the hosted schema sees a total beside its cost.
    step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf("finish.") }], "", priced),
  ]);
  const hosted = builtinProvider(OPENROUTER_PROVIDER_ID)?.baseUrl ?? "";
  const provider = corpus(replies, hosted);
  let root: ServerTestHarness | undefined;
  // Each model call takes a whole cooldown, as a real build's step does, so the build's landing line may speak after
  // the build-started reaction that preceded it.
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    root?.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
    return await provider.execute(request);
  };
  await using build = await buildRoot(edge, async (harness, principal) => {
    const credential = await harness.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "controlled-buddy-key" });
    return await harness.services.connection.create({
      principal,
      providerId: OPENROUTER_PROVIDER_ID,
      credentialId: credential.id,
      baseUrl: null,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } } },
    });
  });
  ({ root } = build);
  const { member } = build;
  // A money-only limit: the token half is absent, so the open state must say so rather than print a null count. It is
  // wide enough that neither the build nor its landing line is stopped by it.
  await member.caller.buddy.setLimit({ sessionId: member.sessionId, limit: { tokens: null, usd: 5 } });

  const result = builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Check it." }));
  expect(result).toMatchObject({ end: "replied", steps: 3, spend: { tokens: 3 * STEP_TOKENS, costUsd: 0.75 } });

  await member.caller.buddy.compact({ sessionId: member.sessionId });
  const compaction = (await member.caller.buddy.transcript({ sessionId: member.sessionId })).find((entry) => entry.kind === "compaction");
  const lines = (compaction?.kind === "compaction" ? compaction.openState : "").split("\n");
  const head = (await member.caller.buddy.listSessions())[0]?.headSnapshotId;
  expect(lines[0]).toBe(`Session: build (${String(member.sessionId)})`);
  expect(lines[1]).toBe(`Head snapshot: ${String(head)}`);
  expect(lines[2]).toMatch(/^Latest bash run: exit 0, full output: logs \S+$/u);
  // A passing check and no failure after it is not a run: the line says the latest check passed.
  expect(lines[3]).toBe("Latest check: passed");
  expect(lines[4]).toBe("Pending approvals: none");
  // The priced spend carries the connection's own money beside the tokens, at the same four-place precision the
  // service's costs use, the three steps and the landing line; the money-only limit says it has no token half.
  expect(lines[5]).toBe(`Spent so far: ${String(4 * STEP_TOKENS)} tokens, $1.0000`);
  expect(lines[6]).toBe("Workspace limit: no token limit, $5.0000");
  expect(lines).toHaveLength(7);
});

test("a killed run's later call resumes as unknown even when an earlier step used the same call ids", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const two = (...scripts: readonly string[]): CorpusProviderCompletion => step(scripts.map((script) => ({ name: "bash", args: { script } })));
  using replies = finiteReplies("interrupted-two", [two("echo one", "echo two"), two("echo three", "echo four"), done("Carried on.")]);
  // The buddy database rejects the fourth tool entry: the first step's two answers and the second step's first are
  // stored, and its second answer never is. The corpus names calls by their index, so the second step's call ids are
  // the same two the first step used.
  using dying = await freshBuddyDb((client) => {
    let answers = 0;
    return {
      get closed(): boolean {
        return client.closed;
      },
      execute: async (statement) => {
        const answer = typeof statement !== "string" && (statement.args ?? []).some((arg) => typeof arg === "string" && arg.includes('"kind":"tool"'));
        if (answer) {
          answers += 1;
          if (answers === 4) {
            throw new Error("the process died before the later call's answer was stored");
          }
        }
        return await client.execute(statement);
      },
      batch: (statements) => client.batch(statements),
      migrate: (statements) => client.migrate(statements),
      close: (): void => {
        client.close();
      },
    };
  });
  await using build = await buildRoot(corpus(replies).execute, localModel, {}, { buddyDb: dying.db });
  const { root, member } = build;

  const { id } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Go." });
  expect(await runQueued(root, member.principal, id)).toMatchObject({ status: "failed" });
  expect(await kindsOf(member)).toStrictEqual(["user", "assistant", "tool", "tool", "assistant", "tool"]);

  // The resume answers the one call of the last step with no stored result, never an earlier step's answer to the same
  // id, and never the call whose answer did land.
  const { id: next } = await member.caller.buddy.send({ sessionId: member.sessionId, text: "Carry on." });
  expect(await runQueued(root, member.principal, next)).toMatchObject({ status: "succeeded" });
  const transcript = await member.caller.buddy.transcript({ sessionId: member.sessionId });
  const unknown = transcript.flatMap((entry) => (entry.kind === "tool" && entry.result.includes("may have run") ? [entry] : []));
  expect(unknown).toHaveLength(1);
  expect(JSON.parse(unknown[0]?.arguments ?? "null")).toStrictEqual({ script: "echo four" });
  const landed = transcript.flatMap((entry) => (entry.kind === "tool" && entry.arguments.includes("echo three") ? [entry] : []));
  expect(landed).toHaveLength(1);
  expect(landed[0]).toMatchObject({ isError: false });
});

test("a call in one step may edit text an earlier call in that same step showed", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // Both calls ride one reply. The write's own shown text belongs to the step, so the edit that follows it is accepted;
  // a per-call bookkeeping that forgot the step's earlier calls would call the edit unseen.
  using replies = finiteReplies("step-seen", [
    step([
      { name: "write", args: { path: "notes.md", content: "alpha\n" } },
      { name: "edit", args: { path: "notes.md", oldText: "alpha", newText: "beta" } },
    ]),
    done("Done."),
  ]);
  await using build = await buildRoot(corpus(replies).execute);
  const { root, member } = build;

  builtResult(await runBuild(root, member.principal, { sessionId: member.sessionId, text: "Go." }));

  const tools = (await member.caller.buddy.transcript({ sessionId: member.sessionId })).filter((entry) => entry.kind === "tool");
  expect(tools.map((entry) => [entry.name, entry.isError])).toStrictEqual([
    ["write", false],
    ["edit", false],
  ]);
  expect(present(tools[1]).result).not.toContain("not text you were shown");
});
