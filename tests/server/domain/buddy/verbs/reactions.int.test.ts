// @subject packages/server/src/domain/buddy/verbs/react.ts
// @subject packages/server/src/domain/buddy/persistence/reactions.ts
// @subject packages/server/src/domain/buddy/substrate/reactions.ts
// The familiar's reaction lines through the composed root and the tRPC door, with the model scripted at its HTTP edge.
// A host event says at most one line, kept in the history: a pool line by default, and the familiar's own model's line,
// as structured output, only where a build ended. One line per user per cooldown, a failure skips the cooldown, one
// event says one line, the user can turn lines off, a model line is a model call in its workspace and draws on the
// workspace's limit (D364), and no line is ever sent back to the model.

import { spawn } from "node:child_process";
import type { BuddyFood, BuddyPet, BuddyReactionView } from "@orb/contracts/buddy";
import { BUDDY_ASK_TOOL, BUDDY_EVENT_DEFS, BUDDY_FOODS, BUDDY_PET_DEFAULT, BUDDY_REACTION_COOLDOWN_MS, buddyFavouriteFood } from "@orb/contracts/buddy";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import { buddyReactions } from "@orb/db";
import { SECRET_SHAPE_MARKER } from "@orb/kit/secret-redaction";
import type { FiniteReplies } from "@orb/testkit/iso";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  refuseWrites,
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { BUDDY_REACTION_HISTORY_MAX } from "#server/domain/buddy/codec/index.ts";
import { BUDDY_FAILED_CHECKS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { BUDDY_MOOD_DECAY_MS } from "#server/domain/buddy/substrate/index.ts";
import { reactionHappened } from "#server/domain/buddy/substrate/reactions.ts";
import { buildDetail, buildEndWhy } from "#server/domain/buddy/verbs/loop.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild, runQueued } from "./build-run.ts";

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
// A treat of a food the pet does not favour: the plain `fed`, whatever the pick.
const plainTreat = (pet: BuddyPet): { readonly food: BuddyFood } => ({
  food: BUDDY_FOODS.find((food) => food !== buddyFavouriteFood(pet)) ?? BUDDY_FOODS[0],
});
const TREAT = plainTreat(BUDDY_PET_DEFAULT);
const USAGE = { promptTokens: 100, completionTokens: 10 };
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;

type Reply = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
// A structured-output answer: the payload rides the vehicle the request planned, a forced tool call or the JSON text.
interface Payload {
  readonly payload: string;
}
// A step the model takes a whole cooldown to answer, as a real build's step takes minutes.
interface Slow {
  readonly slow: Reply;
}
const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): Reply => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const done = (text: string): Reply => step([], text);
const shell = (script: string): Reply => step([{ name: "bash", args: { script } }]);
const ask = (question: string): Reply => step([{ name: BUDDY_ASK_TOOL, args: { question } }]);
const said = (value: unknown): Payload => ({ payload: JSON.stringify(value) });
const slow = (reply: Reply): Slow => ({ slow: reply });
/** A sentence as it rides a JSON request body, so a substring assertion reads the text the model is handed. */
const escaped = (text: string): string => JSON.stringify(text).slice(1, -1);

const bodySchema = z.object({
  ["tool_choice"]: z.union([z.string(), z.object({ function: z.object({ name: z.string() }) })]).optional(),
  temperature: z.number().optional(),
});
const forcedToolOf = (body: string): string | null => {
  const choice = bodySchema.parse(JSON.parse(body)).tool_choice;
  return choice === undefined || typeof choice === "string" ? null : choice.function.name;
};

interface Edge {
  readonly options: Parameters<typeof createServerHarness>[0];
  /** Every chat request that reached the wire, as its body. */
  readonly sent: readonly string[];
  /** Answer `count` model calls with a refusal the provider does not retry, once `after` more calls have passed. */
  readonly refusals: { count: number; after: number };
  /** The root's clock, which a slow step moves; the case hands it over once the root exists. */
  readonly clock: { advance: (ms: number) => void };
}

// The model's HTTP edge over a finite reply plan.
function edgeOver(replies: FiniteReplies<Reply | Payload | Slow>): Edge {
  const sent: string[] = [];
  const refusals = { count: 0, after: 0 };
  const clock: Edge["clock"] = {
    advance: () => {
      throw new Error("a slow step ran before the case handed the edge its root's clock");
    },
  };
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      const next = replies.take();
      if ("slow" in next) {
        clock.advance(BUDDY_REACTION_COOLDOWN_MS);
        return next.slow;
      }
      if (!("payload" in next)) {
        return next;
      }
      const forced = forcedToolOf(body);
      return forced === null ? done(next.payload) : { text: "", toolCalls: [{ name: forced, argumentsJson: next.payload }], usage: USAGE };
    },
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      sent.push(await request.clone().text());
      if (refusals.after > 0) {
        refusals.after -= 1;
      } else if (refusals.count > 0) {
        refusals.count -= 1;
        return new Response(JSON.stringify({ error: { message: "scripted refusal" } }), { status: 400, headers: { "content-type": "application/json" } });
      }
    }
    return await provider.execute(request);
  };
  return { options: { pluginSpawn: spawn, providerFetch: edge, startJobs: false }, sent, refusals, clock };
}

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

interface Familiar {
  readonly caller: Caller;
  readonly principal: Awaited<ReturnType<ServerTestHarness["principalFor"]>>;
  readonly sessionId: Awaited<ReturnType<Caller["buddy"]["startSession"]>>["id"];
}

const SESSION = "lantern";

async function hatched(root: ServerTestHarness, edge?: Edge): Promise<Familiar> {
  if (edge !== undefined) {
    edge.clock.advance = (ms): void => {
      root.clock.advance(ms);
    };
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const sessionId = (await caller.buddy.startSession({ name: SESSION })).id;
  return { caller, principal: await root.principalFor(member.id), sessionId };
}

const reactionsOf = async (familiar: Familiar): Promise<readonly BuddyReactionView[]> => (await familiar.caller.buddy.companion()).reactions;
const eventsOf = async (familiar: Familiar): Promise<readonly string[]> => (await reactionsOf(familiar)).map((reaction) => reaction.event);

test("a feed says a pool line in the bubble and keeps it; a second inside the cooldown says nothing, and past it speaks again", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const familiar = await hatched(root);
  await expect(familiar.caller.buddy.companion()).resolves.toMatchObject({ reaction: null, reactions: [] });

  await familiar.caller.buddy.feed(TREAT);
  const first = await familiar.caller.buddy.companion();
  expect(first.reaction).toMatchObject({ event: "fed", source: "pool" });
  expect(first.reaction?.line).toMatch(/\S/u);
  expect(first.reactions).toStrictEqual([first.reaction]);

  // Inside the cooldown the feed still moves the familiar, and says nothing.
  root.clock.advance(BUDDY_REACTION_COOLDOWN_MS - 1);
  await familiar.caller.buddy.feed(TREAT);
  const cooling = await familiar.caller.buddy.companion();
  expect(cooling.bond.xp).toBe(2 * BUDDY_EVENT_DEFS.fed.xp);
  expect(cooling.reactions).toHaveLength(1);

  root.clock.advance(1);
  await familiar.caller.buddy.feed(TREAT);
  const after = await familiar.caller.buddy.companion();
  expect(after.reactions).toHaveLength(2);
  expect(after.reactions[0]).toMatchObject({ event: "fed", at: root.clock.now() });
  expect(after.reaction).toStrictEqual(after.reactions[0]);
});

test("with reactions off a feed moves the familiar and says nothing; turned back on, the next feed speaks", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const familiar = await hatched(root);
  await familiar.caller.settings.updateUserSettingsSection({ section: "buddy", patch: { reactions: false } });
  await familiar.caller.buddy.feed(TREAT);
  const quiet = await familiar.caller.buddy.companion();
  expect(quiet.mood).toBe(BUDDY_EVENT_DEFS.fed.mood);
  expect(quiet.reactions).toStrictEqual([]);

  await familiar.caller.settings.updateUserSettingsSection({ section: "buddy", patch: { reactions: true } });
  await familiar.caller.buddy.feed(TREAT);
  await expect(eventsOf(familiar)).resolves.toStrictEqual(["fed"]);
});

test("the history keeps the newest lines up to its cap, and the bubble's line goes once the mood it came with decays", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const familiar = await hatched(root);
  const firstAt = root.clock.now();
  for (let index = 0; index <= BUDDY_REACTION_HISTORY_MAX; index += 1) {
    await familiar.caller.buddy.feed(TREAT);
    root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  }
  const full = await familiar.caller.buddy.companion();
  expect(full.reactions).toHaveLength(BUDDY_REACTION_HISTORY_MAX);
  // The oldest feed's line went; the second feed's is the oldest kept.
  expect(full.reactions.at(-1)?.at).toBe(firstAt + BUDDY_REACTION_COOLDOWN_MS);
  expect(full.reaction).toStrictEqual(full.reactions[0]);
  root.clock.advance(BUDDY_MOOD_DECAY_MS);
  const settled = await familiar.caller.buddy.companion();
  expect(settled.mood).toBe("content");
  expect(settled.reaction).toBeNull();
  expect(settled.reactions).toHaveLength(BUDDY_REACTION_HISTORY_MAX);
});

test("a landed build's line is the familiar's own model's, cleaned, counted against the workspace and never sent back", SLOW, async () => {
  const key = ["sk", "-", "or", "-", "v1", "-", "a1b2c3d4".repeat(6)].join("");
  // The model marks an action in asterisks, as a roleplay reply does; the bubble shows plain text, so the marks go.
  using replies = finiteReplies("reaction-model", [slow(done("Done.")), said({ line: `*wags* We  did\nit! ${key}` }), done("Hello.")]);
  const edge = edgeOver(replies);
  await using root = await createServerHarness(edge.options);
  const familiar = await hatched(root, edge);
  const limit = { tokens: 100 * STEP_TOKENS, usd: null };
  await familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit });
  builtResult(await runBuild(root, familiar.principal, { sessionId: familiar.sessionId, text: "Build me a lantern." }));
  expect(edge.sent).toHaveLength(2);
  // The familiar's model is told what happened from the host's own records: the landed prompt, then exactly the session
  // its user named — and no word of a reason a landed build does not have.
  expect(edge.sent[1]).toContain(escaped(present(reactionHappened("landed", buildDetail(SESSION, buildEndWhy("replied"))))));
  // The call samples at the reaction's own posture, not whatever the connection defaults to.
  expect(bodySchema.parse(JSON.parse(edge.sent[1] ?? "{}")).temperature).toBe(SIDE_GEN_POSTURES.buddy_reaction.temperature);
  const line = `wags We did it! ${SECRET_SHAPE_MARKER}`;
  const companion = await familiar.caller.buddy.companion();
  expect(companion.reaction).toMatchObject({ event: "landed", source: "model", line });
  expect(companion.reactions.map((reaction) => reaction.event)).toStrictEqual(["landed", "build-started"]);
  // The reaction's call is a model call in the workspace, so the workspace counts it beside the build's own step.
  await expect(familiar.caller.buddy.budget({ sessionId: familiar.sessionId })).resolves.toMatchObject({
    workspace: { limit, spent: { tokens: 2 * STEP_TOKENS } },
  });
  // A chat turn sends what the user said and none of the lines the familiar said.
  await familiar.caller.buddy.chat({ text: "What did we build?" });
  expect(edge.sent).toHaveLength(3);
  expect(edge.sent[2]).toContain("What did we build?");
  for (const reaction of companion.reactions) {
    expect(edge.sent[2]).not.toContain(reaction.line);
  }
});

test(
  "a workspace that has spent its limit says a landed build's pool line with no model call; raised, the next landing is the model's and counted",
  SLOW,
  async () => {
    // The plan holds the first build's step, then the second build's step and its reaction line: a reaction call the first
    // build made would take the second build's step, and the plan's end would refuse the second line.
    using replies = finiteReplies("reaction-limit", [slow(done("Done.")), slow(done("Again.")), said({ line: "Lit again!" })]);
    const edge = edgeOver(replies);
    await using root = await createServerHarness(edge.options);
    const familiar = await hatched(root, edge);
    // The build's one step spends the whole limit, so the workspace has spent it when the build lands.
    await familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit: { tokens: STEP_TOKENS, usd: null } });

    builtResult(await runBuild(root, familiar.principal, { sessionId: familiar.sessionId, text: "Build me a lantern." }));

    expect(edge.sent).toHaveLength(1);
    await expect(reactionsOf(familiar)).resolves.toMatchObject([{ event: "landed", source: "pool" }, { event: "build-started" }]);
    await expect(familiar.caller.buddy.budget({ sessionId: familiar.sessionId })).resolves.toMatchObject({
      workspace: { limit: { tokens: STEP_TOKENS, usd: null }, spent: { tokens: STEP_TOKENS } },
    });

    // The control: the same workspace with its limit raised says the next landing from the familiar's model, and counts it.
    const raised = { tokens: 10 * STEP_TOKENS, usd: null };
    await familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit: raised });
    builtResult(await runBuild(root, familiar.principal, { sessionId: familiar.sessionId, text: "Again." }));
    expect(edge.sent).toHaveLength(3);
    await expect(reactionsOf(familiar)).resolves.toMatchObject([
      { event: "landed", source: "model", line: "Lit again!" },
      { event: "landed", source: "pool" },
      { event: "build-started" },
    ]);
    await expect(familiar.caller.buddy.budget({ sessionId: familiar.sessionId })).resolves.toMatchObject({
      workspace: { limit: raised, spent: { tokens: 3 * STEP_TOKENS } },
    });
  },
);

test("a build that fails speaks inside the cooldown, from the pool, with no second call to the model that failed it", SLOW, async () => {
  using replies = finiteReplies("reaction-failed", []);
  const edge = edgeOver(replies);
  await using root = await createServerHarness(edge.options);
  const familiar = await hatched(root, edge);
  await familiar.caller.buddy.feed(TREAT);
  // The provider refuses the build's request as malformed, so the build fails.
  edge.refusals.count = 1;
  const { id } = await familiar.caller.buddy.send({ sessionId: familiar.sessionId, text: "Build me a lantern." });
  const row = await runQueued(root, familiar.principal, id);
  expect(row.status).toBe("failed");
  // Only the build's request reached the model.
  expect(edge.sent).toHaveLength(1);
  expect(edge.refusals.count).toBe(0);
  // The build's start fell inside the feed's cooldown and said nothing; its failure spoke anyway.
  const reactions = await reactionsOf(familiar);
  expect(reactions.map((reaction) => reaction.event)).toStrictEqual(["failed", "fed"]);
  expect(reactions[0]?.source).toBe("pool");
});

test("a build that ran out of checks asks for its line with the reason and the session it ran in", SLOW, async () => {
  using replies = finiteReplies("reaction-failed-checks", [
    step([{ name: "write", args: { path: "main.ts", content: 'const count: number = "three";\nexport { count };\n' } }]),
    ...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => shell("check")),
    said({ line: "That did not build." }),
  ]);
  const edge = edgeOver(replies);
  await using root = await createServerHarness(edge.options);
  const familiar = await hatched(root, edge);

  const result = builtResult(await runBuild(root, familiar.principal, { sessionId: familiar.sessionId, text: "Build me a lantern." }));

  expect(result).toMatchObject({ end: "failed-checks", steps: 1 + BUDDY_FAILED_CHECKS_MAX });
  // The reason and where it ran come from END_EVENT and the session row, never from the model's prose.
  const failedAsk = edge.sent.filter((body) => body.includes("just failed."));
  expect(failedAsk).toHaveLength(1);
  expect(failedAsk[0] ?? "").toContain(escaped(present(reactionHappened("failed", buildDetail(SESSION, buildEndWhy("failed-checks"))))));
  const reactions = await reactionsOf(familiar);
  expect(reactions.map((reaction) => reaction.event)).toStrictEqual(["failed", "build-started"]);
  expect(reactions[0]).toMatchObject({ event: "failed", source: "model", line: "That did not build." });
});

test("a landed build whose familiar's model refuses its line says the pool's line", SLOW, async () => {
  using replies = finiteReplies("reaction-refused", [slow(done("Done."))]);
  const edge = edgeOver(replies);
  await using root = await createServerHarness(edge.options);
  const familiar = await hatched(root, edge);
  // The build's own step passes; the reaction's call is refused.
  edge.refusals.count = 1;
  edge.refusals.after = 1;
  builtResult(await runBuild(root, familiar.principal, { sessionId: familiar.sessionId, text: "Build me a lantern." }));
  expect(edge.sent).toHaveLength(2);
  expect(edge.refusals.count).toBe(0);
  const companion = await familiar.caller.buddy.companion();
  expect(companion.reaction).toMatchObject({ event: "landed", source: "pool" });
  expect(companion.reactions.map((reaction) => reaction.event)).toStrictEqual(["landed", "build-started"]);
});

test("a landed build whose model line the database refuses logs it and says the pool's line", SLOW, async () => {
  const refusal = "the model reaction line's write is refused";
  using replies = finiteReplies("reaction-model-refused", [slow(done("Done.")), said({ line: "Wags, we did it." })]);
  const edge = edgeOver(replies);
  // The ring feeds at the record's level, and an error line is what this case reads.
  await using root = await createServerHarness({ ...edge.options, logLevel: "error" });
  const familiar = await hatched(root, edge);
  // Only the model's line is refused; the fallback the catch says must still land, so the trigger names its source.
  await using _refused = await refuseWrites(root.db, { table: buddyReactions, event: "INSERT", when: "NEW.source = 'model'", message: refusal });
  builtResult(await runBuild(root, familiar.principal, { sessionId: familiar.sessionId, text: "Build me a lantern." }));
  const companion = await familiar.caller.buddy.companion();
  expect(companion.reaction).toMatchObject({ event: "landed", source: "pool" });
  expect(companion.reactions.map((reaction) => reaction.event)).toStrictEqual(["landed", "build-started"]);
  // The catch names the event whose line it replaced, so a bare fault and a wrong event both fail here.
  const logs = root.observability.logLines(100);
  expect(logs.some((line) => line.includes("buddy: the familiar's model line failed; it says the pool line") && line.includes('"event":"landed"'))).toBe(true);
});

test("a build holding its question says no line of a landed build; the answer that lands it does", SLOW, async () => {
  using replies = finiteReplies("reaction-ask", [slow(ask("Which city?")), slow(done("Showing Lisbon.")), said({ line: "Lisbon it is!" })]);
  const edge = edgeOver(replies);
  await using root = await createServerHarness(edge.options);
  const familiar = await hatched(root, edge);
  // The question is raised after its ask is published, so waiting on it is what makes the answer land in the open ask.
  const { id } = await familiar.caller.buddy.send({ sessionId: familiar.sessionId, text: "Make me a weather plugin." });
  const ran = runQueued(root, familiar.principal, id);
  await expect.poll(async () => (await familiar.caller.notifications.list()).items.map((item) => item.payload.type)).toStrictEqual(["buddy-needs-input"]);
  // While the build waits on its user it has not landed: no landed line, and no call for one.
  expect(edge.sent).toHaveLength(1);
  await expect(eventsOf(familiar)).resolves.toStrictEqual(["build-started"]);

  // The answer resumes THAT build, which lands once and says its one line.
  expect((await familiar.caller.buddy.send({ sessionId: familiar.sessionId, text: "Lisbon." })).id).toBe(id);
  expect(builtResult(await ran).end).toBe("replied");
  expect(edge.sent).toHaveLength(3);
  await expect(reactionsOf(familiar)).resolves.toMatchObject([{ event: "landed", source: "model", line: "Lisbon it is!" }, { event: "build-started" }]);
});

test("a build that stops at its limit again before the same step says its line once; a stop at another step speaks", SLOW, async () => {
  using replies = finiteReplies("reaction-dedupe", [shell("echo one"), slow(shell("echo two")), shell("echo three"), done("Done."), said({ line: "Lit!" })]);
  const edge = edgeOver(replies);
  await using root = await createServerHarness(edge.options);
  const familiar = await hatched(root, edge);
  // Two steps fit; a third would cross the limit, so the build stops at the second step's call, whose result only a
  // third step could send. The stop before that third step on a rerun is the same stop.
  const tight = { tokens: 3 * STEP_TOKENS - 1, usd: null };
  await familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit: tight });
  const { id } = await familiar.caller.buddy.send({ sessionId: familiar.sessionId, text: "Count." });
  expect(builtResult(await runQueued(root, familiar.principal, id))).toMatchObject({ end: "capped", steps: 2 });
  await expect(eventsOf(familiar)).resolves.toStrictEqual(["limit-warning", "build-started"]);

  // Past the cooldown, the same limit set again continues the same build, which stops before the same step.
  root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  const again = await familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit: tight });
  expect(builtResult(await runQueued(root, familiar.principal, present(again).id))).toMatchObject({ end: "capped", steps: 2 });
  await expect(eventsOf(familiar)).resolves.toStrictEqual(["limit-warning", "build-started"]);

  // A limit one step wider carries the build on and stops it at the third step: a different stop, so its own line.
  root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  const wider = await familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit: { tokens: 4 * STEP_TOKENS - 1, usd: null } });
  expect(builtResult(await runQueued(root, familiar.principal, present(wider).id))).toMatchObject({ end: "capped", steps: 3 });
  await expect(eventsOf(familiar)).resolves.toStrictEqual(["limit-warning", "limit-warning", "build-started"]);

  // The control: past the cooldown, raised past the step, the same build lands, and that is a new event.
  root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  const raised = await familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit: { tokens: 10 * STEP_TOKENS, usd: null } });
  expect(builtResult(await runQueued(root, familiar.principal, present(raised).id))).toMatchObject({ end: "replied" });
  await expect(reactionsOf(familiar)).resolves.toMatchObject([
    { event: "landed", line: "Lit!" },
    { event: "limit-warning" },
    { event: "limit-warning" },
    { event: "build-started" },
  ]);
});

test("a build stopped at the limit itself says the capped line, never the warning's", SLOW, async () => {
  using replies = finiteReplies("reaction-reached", [slow(shell("echo one"))]);
  const provider = edgeOver(replies);
  const inner = present(provider.options?.providerFetch);
  let tighten: (() => Promise<unknown>) | undefined;
  const fetchEdge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await inner(request);
    // The step that just answered takes the workspace to its limit: the stop before its next send is the limit itself.
    if (request.method === "POST" && request.url.endsWith("/chat/completions") && tighten !== undefined) {
      const call = tighten;
      tighten = undefined;
      await call();
    }
    return response;
  };
  await using root = await createServerHarness({ ...provider.options, providerFetch: fetchEdge });
  const familiar = await hatched(root, provider);
  tighten = (): Promise<unknown> => familiar.caller.buddy.setLimit({ sessionId: familiar.sessionId, limit: { tokens: 1, usd: null } });

  const { id } = await familiar.caller.buddy.send({ sessionId: familiar.sessionId, text: "Count." });

  expect(builtResult(await runQueued(root, familiar.principal, id))).toMatchObject({ end: "capped", steps: 1 });
  await expect(eventsOf(familiar)).resolves.toStrictEqual(["capped", "build-started"]);
});
