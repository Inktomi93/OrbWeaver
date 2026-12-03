// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/verbs/chat.ts
// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// @subject packages/server/src/domain/buddy/substrate/soul.ts
// The buddy's voice (owner ruling) through the composed root, with the model scripted at its HTTP edge: two very
// different companions send different voice lines in a build and in the chat area, and the same tools, refusals and
// limit; a resumed build sends the voice it began with; a soul at hatch comes from the buddy's own model as structured
// output, cleaned, and a hatch without one keeps the canned soul and calls no model.

import { spawn } from "node:child_process";
import type { BuddyHatchForm } from "@orb/contracts/buddy";
import { BUDDY_FOODS, BUDDY_NAME_MAX, BUDDY_PERSONALITY_MAX, BUDDY_PET_DEFAULT, BUDDY_TEMPERAMENT_STATS, buddyFavouriteFood } from "@orb/contracts/buddy";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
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
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { voiceNameLine, voicePersonalityLine } from "#server/domain/buddy/substrate/companion.ts";
import { soulRequest } from "#server/domain/buddy/substrate/soul.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild, runQueued } from "./build-run.ts";

const SLOW = { tags: ["slow" as const], timeout: 180_000 };
const USAGE = { promptTokens: 100, completionTokens: 10 };
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;
// A treat of a food the default pet does not favour: the plain `fed`.
const TREAT = { food: BUDDY_FOODS.find((food) => food !== buddyFavouriteFood(BUDDY_PET_DEFAULT)) ?? BUDDY_FOODS[0] };

type Reply = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
/** A structured-output answer: the payload rides the vehicle the request planned, a forced tool call or the JSON text. */
interface Payload {
  readonly payload: string;
}
const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): Reply => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const done = (text: string): Reply => step([], text);
const bash = (script: string): Reply => step([{ name: "bash", args: { script } }]);
const soul = (value: unknown): Payload => ({ payload: JSON.stringify(value) });

const bodySchema = z.object({
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
  tools: z.unknown().optional(),
  ["tool_choice"]: z.union([z.string(), z.object({ function: z.object({ name: z.string() }) })]).optional(),
  temperature: z.number().optional(),
});
const parsedBody = (body: string | undefined): z.infer<typeof bodySchema> => bodySchema.parse(JSON.parse(body ?? "{}"));
// The system text a request carried: the stable prompt and the companion block.
const systemOf = (body: string | undefined): string =>
  parsedBody(body)
    .messages.filter((message) => message.role === "system")
    .map((message) => JSON.stringify(message.content))
    .join("\n");
// What a request offered the model to do: its tools and its tool choice, as the wire carries them.
const capabilitiesOf = (body: string | undefined): string => {
  const parsed = parsedBody(body);
  return JSON.stringify({ tools: parsed.tools ?? null, choice: parsed.tool_choice ?? null });
};
// The text a request's user messages carried: for a soul request, what the buddy's model is told of the companion.
const userOf = (body: string | undefined): string =>
  parsedBody(body)
    .messages.filter((message) => message.role === "user")
    .map((message) => JSON.stringify(message.content))
    .join("\n");
const forcedToolOf = (body: string | undefined): string | null => {
  const choice = parsedBody(body).tool_choice;
  return choice === undefined || typeof choice === "string" ? null : choice.function.name;
};

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

interface EdgeControl {
  /** Answer the next model call with a refusal the provider does not retry. */
  failNext: boolean;
}

// The model's HTTP edge over a finite reply plan. `sent` holds every chat request that reached the wire.
function voiceEdge(replies: FiniteReplies<Reply | Payload>): {
  readonly options: Parameters<typeof createServerHarness>[0];
  readonly sent: readonly string[];
  readonly control: EdgeControl;
} {
  const sent: string[] = [];
  const control: EdgeControl = { failNext: false };
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      const next = replies.take();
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
      if (control.failNext) {
        control.failNext = false;
        return new Response(JSON.stringify({ error: { message: "scripted refusal" } }), { status: 400, headers: { "content-type": "application/json" } });
      }
    }
    return await provider.execute(request);
  };
  return { options: { pluginSpawn: spawn, providerFetch: edge, startJobs: false }, sent, control };
}

interface Buddy {
  readonly caller: Caller;
  readonly principal: Awaited<ReturnType<ServerTestHarness["principalFor"]>>;
  readonly sessionId: Awaited<ReturnType<Caller["buddy"]["startSession"]>>["id"];
}

// A member whose buddy hatched from `form` on a tool-calling model, with `actions` granted and one session.
async function hatchedBuddy(
  root: ServerTestHarness,
  form: Omit<BuddyHatchForm, "connectionId" | "grants">,
  actions: readonly ("workspace-write" | "build" | "test-run")[],
): Promise<Buddy> {
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: actions, ...form, connectionId: await buddyModel(caller) });
  const sessionId = (await caller.buddy.startSession({ name: "voice" })).id;
  return { caller, principal: await root.principalFor(member.id), sessionId };
}

// A tool entry as the user's transcript shows it, without the ids and times that differ between any two sessions.
async function toolResults(buddy: Buddy): Promise<readonly unknown[]> {
  return (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId }))
    .filter((entry) => entry.kind === "tool")
    .map((entry) => ({ name: entry.name, isError: entry.isError, arguments: entry.arguments, result: entry.result }));
}

test("two very different companions send different voice lines, and the same tools, refusals and limit, in a build and in the chat area", SLOW, async () => {
  const write = step([{ name: "write", args: { path: "notes.md", content: "hi" } }]);
  using replies = finiteReplies("voice-pair", [write, done("Done."), write, done("Done."), done("Hello."), done("Hello.")]);
  const { options, sent } = voiceEdge(replies);
  await using root = await createServerHarness(options);
  // The grants hold `build` and not `workspace-write`, so each buddy's write meets the same refusal.
  const steady = await hatchedBuddy(root, { name: "Pip", temperament: "steady" }, ["build"]);
  const playful = await hatchedBuddy(root, { name: "Zed", temperament: "playful" }, ["build"]);
  // Treats move the mood and grow a stat, so the two differ in every field the voice reads.
  await playful.caller.buddy.feed(TREAT);
  await playful.caller.buddy.feed(TREAT);
  const limit = { tokens: 100 * STEP_TOKENS, usd: null };
  for (const buddy of [steady, playful]) {
    await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit });
    builtResult(await runBuild(root, buddy.principal, { sessionId: buddy.sessionId, text: "Write me a note." }));
  }
  await steady.caller.buddy.chat({ text: "Hi." });
  await playful.caller.buddy.chat({ text: "Hi." });
  expect(sent).toHaveLength(6);
  const [steadyBuild, , playfulBuild, , steadyChat, playfulChat] = sent;

  // Each surface carries the voice, and the two voices differ line by line.
  for (const [mine, theirs] of [
    [steadyBuild, playfulBuild],
    [steadyChat, playfulChat],
  ] as const) {
    expect(systemOf(mine)).toContain(voiceNameLine("Pip"));
    expect(systemOf(theirs)).toContain(voiceNameLine("Zed"));
    expect(systemOf(mine)).not.toBe(systemOf(theirs));
  }
  // What each may do is the same, request by request.
  expect(sent.slice(2, 4).map(capabilitiesOf)).toStrictEqual(sent.slice(0, 2).map(capabilitiesOf));
  expect(capabilitiesOf(playfulChat)).toBe(capabilitiesOf(steadyChat));
  const refusals = await toolResults(steady);
  expect(refusals).toMatchObject([{ name: "write", isError: true }]);
  expect(await toolResults(playful)).toStrictEqual(refusals);
  const budgets = await Promise.all([steady, playful].map(async (buddy) => (await buddy.caller.buddy.budget({ sessionId: buddy.sessionId })).workspace?.limit));
  expect(budgets).toStrictEqual([limit, limit]);
});

test("a build resumed after its limit sends the voice it began with, though the mood moved meanwhile; a new build reads the new one", SLOW, async () => {
  using replies = finiteReplies("voice-resume", [bash("echo one"), bash("echo two"), bash("echo three"), done("Done."), done("Again.")]);
  const { options, sent } = voiceEdge(replies);
  await using root = await createServerHarness(options);
  const buddy = await hatchedBuddy(root, { name: "Pip" }, ["workspace-write", "build", "test-run"]);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 3 * STEP_TOKENS - 1, usd: null } });
  const { id } = await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "Count." });
  expect(builtResult(await runQueued(root, buddy.principal, id))).toMatchObject({ end: "capped", steps: 2 });

  // A treat moves the mood before the raised limit continues the same build.
  await buddy.caller.buddy.feed(TREAT);
  const raised = await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 10 * STEP_TOKENS, usd: null } });
  expect(builtResult(await runQueued(root, buddy.principal, present(raised).id))).toMatchObject({ end: "replied", steps: 4 });
  expect(sent).toHaveLength(4);
  expect(new Set(sent.map(systemOf)).size).toBe(1);

  // The control: a new build writes its own voice, from the mood the companion holds now.
  builtResult(await runBuild(root, buddy.principal, { sessionId: buddy.sessionId, text: "Again." }));
  expect(systemOf(sent[4])).not.toBe(systemOf(sent[0]));
});

test(
  "a soul at hatch comes from the buddy's model as structured output, cleaned to one capped line, and names a buddy the user left unnamed",
  SLOW,
  async () => {
    const key = ["sk", "-", "or", "-", "v1", "-", "a1b2c3d4".repeat(6)].join("");
    // Sentences past the cap: the line keeps the whole sentences that fit. The fixture holds only when five fit and six
    // do not, so the cut lands between two of them.
    const Sentence = "It maps the hills and names every stream it finds.";
    const fitting = Array.from({ length: 5 }, () => Sentence).join(" ");
    expect(fitting.length).toBeLessThanOrEqual(BUDDY_PERSONALITY_MAX);
    expect(`${fitting} ${Sentence}`.length).toBeGreaterThan(BUDDY_PERSONALITY_MAX);
    // One run-on sentence past the cap has no sentence end to cut at, so the line keeps the whole words that fit.
    const Word = "gadgets";
    const runOn = Array.from({ length: 60 }, () => Word).join(" ");
    const wordsFitting = Array.from({ length: Math.floor((BUDDY_PERSONALITY_MAX + 1) / (Word.length + 1)) }, () => Word).join(" ");
    using replies = finiteReplies("voice-soul", [
      soul({ name: "Moss", personality: `Quiet  and kind.\nIt hums when it works. ${key}` }),
      soul({ name: "Fern", personality: `${fitting} ${Sentence} ${Sentence}` }),
      soul({ name: "n".repeat(BUDDY_NAME_MAX + 5), personality: runOn }),
      done("Hi."),
      done("Hi."),
      done("Hi."),
    ]);
    const { options, sent } = voiceEdge(replies);
    await using root = await createServerHarness(options);
    const unnamed = await hatchedBuddy(root, { temperament: "studious", soul: true }, ["build"]);
    const named = await hatchedBuddy(root, { name: "Pip", soul: true }, ["build"]);
    const longNamed = await hatchedBuddy(root, { soul: true }, ["build"]);
    expect(sent).toHaveLength(3);
    // The model is told the temperament and every stat, and nothing of the pet.
    expect(userOf(sent[0])).toContain(soulRequest({ temperament: "studious", stats: BUDDY_TEMPERAMENT_STATS.studious }));
    expect(userOf(sent[0])).not.toContain(BUDDY_PET_DEFAULT.creature);
    // It samples at the soul's own temperature.
    expect(parsedBody(sent[0]).temperature).toBe(SIDE_GEN_POSTURES.buddy_soul.temperature);

    expect((await unnamed.caller.buddy.companion()).name).toBe("Moss");
    // The user's own name wins over the model's, and a model's name is cut to the hatch form's own bound.
    expect((await named.caller.buddy.companion()).name).toBe("Pip");
    expect((await longNamed.caller.buddy.companion()).name).toBe("n".repeat(BUDDY_NAME_MAX));
    // The companion read hands the user the cleaned line the voice uses, not the model's raw text.
    expect((await unnamed.caller.buddy.companion()).personality).toBe(`Quiet and kind. It hums when it works. ${SECRET_SHAPE_MARKER}`);
    expect((await named.caller.buddy.companion()).personality).toBe(fitting);
    expect((await longNamed.caller.buddy.companion()).personality).toBe(wordsFitting);
    await unnamed.caller.buddy.chat({ text: "Hi." });
    await named.caller.buddy.chat({ text: "Hi." });
    await longNamed.caller.buddy.chat({ text: "Hi." });
    const [, , , unnamedChat, namedChat, longNamedChat] = sent;
    expect(systemOf(unnamedChat)).toContain(voicePersonalityLine(`Quiet and kind. It hums when it works. ${SECRET_SHAPE_MARKER}`));
    expect(systemOf(unnamedChat)).not.toContain(key);
    expect(systemOf(namedChat)).toContain(`${voicePersonalityLine(fitting)}\\n`);
    expect(systemOf(longNamedChat)).toContain(`${voicePersonalityLine(wordsFitting)}\\n`);
  },
);

test("a later hatch keeps the soul its first hatch asked for and calls no model", SLOW, async () => {
  using replies = finiteReplies("voice-second-hatch", [soul({ name: "Moss", personality: "Quiet and kind." })]);
  const { options, sent } = voiceEdge(replies);
  await using root = await createServerHarness(options);
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const connectionId = await buddyModel(caller);

  await caller.buddy.hatch({ grants: ["build"], soul: true, connectionId });
  expect(sent).toHaveLength(1);
  // The form asks again, but the companion the hatch finds keeps its own soul: the hatch asks no second time.
  await caller.buddy.hatch({ grants: ["build"], soul: true, connectionId });
  expect(sent).toHaveLength(1);
  expect((await caller.buddy.companion()).name).toBe("Moss");
});

test(
  "a soul that fails, does not validate or cleans to nothing leaves the canned soul; a hatch without one calls no model and speaks the same way",
  SLOW,
  async () => {
    using replies = finiteReplies("voice-canned", [
      soul({ name: "" }),
      soul({ title: "Moss" }),
      soul({ name: " \n ", personality: "Kind." }),
      soul({ name: "Moss", personality: "\t" }),
      done("Hi."),
      done("Hi."),
    ]);
    const { options, sent, control } = voiceEdge(replies);
    await using root = await createServerHarness(options);
    const invalid = await hatchedBuddy(root, { temperament: "curious", soul: true }, ["build"]);
    // The retry tells the model what was wrong, beside the same request.
    expect(sent).toHaveLength(2);
    expect(userOf(sent[1])).toContain(userOf(sent[0]).slice(2, -2));
    expect(userOf(sent[1]).length).toBeGreaterThan(userOf(sent[0]).length);
    const blankName = await hatchedBuddy(root, { soul: true }, ["build"]);
    const blankPersonality = await hatchedBuddy(root, { soul: true }, ["build"]);
    control.failNext = true;
    const refused = await hatchedBuddy(root, { soul: true }, ["build"]);
    expect(sent).toHaveLength(5);
    const plain = await hatchedBuddy(root, { temperament: "curious" }, ["build"]);
    // The hatch without a soul made no model call.
    expect(sent).toHaveLength(5);

    for (const buddy of [invalid, blankName, blankPersonality, refused]) {
      expect((await buddy.caller.buddy.companion()).name).toBeNull();
    }
    await invalid.caller.buddy.chat({ text: "Hi." });
    await plain.caller.buddy.chat({ text: "Hi." });
    // Both hold the canned soul for their temperament, and it reaches the voice as a model's soul would.
    // The sent system text keeps its line breaks escaped, as the request body carries them.
    const personality = (body: string | undefined): string | undefined =>
      systemOf(body)
        .split("\\n")
        .find((line) => line.startsWith(voicePersonalityLine("")));
    expect(personality(sent[5])).toBeDefined();
    expect(personality(sent[6])).toBe(personality(sent[5]));
    // The user reads the canned line the voice reads: one per temperament, never empty.
    const canned = (await plain.caller.buddy.companion()).personality;
    expect(canned).not.toBe("");
    expect(personality(sent[6])).toBe(`Your personality: ${canned}`);
    expect((await invalid.caller.buddy.companion()).personality).toBe(canned);
    expect((await blankName.caller.buddy.companion()).personality).not.toBe(canned);
  },
);
