// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// @subject packages/server/src/domain/buddy/persistence/loop.ts
// The buddy's structured ask (D363) through the composed root, with the model scripted at its HTTP edge: a build that
// ends on `ask_user` raises `buddy-needs-input` and the status reads `asking` until the user replies; a running build
// reads `working`; a build the model provider failed ends as `provider-failed` and raises `buddy-model-unreachable`,
// with no failure mood, while a run of failed checks still ends as `failed-checks` and raises `buddy-build-failed`;
// a reply that only reads like a question raises nothing
// of the ask, because the host never reads the reply's prose. An ask may offer two to four answer choices, one
// recommended at most; they ride the call's arguments, never the notice, and a malformed list is refused by name.

import { spawn } from "node:child_process";
import { BUDDY_ASK_TOOL, BUDDY_EVENT_DEFS, BUDDY_MOOD_HOLD_MS, BUDDY_REACTION_FORMAT_NAME } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK } from "@orb/contracts/inference";
import type { NotificationEvent } from "@orb/contracts/notifications";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { FiniteReplies } from "@orb/testkit/iso";
import { finiteReplies } from "@orb/testkit/iso";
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
import { BUDDY_FAILED_CHECKS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { COMPACTION_FORMAT } from "#server/domain/buddy/substrate/prompt.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, compactionSummaryOf, runBuild } from "./build-run.ts";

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
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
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

test("a build that ends on the buddy's ask raises buddy-needs-input with ids only and reads asking until the user replies", SLOW, async () => {
  using replies = finiteReplies("ask", [ask(QUESTION), done("Showing Lisbon.")]);
  const { options } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);

  builtResult(await runBuild(root, principal, { sessionId, text: "Make me a weather plugin." }));
  const { items } = await caller.notifications.list();
  expect(items.map((item) => item.payload)).toStrictEqual([{ type: "buddy-needs-input", recipientUserId: principal.userId, sessionId }]);
  expect(await activity(caller)).toBe("asking");
  // The session itself is listed as the one waiting on the answer, which the Den's status chip reads.
  expect((await caller.buddy.listSessions()).map((listed) => [listed.id, listed.asking])).toStrictEqual([[sessionId, true]]);
  // The question stays in the session, where the transcript shows it as the call the buddy made.
  const last = (await caller.buddy.transcript({ sessionId })).at(-1);
  expect(last).toMatchObject({ kind: "tool", name: BUDDY_ASK_TOOL, isError: false, arguments: JSON.stringify({ question: QUESTION }) });
  // The model reads the ask as having run.
  expect(JSON.parse(last?.kind === "tool" ? last.result : "null")).toStrictEqual({ asked: true });

  // The user's reply starts the next build, which ends without an ask: the wait is over.
  builtResult(await runBuild(root, principal, { sessionId, text: "Lisbon." }));
  expect(await activity(caller)).toBe("idle");
  expect((await caller.buddy.listSessions()).map((listed) => listed.asking)).toStrictEqual([false]);
  expect(await buddyNotices(caller)).toStrictEqual(["buddy-build-landed", "buddy-needs-input"]);
});

test("a manual compaction after the ask keeps it asking; the user's reply is what clears it", SLOW, async () => {
  // The build after a compaction opens with its restatement step, which is offered no tools.
  using replies = finiteReplies("ask then compact", [
    ask(QUESTION),
    step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf("wait for the city.") }]),
    done("I asked which city."),
    done("Showing Lisbon."),
  ]);
  const { options } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);

  builtResult(await runBuild(root, principal, { sessionId, text: "Make me a weather plugin." }));
  await caller.buddy.compact({ sessionId });
  expect((await caller.buddy.transcript({ sessionId })).at(-1)).toMatchObject({ kind: "compaction", manual: true });
  expect(await activity(caller)).toBe("asking");

  builtResult(await runBuild(root, principal, { sessionId, text: "Lisbon." }));
  expect(await activity(caller)).toBe("idle");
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

test("an ask with answer choices ends the turn asking, carries the choices in its call, and a picked choice is the user's reply", SLOW, async () => {
  using replies = finiteReplies("ask choices", [askWith(CHOICES), done("Showing Porto.")]);
  const { options } = askEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await askBuddy(root);

  builtResult(await runBuild(root, principal, { sessionId, text: "Make me a weather plugin." }));
  expect(await activity(caller)).toBe("asking");
  const asked = (await caller.buddy.transcript({ sessionId })).at(-1);
  expect(asked).toMatchObject({ kind: "tool", name: BUDDY_ASK_TOOL, isError: false, arguments: JSON.stringify({ question: QUESTION, choices: CHOICES }) });
  // The notice still names ids only: the choices stay in the session, with the question.
  const { items } = await caller.notifications.list();
  expect(items.map((item) => item.payload)).toStrictEqual([{ type: "buddy-needs-input", recipientUserId: principal.userId, sessionId }]);

  // Picking a choice sends its label through the same door a typed reply takes.
  const picked = CHOICES[1].label;
  builtResult(await runBuild(root, principal, { sessionId, text: picked }));
  expect((await caller.buddy.transcript({ sessionId })).filter((entry) => entry.kind === "user").map((entry) => entry.text)).toStrictEqual([
    "Make me a weather plugin.",
    picked,
  ]);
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
