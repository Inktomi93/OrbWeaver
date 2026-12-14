// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// @subject packages/server/src/domain/buddy/verbs/agent-tools.ts
// @subject packages/server/src/domain/buddy/persistence/loop.ts
// The buddy's structured ask (D363, D370) through the composed root, with the model scripted at its HTTP edge: a build's
// ask holds its own turn, raises `buddy-needs-input` with ids only, and the user's answer resumes THAT build as the
// call's result — one workload row, never a second build; the status reads `asking` while the question is open; a
// build abandoned at its question ends `asked` and raises no second notice; a running build reads `working`; a build the
// model provider failed ends as `provider-failed` and raises `buddy-model-unreachable`, with no failure mood, while a run
// of failed checks still ends as `failed-checks` and raises `buddy-build-failed`; a reply that only reads like a question
// raises nothing of the ask, because the host never reads the reply's prose. An ask may offer two to four answer choices,
// one recommended at most; they ride the call's arguments, never the notice, and a malformed list is refused by name.

import { spawn } from "node:child_process";
import { BUDDY_ASK_TOOL, BUDDY_EVENT_DEFS } from "@orb/contracts/buddy";
import type { ToolCallId } from "@orb/contracts/chat";
import { mintToolCallId } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { NotificationEvent } from "@orb/contracts/notifications";
import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { FiniteReplies } from "@orb/testkit/iso";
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
  freshBuddyDb,
  freshDb,
} from "@orb/testkit/node/composed";
import type { BuddyLoopEntryWrite } from "#server/domain/buddy/contract/loop.ts";
import { BUDDY_FAILED_CHECKS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { beginBuild, selectBuild } from "#server/domain/buddy/persistence/builds.ts";
import { appendLoopEntries, sessionAsks, sessionWaits } from "#server/domain/buddy/persistence/loop.ts";
import { BUDDY_MOOD_HOLD_MS, BUDDY_REACTION_FORMAT_NAME } from "#server/domain/buddy/substrate/index.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild, runQueued, startBuild } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type BuddyActivity = Awaited<ReturnType<Caller["buddy"]["status"]>>["activity"];

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const QUESTION = "Which city should the weather plugin show?";

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const done = (text: string): CorpusProviderCompletion => step([], text);
const ask = (question: string): CorpusProviderCompletion => step([{ name: BUDDY_ASK_TOOL, args: { question } }]);
const bash = (script: string): CorpusProviderCompletion => step([{ name: "bash", args: { script } }]);
const writeFile = (path: string, content: string): CorpusProviderCompletion => step([{ name: "write", args: { path, content } }]);
// A build that fails its checks asks the familiar's own model for its line, answered on the forced tool or as JSON text.
const reacted = (line: string): CorpusProviderCompletion => step([{ name: BUDDY_REACTION_FORMAT_NAME, args: { line } }], JSON.stringify({ line }));

interface EdgeControl {
  /** Answer the next model call with a bad-request refusal: the request's fault, which the provider does not retry. */
  failNext: boolean;
  /** Answer every model call with a credentials refusal while set: the provider refusing the connection, which no
   *  retry repeats. A retried outage would wait on the harness clock between attempts. */
  credentialsRefused: boolean;
  /** Fail every model call as fetch fails when the endpoint's name does not resolve, while set. */
  unreachable: boolean;
  /** Read before each model call reaches the scripted model, while the build is live. */
  onCall: (() => Promise<void>) | undefined;
}

interface AskBuddy {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly sessionId: BuddyBranchId;
}

function askEdge(replies: FiniteReplies<CorpusProviderCompletion>): {
  readonly options: Parameters<typeof createServerHarness>[0];
  readonly control: EdgeControl;
} {
  const control: EdgeControl = { failNext: false, credentialsRefused: false, unreachable: false, onCall: undefined };
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      await control.onCall?.();
      if (control.unreachable) {
        // undici's own shape: a TypeError over the resolver's system error, which carries the code.
        throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND model.invalid"), { code: "ENOTFOUND" }) });
      }
      if (control.credentialsRefused) {
        return new Response(JSON.stringify({ error: { message: "scripted credentials refusal" } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      if (control.failNext) {
        control.failNext = false;
        return new Response(JSON.stringify({ error: { message: "scripted refusal" } }), { status: 400, headers: { "content-type": "application/json" } });
      }
    }
    return await provider.execute(request);
  };
  return { options: { pluginSpawn: spawn, providerFetch: edge, startJobs: false }, control };
}

// A member with a hatched buddy, its role bound to the scripted model, and one session.
async function askBuddy(root: ServerTestHarness): Promise<AskBuddy> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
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
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const sessionId = (await caller.buddy.startSession({ name: "asking" })).id;
  return { principal, caller, sessionId };
}

// The member's buddy notices, newest first.
async function buddyNotices(caller: Caller): Promise<readonly NotificationEvent["type"][]> {
  const { items } = await caller.notifications.list();
  return items.flatMap((item) => (item.payload.type.startsWith("buddy-") ? [item.payload.type] : []));
}

const activity = async (caller: Caller): Promise<BuddyActivity> => (await caller.buddy.status()).activity;

// The question's own notice is raised after the ask is published, so waiting on it is what makes the answer land in
// the open ask rather than in a second build.
async function waitingForTheQuestion(caller: Caller): Promise<void> {
  await expect.poll(async () => (await buddyNotices(caller))[0]).toBe("buddy-needs-input");
}

test("a build's ask holds its turn: the answer is the call's result and resumes the same build, one workload row", SLOW, async () => {
  using replies = finiteReplies("ask", [ask(QUESTION), done("Showing Lisbon.")]);
  const { options } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);

  const build = await startBuild(root, principal, { sessionId, text: "Make me a weather plugin." });
  await waitingForTheQuestion(caller);
  const { items } = await caller.notifications.list();
  expect(items.map((item) => item.payload)).toStrictEqual([{ type: "buddy-needs-input", recipientUserId: principal.userId, sessionId }]);
  expect(await activity(caller)).toBe("asking");
  // The session itself is listed as the one waiting on the answer, which the Den's status chip reads.
  expect((await caller.buddy.listSessions()).map((listed) => [listed.id, listed.asking])).toStrictEqual([[sessionId, true]]);
  // While the question is open the step's ask call has no tool entry: the record holds an unanswered ask, and the call
  // itself carries the question.
  const open = await caller.buddy.transcript({ sessionId });
  expect(open.flatMap((entry) => (entry.kind === "tool" ? [entry.name] : []))).toStrictEqual([]);
  const asked = open.flatMap((entry) => (entry.kind === "assistant" ? entry.calls : [])).find((call) => call.name === BUDDY_ASK_TOOL);
  expect(asked?.arguments).toBe(JSON.stringify({ question: QUESTION }));

  // The answer resumes THAT build: the same workload row, no second build, no queue line.
  const answered = await root.services.buddy.send({ principal, sessionId, text: "Lisbon." });
  expect(answered.id).toBe(build.id);
  expect(builtResult(await build.ran).end).toBe("replied");
  expect((await caller.workloads.list({ kind: BUDDY_BUILD_WORKLOAD_KIND })).map((listed) => listed.id)).toStrictEqual([build.id]);

  // The answer became the ask call's own result, and the model's next step ran in the same build. No second message
  // stands in for the answer.
  const after = await caller.buddy.transcript({ sessionId });
  const answeredCall = after.findLast((entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL);
  expect(answeredCall).toMatchObject({ kind: "tool", name: BUDDY_ASK_TOOL, isError: false, arguments: JSON.stringify({ question: QUESTION }) });
  expect(JSON.parse(answeredCall?.kind === "tool" ? answeredCall.result : "null")).toStrictEqual({ answer: "Lisbon." });
  expect(after.filter((entry) => entry.kind === "user").map((entry) => entry.text)).toStrictEqual(["Make me a weather plugin."]);
  expect(await activity(caller)).toBe("idle");
  expect((await caller.buddy.listSessions()).map((listed) => listed.asking)).toStrictEqual([false]);
  expect(await buddyNotices(caller)).toStrictEqual(["buddy-build-landed", "buddy-needs-input"]);
});

test("a build abandoned at its question ends asked, stores no answer, raises no second notice, and the next message starts a new build", SLOW, async () => {
  using replies = finiteReplies("ask abandoned", [ask(QUESTION)]);
  const { options } = askEdge(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...options, buddyDb: held.db });
  const { principal, caller, sessionId } = await askBuddy(root);

  const { id } = await root.services.buddy.send({ principal, sessionId, text: "Make me a weather plugin." });
  const ran = runQueued(root, principal, id);
  await waitingForTheQuestion(caller);
  await caller.workloads.cancel({ id });
  // The in-process cancel aborts the run's own signal at once, and the open wait ends with it, so the message below
  // finds no live ask. It comes before `ran` settles: an abort the wait cannot end leaves the ask open, and this send
  // would answer it and resume the cancelled build.
  const sent = await root.services.buddy.send({ principal, sessionId, text: "Lisbon." });
  expect(sent.id).not.toBe(id);
  await ran;

  // The ledger names the end the build reached: the question was abandoned, never answered.
  expect((await selectBuild(held.db, principal.userId, id))?.outcome).toBe("asked");
  // The dying ask's failed entry is not stored, so the question never reads as closed by an answer no turn read.
  expect(nonEmpty(await caller.buddy.transcript({ sessionId })).filter((entry) => entry.kind === "tool")).toStrictEqual([]);
  // It already told the user when the question opened; its end raises nothing new.
  expect(await buddyNotices(caller)).toStrictEqual(["buddy-needs-input"]);
  // The question stays on the record, so the user's next message is what closes it.
  expect(await activity(caller)).toBe("asking");
});

test("a question whose notice cannot be recorded still opens and holds its turn", SLOW, async () => {
  using replies = finiteReplies("ask notice fault", [ask(QUESTION), done("Showing Lisbon.")]);
  const { options } = askEdge(replies);
  // The main database refuses the question's own row: the ask must open anyway and wait on the answer, and the fault
  // must be on the record with the session it belongs to.
  using held = await freshDb((client) => ({
    get closed(): boolean {
      return client.closed;
    },
    execute: async (statement) => {
      const args = typeof statement === "string" ? [] : (statement.args ?? []);
      if (args.some((arg) => arg === "buddy-needs-input")) {
        throw new Error("the inbox is down");
      }
      return await client.execute(statement);
    },
    batch: (statements) => client.batch(statements),
    migrate: (statements) => client.migrate(statements),
    close: (): void => {
      client.close();
    },
  }));
  // The test record logs silently; the fault is read off the root's ring, so this root has to emit errors.
  await using root = await createServerHarness({ ...options, db: held.db, logLevel: "error" });
  const { principal, caller, sessionId } = await askBuddy(root);

  const { id } = await root.services.buddy.send({ principal, sessionId, text: "Make me a weather plugin." });
  const ran = runQueued(root, principal, id);
  // The ask is published before its notice is attempted, so wait on the fault's own record rather than the ask slot.
  const failures = (): readonly string[] =>
    root.observability.logLines(100).filter((line) => line.includes("the question's notice failed; the build still waits"));
  await expect.poll(failures, { timeout: 30_000 }).toHaveLength(1);
  expect(await activity(caller)).toBe("asking");
  // The failed row is no notice at all, and the build still waits: the question is the ask slot, not the inbox row.
  expect(await buddyNotices(caller)).toStrictEqual([]);
  expect(present(failures()[0])).toContain(sessionId);

  // The answer is still the call's result and resumes that same build.
  expect((await root.services.buddy.send({ principal, sessionId, text: "Lisbon." })).id).toBe(id);
  expect(builtResult(await ran).end).toBe("replied");
  expect(await buddyNotices(caller)).toStrictEqual(["buddy-build-landed"]);
});

test("an answer that wins as the build stops is the call's result, and the build ends cancelled, never asked", SLOW, async () => {
  using replies = finiteReplies("ask answered then cancelled", [ask(QUESTION), done("Showing Lisbon.")]);
  const { options, control } = askEdge(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...options, buddyDb: held.db });
  const { principal, caller, sessionId } = await askBuddy(root);
  // The asked step is the first model call; the answer's continuation is the second, and the cancel lands in that call,
  // so the answer is already the ask call's result while the build is still finishing.
  let calls = 0;
  let cancel: (() => Promise<unknown>) | undefined;
  // The status the ask slot reads at the moment the answer resumes the build, before the cancel lands on its next call.
  let activityAtResume: BuddyActivity | undefined;
  control.onCall = async (): Promise<void> => {
    calls += 1;
    if (calls === 2) {
      // The answer cleared the run's ask slot before it resumed the build: a slot left holding the settled ask would
      // read asking while the build works.
      activityAtResume = await activity(caller);
      await cancel?.();
    }
  };

  const { id } = await root.services.buddy.send({ principal, sessionId, text: "Make me a weather plugin." });
  cancel = (): Promise<unknown> => caller.workloads.cancel({ id });
  const ran = runQueued(root, principal, id);
  await waitingForTheQuestion(caller);
  expect((await root.services.buddy.send({ principal, sessionId, text: "Lisbon." })).id).toBe(id);
  await ran;
  // The cancel really landed after the answer resumed the build, and the resumed build never read asking.
  expect(calls).toBe(2);
  expect(activityAtResume).toBe("working");

  const answeredCall = (await caller.buddy.transcript({ sessionId })).findLast((entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL);
  expect(answeredCall).toMatchObject({ kind: "tool", name: BUDDY_ASK_TOOL, isError: false });
  expect(JSON.parse(answeredCall?.kind === "tool" ? answeredCall.result : "null")).toStrictEqual({ answer: "Lisbon." });
  // The answer closed the question, so the build's end is a cancel, not an abandonment at a question.
  expect((await selectBuild(held.db, principal.userId, id))?.outcome).toBe("cancelled");
  expect(await activity(caller)).toBe("idle");
});

test("a cancel that lands between the stored reply and its call opens no question", SLOW, async () => {
  // One reply: the stopped build never makes the second call. A plan the stopped build overdraws is the failure it
  // reports, so the mutant that opens the question anyway cannot pass by spending a reply no case scripted for it.
  using replies = finiteReplies("ask cancelled before the call", [ask(QUESTION)]);
  const { options } = askEdge(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...options, buddyDb: held.db });
  const { principal, caller, sessionId } = await askBuddy(root);

  const { id } = await root.services.buddy.send({ principal, sessionId, text: "Make me a weather plugin." });
  // The run's own stop signal, pulled at the one point between the stored step and the calls it holds: a step reports
  // its entries after they are written, and its calls run only after that report.
  const stop = new AbortController();
  const storedStep = (async (): Promise<void> => {
    for await (const event of root.app.workloadEvents.subscribeWorkloadEvents(id, stop.signal)) {
      if (event.type === "progress" && event.progress.message === "step 1") {
        stop.abort();
        return;
      }
    }
  })().then(
    () => undefined,
    () => undefined,
  );
  const ran = runQueued(root, principal, id, stop.signal);
  const first = await Promise.race([
    ran.then(() => "ended" as const),
    (async (): Promise<"asking" | "never"> => {
      // The notice is raised only after the ask is published, so a question that opened at all is visible here.
      await waitingForTheQuestion(caller);
      return "asking" as const;
    })().catch(() => "never" as const),
  ]);
  if (first === "asking") {
    // The stopped build opened the question anyway. Answer it so the run unwinds, then fail on that observation.
    await root.services.buddy.send({ principal, sessionId, text: "Lisbon." });
    await ran;
  }
  await storedStep;
  expect(first).toBe("ended");
  // The call never ran: the stored step keeps the question, no tool entry answered it, and the stop raised no notice.
  const stored = await caller.buddy.transcript({ sessionId });
  expect(stored.flatMap((entry) => (entry.kind === "tool" ? [entry.name] : []))).toStrictEqual([]);
  expect(await buddyNotices(caller)).toStrictEqual([]);
  expect((await selectBuild(held.db, principal.userId, id))?.outcome).toBe("asked");
});

test("the walk reads an open ask past a page of compactions, and a tool entry or a user's message closes it", async () => {
  using replies = finiteReplies("ask walk", []);
  const { options } = askEdge(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...options, buddyDb: held.db });
  const { principal, caller, sessionId } = await askBuddy(root);
  const agentUserId = await root.app.sessions.findAgentPrincipal(principal.userId);
  if (agentUserId === null) {
    throw new Error("the hatch made no agent principal");
  }
  const owner = { ownerUserId: principal.userId, agentUserId };
  const usage = { tokensIn: 100, tokensOut: 10, costUsd: null, costProvenance: "unrecorded" } as const;
  const compaction = { kind: "compaction" as const, summary: "Waiting on the city.", openState: "Waiting.", throughSeq: 1, manual: false, usage };
  const asked = (toolCallId: ToolCallId): Extract<BuddyLoopEntryWrite, { readonly kind: "assistant" }> => ({
    kind: "assistant",
    text: "",
    reasoning: [],
    calls: [{ toolCallId, name: BUDDY_ASK_TOOL, arguments: JSON.stringify({ question: QUESTION }) }],
    usage,
    restatement: false,
  });

  // The answer is newer than the step, so a whole page of compactions between them still lets the walk carry it across.
  const first = mintToolCallId("walk-open-ask");
  const firstScope = { ownerUserId: principal.userId, branchId: sessionId };
  await appendLoopEntries(
    held.db,
    { owner, branchId: sessionId },
    [{ kind: "user", text: "Make me a weather plugin." }, asked(first), compaction, compaction, compaction, compaction, compaction],
    1,
  );
  expect(await sessionAsks(held.db, firstScope)).toBe(true);
  await appendLoopEntries(
    held.db,
    { owner, branchId: sessionId },
    [
      {
        kind: "tool",
        toolCallId: first,
        name: BUDDY_ASK_TOOL,
        arguments: JSON.stringify({ question: QUESTION }),
        result: JSON.stringify({ answer: "Lisbon." }),
        isError: false,
        seen: [],
        asked: [],
        ran: [],
        checks: [],
      },
    ],
    2,
  );
  expect(await sessionAsks(held.db, firstScope)).toBe(false);

  // A user's message newer than the step is a build that moved on, which closes its question with no answer stored.
  const second = (await caller.buddy.startSession({ name: "walk" })).id;
  const secondScope = { ownerUserId: principal.userId, branchId: second };
  await appendLoopEntries(
    held.db,
    { owner, branchId: second },
    [{ kind: "user", text: "Make me a plugin." }, asked(mintToolCallId("walk-closed-by-user")), compaction],
    3,
  );
  expect(await sessionAsks(held.db, secondScope)).toBe(true);
  await appendLoopEntries(held.db, { owner, branchId: second }, [{ kind: "user", text: "Never mind." }], 4);
  expect(await sessionAsks(held.db, secondScope)).toBe(false);

  const usageRow = { tokensIn: 1, tokensOut: 1, costUsd: null, costProvenance: "unrecorded" } as const;
  const refused = { kind: "compaction-refused" as const, manual: false, usage: usageRow };
  const answer = (toolCallId: ToolCallId): BuddyLoopEntryWrite => ({
    kind: "tool",
    toolCallId,
    name: BUDDY_ASK_TOOL,
    arguments: JSON.stringify({ question: QUESTION }),
    result: JSON.stringify({ answer: "Lisbon." }),
    isError: false,
    seen: [],
    asked: [],
    ran: [],
    checks: [],
  });

  // The user's message is on the newest page and the ask sits on the page after it: the message still closes the question.
  const boundary = (await caller.buddy.startSession({ name: "walk boundary" })).id;
  await appendLoopEntries(
    held.db,
    { owner, branchId: boundary },
    [asked(mintToolCallId("walk-user-next-page")), compaction, compaction, compaction, compaction, { kind: "user", text: "Never mind." }],
    5,
  );
  expect(await sessionAsks(held.db, { ownerUserId: principal.userId, branchId: boundary })).toBe(false);

  // The answer is the oldest row of a step-less page and its ask is on the page after it: the walk carries it across.
  const carried = (await caller.buddy.startSession({ name: "walk carried" })).id;
  const carriedCall = mintToolCallId("walk-carried");
  await appendLoopEntries(held.db, { owner, branchId: carried }, [asked(carriedCall), answer(carriedCall), compaction, compaction, compaction], 6);
  expect(await sessionAsks(held.db, { ownerUserId: principal.userId, branchId: carried })).toBe(false);

  // A wire that numbers its calls per completion reuses an id on the next round. Only a tool entry NEWER than the step
  // answers it, so the older round's answer below the newest ask leaves that ask open.
  const reused = (await caller.buddy.startSession({ name: "walk reused id" })).id;
  const reusedCall = mintToolCallId("walk-reused");
  await appendLoopEntries(held.db, { owner, branchId: reused }, [asked(reusedCall), answer(reusedCall), asked(reusedCall)], 8);
  expect(await sessionAsks(held.db, { ownerUserId: principal.userId, branchId: reused })).toBe(true);

  // A page too short to hold an assistant step, and with no user message, is a record that is not waiting.
  const short = (await caller.buddy.startSession({ name: "walk short" })).id;
  await appendLoopEntries(held.db, { owner, branchId: short }, [refused], 7);
  expect(await sessionAsks(held.db, { ownerUserId: principal.userId, branchId: short })).toBe(false);
});

test("a non-ask call is no question, a live pending ask waits without a record, and an empty append writes nothing", async () => {
  using replies = finiteReplies("ask walk edges", []);
  const { options } = askEdge(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...options, buddyDb: held.db });
  const { principal, caller, sessionId } = await askBuddy(root);
  const agentUserId = await root.app.sessions.findAgentPrincipal(principal.userId);
  if (agentUserId === null) {
    throw new Error("the hatch made no agent principal");
  }
  const owner = { ownerUserId: principal.userId, agentUserId };
  const scope = { ownerUserId: principal.userId, branchId: sessionId };
  const usageRow = { tokensIn: 1, tokensOut: 1, costUsd: null, costProvenance: "unrecorded" } as const;

  // A recorded step whose call is not the ask tool is a build at work, never one waiting on its user.
  await appendLoopEntries(
    held.db,
    { owner, branchId: sessionId },
    [
      {
        kind: "assistant",
        text: "",
        reasoning: [],
        calls: [{ toolCallId: mintToolCallId("walk-bash"), name: "bash", arguments: "{}" }],
        usage: usageRow,
        restatement: false,
      },
    ],
    8,
  );
  expect(await sessionAsks(held.db, scope)).toBe(false);

  // The live half holds a question the record cannot show: the same branch waits with no ask entry at all.
  const empty = (await caller.buddy.startSession({ name: "walk empty" })).id;
  const emptyScope = { ownerUserId: principal.userId, branchId: empty };
  expect(await sessionWaits(held.db, new Map([[empty, { pendingAsk: { question: QUESTION } }]]), emptyScope)).toBe(true);
  expect(await sessionWaits(held.db, new Map(), emptyScope)).toBe(false);

  // Appending no entries writes none and reads back as none.
  await expect(appendLoopEntries(held.db, { owner, branchId: empty }, [], 9)).resolves.toStrictEqual([]);
  await expect(appendLoopEntries(held.db, { owner, branchId: empty }, [], 10)).resolves.toStrictEqual([]);
});

test("a running build reads working, and idle once it ends", SLOW, async () => {
  using replies = finiteReplies("working", [done("Done.")]);
  const { options, control } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);
  const seen: BuddyActivity[] = [];
  control.onCall = async (): Promise<void> => {
    seen.push(await activity(caller));
  };

  expect(await activity(caller)).toBe("idle");
  builtResult(await runBuild(root, principal, { sessionId, text: "Say hello." }));
  expect(seen).toStrictEqual(["working"]);
  expect(await activity(caller)).toBe("idle");
});

test("a build whose runner is gone still reads working until its row ends", async () => {
  using replies = finiteReplies("open build", []);
  const { options } = askEdge(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...options, buddyDb: held.db });
  const { principal, caller, sessionId } = await askBuddy(root);
  const agentUserId = await root.app.sessions.findAgentPrincipal(principal.userId);
  if (agentUserId === null) {
    throw new Error("the hatch made no agent principal");
  }
  // A restart leaves the row and loses the in-memory run: the row alone is what makes the build read working.
  await beginBuild(held.db, {
    owner: { ownerUserId: principal.userId, agentUserId },
    workloadId: root.idSource.typeId(ID_PREFIX.workload),
    branchId: sessionId,
    preamble: () => Promise.resolve(""),
    entries: [],
    at: root.clock.now(),
  });
  expect(await activity(caller)).toBe("working");
});

test("a live build is working for its own user and never for another's", SLOW, async () => {
  using replies = finiteReplies("foreign run", [done("Done.")]);
  const { options, control } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);
  const neighbour = await root.actor();
  const neighbourCaller = await root.internalCallerFor(neighbour.id);
  await neighbourCaller.buddy.hatch({ grants: [], connectionId: await buddyModel(neighbourCaller) });
  let mine: BuddyActivity | undefined;
  let peer: BuddyActivity | undefined;
  control.onCall = async (): Promise<void> => {
    mine = await activity(caller);
    peer = await activity(neighbourCaller);
  };
  builtResult(await runBuild(root, principal, { sessionId, text: "Say hello." }));
  expect(mine).toBe("working");
  expect(peer).toBe("idle");
});

test(
  "a provider refusing the connection ends the build as provider-failed with its own notice and no failure mood; failed checks and a bad request still fail",
  SLOW,
  async () => {
    using replies = finiteReplies("provider failed", [
      writeFile("main.ts", 'const count: number = "three";\nexport { count };\n'),
      ...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => bash("check")),
      reacted("Oh no."),
    ]);
    const { options, control } = askEdge(replies);
    await using root = await createServerHarness(options);
    const { principal, caller, sessionId } = await askBuddy(root);

    // The control: the user's own code failing its checks is a broken build, and the buddy takes it hard.
    expect(builtResult(await runBuild(root, principal, { sessionId, text: "Make a plugin." })).end).toBe("failed-checks");
    expect(await buddyNotices(caller)).toStrictEqual(["buddy-build-failed"]);
    expect((await caller.buddy.companion()).mood).toBe(BUDDY_EVENT_DEFS.failed.mood);

    // The provider refusing the connection is not the build's fault: its own end, its own notice, and no failure mood.
    // The failed checks' mood holds against a milder one, so the hold passes first and the mood shows only this build.
    root.clock.advance(BUDDY_MOOD_HOLD_MS);
    control.credentialsRefused = true;
    expect(builtResult(await runBuild(root, principal, { sessionId, text: "Try again." })).end).toBe("provider-failed");
    control.credentialsRefused = false;
    expect(await buddyNotices(caller)).toStrictEqual(["buddy-model-unreachable", "buddy-build-failed"]);
    expect((await caller.buddy.companion()).mood).toBe(BUDDY_EVENT_DEFS["build-started"].mood);
    expect(await activity(caller)).toBe("idle");

    // An endpoint whose name does not resolve is the model out of reach too, never a failed build.
    control.unreachable = true;
    expect(builtResult(await runBuild(root, principal, { sessionId, text: "And again." })).end).toBe("provider-failed");
    control.unreachable = false;
    expect(await buddyNotices(caller)).toStrictEqual(["buddy-model-unreachable", "buddy-model-unreachable", "buddy-build-failed"]);

    // A request the provider refuses as malformed is the host's own fault, so it stays a failed build.
    control.failNext = true;
    expect((await runBuild(root, principal, { sessionId, text: "Once more." })).status).toBe("failed");
    expect(await buddyNotices(caller)).toStrictEqual(["buddy-build-failed", "buddy-model-unreachable", "buddy-model-unreachable", "buddy-build-failed"]);
    expect((await caller.buddy.companion()).mood).toBe(BUDDY_EVENT_DEFS.failed.mood);
  },
);

test("a plain reply that reads like a question raises buddy-build-landed, never buddy-needs-input", SLOW, async () => {
  using replies = finiteReplies("prose question", [done("Which city do you want? Tell me and I will build it.")]);
  const { options } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);

  builtResult(await runBuild(root, principal, { sessionId, text: "Make me a weather plugin." }));
  expect(await buddyNotices(caller)).toStrictEqual(["buddy-build-landed"]);
  expect(await activity(caller)).toBe("idle");
});

const CHOICES = [{ label: "Lisbon", recommended: true }, { label: "Porto" }] as const;
const askWith = (choices: readonly { readonly label: string; readonly recommended?: boolean }[]): CorpusProviderCompletion =>
  step([{ name: BUDDY_ASK_TOOL, args: { question: QUESTION, choices } }]);

test("an ask's choices ride its own call, and a picked choice is the answer the same build resumes with", SLOW, async () => {
  using replies = finiteReplies("ask choices", [askWith(CHOICES), done("Showing Porto.")]);
  const { options } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);

  const build = await startBuild(root, principal, { sessionId, text: "Make me a weather plugin." });
  await waitingForTheQuestion(caller);
  expect(await activity(caller)).toBe("asking");
  // The choices stay in the session, on the call the question opened; the notice still names ids only.
  const open = await caller.buddy.transcript({ sessionId });
  const asked = open.flatMap((entry) => (entry.kind === "assistant" ? entry.calls : [])).find((call) => call.name === BUDDY_ASK_TOOL);
  expect(asked?.arguments).toBe(JSON.stringify({ question: QUESTION, choices: CHOICES }));
  const { items } = await caller.notifications.list();
  expect(items.map((item) => item.payload)).toStrictEqual([{ type: "buddy-needs-input", recipientUserId: principal.userId, sessionId }]);

  // Picking a choice sends its label through the same door a typed answer takes: the answer, not a new message.
  const picked = CHOICES[1].label;
  expect((await root.services.buddy.send({ principal, sessionId, text: picked })).id).toBe(build.id);
  expect(builtResult(await build.ran).end).toBe("replied");
  const after = await caller.buddy.transcript({ sessionId });
  const answeredCall = after.findLast((entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL);
  expect(JSON.parse(answeredCall?.kind === "tool" ? answeredCall.result : "null")).toStrictEqual({ answer: picked });
  expect(after.filter((entry) => entry.kind === "user").map((entry) => entry.text)).toStrictEqual(["Make me a weather plugin."]);
  expect(await activity(caller)).toBe("idle");
});

test("an ask whose choices are too many, too few, twice recommended or repeated is refused by name and never reads asking", SLOW, async () => {
  // Each malformed list, and the words its refusal names it by. The bounds are the schema's own; the two rules a JSON
  // schema cannot state are the host's.
  const malformed = [
    { choices: [{ label: "Lisbon" }, { label: "Porto" }, { label: "Faro" }, { label: "Braga" }, { label: "Évora" }], names: "choices: Too big" },
    { choices: [{ label: "Lisbon" }], names: "choices: Too small" },
    {
      choices: [
        { label: "Lisbon", recommended: true },
        { label: "Porto", recommended: true },
      ],
      names: "choices: mark at most one choice recommended",
    },
    { choices: [{ label: "Lisbon" }, { label: "Lisbon" }], names: "choices: each choice needs a label of its own" },
  ];
  using replies = finiteReplies("ask malformed", [...malformed.flatMap(({ choices }) => [askWith(choices), done("I will ask again later.")])]);
  const { options } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);

  for (const { choices, names } of malformed) {
    builtResult(await runBuild(root, principal, { sessionId, text: "Make me a weather plugin." }));
    const refused = (await caller.buddy.transcript({ sessionId })).findLast((entry) => entry.kind === "tool");
    expect(refused, names).toMatchObject({ kind: "tool", name: BUDDY_ASK_TOOL, isError: true, result: expect.stringContaining(names) });
    // A refused ask ends nothing: the turn goes on to the buddy's reply, and the status never reads asking.
    expect(await activity(caller), JSON.stringify(choices)).toBe("idle");
  }
  expect(await buddyNotices(caller)).not.toContain("buddy-needs-input");
});
