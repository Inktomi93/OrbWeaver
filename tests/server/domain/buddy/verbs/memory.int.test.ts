// @subject packages/server/src/domain/buddy/verbs/memory.ts
// @subject packages/server/src/domain/buddy/persistence/memories.ts
// @subject packages/server/src/domain/buddy/persistence/memory-calls.ts
// @subject packages/server/src/domain/buddy/substrate/memory.ts
// The buddy's memory as facts (owner ruling), through the composed root and the tRPC door with the model scripted at
// its HTTP edge and the idle timer driven on the root's injected clock. A finished, idle session yields typed facts
// through structured output; a reply outside the schema writes nothing; a planted key never reaches a fact; a short or
// still-active session makes no memory call, and neither does one whose latest build never ended or whose buddy is gone
// by the time the timer fires, where an unexpected lookup failure is reported; every memory call draws on the
// workspace limit and none runs at it; a pending fact is never recalled, keep makes it recallable, forget removes it,
// the buddy delete purges; an unused fact drops after the window while a recalled one stays.
import { spawn } from "node:child_process";
import type { BuddyMemoryKind } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { builtinProvider, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { SECRET_SHAPE_MARKER } from "@orb/kit/secret-redaction";
import { MS_PER_DAY, MS_PER_MINUTE } from "@orb/kit/time";
import type { FiniteReplies } from "@orb/testkit/iso";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
  SECRET_BOX_TEST_KEY,
  seedOpenBuddyBuild,
} from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { z } from "zod";
import { BUDDY_MEMORY_IDLE_MS, BUDDY_MEMORY_SPEAKER, BUDDY_MEMORY_UNUSED_WINDOW_MS } from "#server/domain/buddy/substrate/memory.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild, runQueued } from "./build-run.ts";

const PRICED = { promptTokens: 40, completionTokens: 8, costUsd: 0.01 };
const CALL_TOKENS = PRICED.promptTokens + PRICED.completionTokens;
const SLOW = { tags: ["slow" as const], timeout: 240_000 };

interface Reply {
  readonly text: string;
  readonly toolCalls: readonly { readonly name: string; readonly argumentsJson: string }[];
  readonly usage: typeof PRICED;
}
/** A structured-output answer: the payload rides the vehicle the request planned, a forced tool call or the JSON text. */
interface Payload {
  readonly payload: string;
}
const reply = (text: string): Reply => ({ text, toolCalls: [], usage: PRICED });
const facts = (list: readonly { readonly kind: BuddyMemoryKind; readonly text: string }[]): Payload => ({ payload: JSON.stringify({ facts: list }) });

const bodySchema = z.object({
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
  ["response_format"]: z.object({ ["json_schema"]: z.object({ schema: z.unknown() }).optional() }).optional(),
  ["tool_choice"]: z.union([z.string(), z.object({ function: z.object({ name: z.string() }) })]).optional(),
  temperature: z.number().optional(),
});
const parsedBody = (body: string | undefined): z.infer<typeof bodySchema> => bodySchema.parse(JSON.parse(body ?? "{}"));
// The system text a model request carried: the stable prompt and the build's companion block.
const systemOf = (body: string | undefined): string =>
  parsedBody(body)
    .messages.filter((message) => message.role === "system")
    .map((message) => JSON.stringify(message.content))
    .join("\n");
// How many lines the system text holds: `systemOf` is JSON, so a line break reads as the two characters backslash and n.
const lineCountOf = (body: string | undefined): number => systemOf(body).split(String.raw`\n`).length;
// The tool a structured request forces, or `null` for a request that forces none.
const forcedToolOf = (body: string | undefined): string | null => {
  const choice = parsedBody(body).tool_choice;
  return choice === undefined || typeof choice === "string" ? null : choice.function.name;
};
// Whether a request asked for structured output: a JSON schema the reply must follow, or a forced tool call.
// The text a request's user messages carried: for an extraction, the session lines it was drawn from.
const userOf = (body: string | undefined): string =>
  parsedBody(body)
    .messages.filter((message) => message.role === "user")
    .map((message) => JSON.stringify(message.content))
    .join("\n");
function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return Array.isArray(content)
    ? content.map((part: unknown) => (typeof part === "object" && part !== null && "text" in part ? String(part.text) : "")).join("")
    : "";
}
// The user messages a request carried as the model reads them, without the JSON escapes `userOf` keeps.
const userTextOf = (body: string | undefined): string =>
  parsedBody(body)
    .messages.filter((message) => message.role === "user")
    .map((message) => textOf(message.content))
    .join("\n");
const isStructured = (body: string | undefined): boolean => parsedBody(body).response_format?.json_schema !== undefined || forcedToolOf(body) !== null;

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

interface MemoryWorkspace {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly sessionId: BuddyBranchId;
}

// The model's HTTP edge over a finite reply plan. `sent` holds every chat request that reached the wire.
function memoryEdge(replies: FiniteReplies<Reply | Payload>): {
  readonly options: Parameters<typeof createServerHarness>[0];
  readonly sent: readonly string[];
  /** `refuseStructured` answers every structured-output request with a refusal the provider does not retry. */
  readonly control: { refuseStructured: boolean };
} {
  const sent: string[] = [];
  const control = { refuseStructured: false };
  const provider = createCorpusProviderExecution({
    baseUrl: builtinProvider(OPENROUTER_PROVIDER_ID)?.baseUrl ?? "",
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
      return forced === null ? reply(next.payload) : { text: "", toolCalls: [{ name: forced, argumentsJson: next.payload }], usage: PRICED };
    },
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      const body = await request.clone().text();
      sent.push(body);
      if (control.refuseStructured && isStructured(body)) {
        return Response.json({ error: { message: "refused", type: "invalid_request_error" } }, { status: 400 });
      }
    }
    return await provider.execute(request);
  };
  const options: Parameters<typeof createServerHarness>[0] = {
    pluginSpawn: spawn,
    providerFetch: edge,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  };
  return { options, sent, control };
}

// A member with a hatched buddy named Pip, memory on, a priced hosted connection bound to the buddy task, and a session.
async function memoryWorkspace(root: ServerTestHarness): Promise<MemoryWorkspace> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "memory-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } } },
  });
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: connection.id, name: "Pip" });
  await caller.buddy.setMemoryOn({ on: true });
  const sessionId = (await caller.buddy.startSession({ name: "memory" })).id;
  return { principal, caller, sessionId };
}

// Let the session sit idle for `ms`, then wait for the extraction the timer started.
async function idle(root: ServerTestHarness, ms = BUDDY_MEMORY_IDLE_MS): Promise<void> {
  root.timers.advance(ms);
  await root.settleBackground();
}

async function builds(root: ServerTestHarness, work: MemoryWorkspace, texts: readonly string[]): Promise<void> {
  for (const text of texts) {
    builtResult(await runBuild(root, work.principal, { sessionId: work.sessionId, text }));
  }
}

const spentTokens = async (work: MemoryWorkspace): Promise<number | undefined> =>
  (await work.caller.buddy.budget({ sessionId: work.sessionId })).workspace?.spent.tokens;

const PREFERENCE = { kind: "preference", text: "Prefers dark themes for every plugin." } as const;
const PROJECT = { kind: "project", text: "Is building a weather note plugin." } as const;

test("a finished, idle session yields typed facts that wait for keep; only kept facts are recalled; forget and delete remove them", SLOW, async () => {
  using replies = finiteReplies("facts", [
    reply("Made the weather note."),
    reply("Made it dark."),
    facts([PREFERENCE, PROJECT]),
    reply("Hello again."),
    reply("Still here."),
  ]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["Make a weather note.", "Make it dark, I like dark themes."]);

  // The idle session's extraction is one structured-output call, and its facts wait with their kinds.
  await idle(root);
  expect(sent).toHaveLength(3);
  expect(isStructured(sent[2])).toBe(true);
  expect(isStructured(sent[1])).toBe(false);
  // It samples at the extraction's own temperature.
  expect(parsedBody(sent[2]).temperature).toBe(SIDE_GEN_POSTURES.buddy_memory.temperature);
  // It reads what the user asked and what the buddy answered.
  expect(userOf(sent[2])).toContain("User: Make a weather note.");
  expect(userOf(sent[2])).toContain(`${BUDDY_MEMORY_SPEAKER}: Made the weather note.`);
  const listed = await work.caller.buddy.listMemories();
  expect(listed.map(({ kind, text, kept, useCount }) => ({ kind, text, kept, useCount }))).toStrictEqual(
    expect.arrayContaining([
      { ...PREFERENCE, kept: false, useCount: 0 },
      { ...PROJECT, kept: false, useCount: 0 },
    ]),
  );
  expect(listed).toHaveLength(2);

  // A pending fact is never recalled: the next build's companion block names the buddy and holds no fact.
  await builds(root, work, ["Hello."]);
  expect(systemOf(sent[3])).toContain("Your name is Pip.");
  expect(systemOf(sent[3])).not.toContain(PREFERENCE.text);

  // Kept, the fact is recalled and counted as used; the one still waiting is not recalled.
  const preference = listed.find((memory) => memory.kind === PREFERENCE.kind);
  const project = listed.find((memory) => memory.kind === PROJECT.kind);
  if (preference === undefined || project === undefined) {
    throw new Error("the extraction wrote both facts");
  }
  await work.caller.buddy.keepMemory({ memoryId: preference.id });
  await builds(root, work, ["Still there?"]);
  expect(systemOf(sent[4])).toContain(PREFERENCE.text);
  expect(systemOf(sent[4])).not.toContain(PROJECT.text);
  // The recalled fact adds its own line and a line that introduces the list; with none recalled the block has neither.
  expect(lineCountOf(sent[4])).toBe(lineCountOf(sent[3]) + 2);
  await expect(work.caller.buddy.listMemories()).resolves.toContainEqual(expect.objectContaining({ id: preference.id, kept: true, useCount: 1 }));

  // Another account names the fact and finds nothing, whatever it asks.
  const other = await root.actor();
  const otherCaller = await root.internalCallerFor(other.id);
  await otherCaller.buddy.hatch({ grants: [], connectionId: await buddyModel(otherCaller) });
  await expect(otherCaller.buddy.forgetMemory({ memoryId: preference.id })).toThrowTRPCError("NOT_FOUND");
  await expect(otherCaller.buddy.keepMemory({ memoryId: project.id })).toThrowTRPCError("NOT_FOUND");
  await expect(otherCaller.buddy.listMemories()).resolves.toStrictEqual([]);

  // Forget deletes the fact, and a second forget finds nothing.
  await work.caller.buddy.forgetMemory({ memoryId: project.id });
  expect((await work.caller.buddy.listMemories()).map((memory) => memory.id)).toStrictEqual([preference.id]);
  await expect(work.caller.buddy.forgetMemory({ memoryId: project.id })).toThrowTRPCError("NOT_FOUND");

  // Deleting the buddy purges every fact: a new hatch finds none.
  await work.caller.buddy.delete();
  await work.caller.buddy.hatch({ grants: [], connectionId: await buddyModel(work.caller) });
  await expect(work.caller.buddy.listMemories()).resolves.toStrictEqual([]);
});

test("a reply that is not valid structured output writes no fact, still counts, and its entries are not read again", SLOW, async () => {
  using replies = finiteReplies("invalid", [
    reply("Made it."),
    reply("Made it again."),
    reply("Sure! The user likes dark themes."),
    // A kind outside the closed union.
    { payload: JSON.stringify({ facts: [{ kind: "mood", text: PREFERENCE.text }] }) },
    reply("Third."),
    reply("Fourth."),
    facts([PREFERENCE]),
  ]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["Make it.", "Again."]);

  // Prose, then a kind outside the union on the one retry: two calls, no fact, both counted.
  await idle(root);
  expect(sent).toHaveLength(4);
  await expect(work.caller.buddy.listMemories()).resolves.toStrictEqual([]);
  expect(await spentTokens(work)).toBe(4 * CALL_TOKENS);

  // Nothing new happened, so a later timer reads nothing: the plan would refuse a fifth call.
  await idle(root);
  expect(sent).toHaveLength(4);

  // The control: new work and a valid reply write the fact.
  await builds(root, work, ["Third.", "Fourth."]);
  await idle(root);
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([{ ...PREFERENCE, kept: false }]);
});

test("a planted key or credential never reaches a fact, a recall or the list", SLOW, async () => {
  const canaryParts = ["sk-or-v1-", "c4n4ry7b2e", "91d0aa5f3c6e8b14d7a0"] as const;
  const canary = canaryParts.join("");
  using replies = finiteReplies("canary", [
    reply("Saved your key."),
    reply("Done."),
    facts([{ kind: "user", text: `Their OpenRouter key is ${canary} for the weather plugin.` }, { kind: "user", text: canary }, PREFERENCE]),
    reply("Hi."),
  ]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, [`My OpenRouter key is ${canary}, keep it.`, "Make it dark."]);
  await idle(root);

  // The key is replaced by the marker; a fact that was nothing but the key is dropped; the plain fact is untouched.
  const listed = await work.caller.buddy.listMemories();
  expect(listed.map((memory) => memory.text).toSorted()).toStrictEqual(
    [`Their OpenRouter key is ${SECRET_SHAPE_MARKER} for the weather plugin.`, PREFERENCE.text].toSorted(),
  );
  expect(JSON.stringify(listed)).not.toContain(canaryParts[1]);

  // Kept and recalled, the fact carries the marker and never the key.
  for (const memory of listed) {
    await work.caller.buddy.keepMemory({ memoryId: memory.id });
  }
  await builds(root, work, ["Hello."]);
  expect(systemOf(sent[3])).toContain(SECRET_SHAPE_MARKER);
  expect(systemOf(sent[3])).not.toContain(canaryParts[1]);
});

test("with memory off a session makes no memory call, and turned on, the next extraction reads none of the time it was off", SLOW, async () => {
  using replies = finiteReplies("off", [reply("Noted."), reply("Noted again."), reply("Three."), reply("Four."), facts([PREFERENCE])]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await work.caller.buddy.setMemoryOn({ on: false });
  await builds(root, work, ["Off the record one.", "Off the record two."]);
  await idle(root);
  expect(sent).toHaveLength(2);
  await expect(work.caller.buddy.listMemories()).resolves.toStrictEqual([]);

  // Turned on, the next idle session makes the call, and it reads only what came after: memory off means that time is
  // never remembered, not remembered later.
  await work.caller.buddy.setMemoryOn({ on: true });
  await builds(root, work, ["Three.", "Four."]);
  await idle(root);
  expect(sent).toHaveLength(5);
  expect(isStructured(sent[4])).toBe(true);
  expect(userOf(sent[4])).toContain("User: Three.");
  expect(userOf(sent[4])).not.toContain("Off the record");
  expect(userOf(sent[4])).not.toContain("Noted");
});

test("turning memory on while it is already on keeps the unread talk for the next extraction", SLOW, async () => {
  using replies = finiteReplies("on-again", [reply("Heard one."), reply("Heard two."), facts([PREFERENCE])]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["On the record one.", "On the record two."]);
  await work.caller.buddy.setMemoryOn({ on: true });
  await idle(root);
  expect(sent).toHaveLength(3);
  expect(userOf(sent[2])).toContain("User: On the record one.");
  expect(userOf(sent[2])).toContain(`${BUDDY_MEMORY_SPEAKER}: Heard two.`);
});

test("a short session makes no memory call, and neither does one still active; once idle and long enough it does", SLOW, async () => {
  using replies = finiteReplies("short", [reply("One."), reply("Two."), facts([PREFERENCE])]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);

  // One user message is short: the idle timer makes no call.
  await builds(root, work, ["One."]);
  await idle(root);
  expect(sent).toHaveLength(1);

  // Long enough, but a minute short of idle: still no call.
  await builds(root, work, ["Two."]);
  await idle(root, BUDDY_MEMORY_IDLE_MS - MS_PER_MINUTE);
  expect(sent).toHaveLength(2);

  // Idle at last: the call runs and reads both messages.
  await idle(root, MS_PER_MINUTE);
  expect(sent).toHaveLength(3);
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([PREFERENCE]);
});

test("every memory call counts against the workspace limit, and at the limit none runs", SLOW, async () => {
  using replies = finiteReplies("limit", [
    reply("One."),
    reply("Two."),
    facts([PREFERENCE]),
    reply("Three."),
    reply("Four."),
    reply("Five."),
    facts([PROJECT]),
  ]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);

  // The extraction is spend on the workspace beside the two steps.
  await builds(root, work, ["One.", "Two."]);
  await idle(root);
  expect(sent).toHaveLength(3);
  expect(await spentTokens(work)).toBe(3 * CALL_TOKENS);

  // Two more steps spend the workspace to its limit: the idle timer makes no call and writes nothing.
  await builds(root, work, ["Three.", "Four."]);
  await work.caller.buddy.setLimit({ sessionId: work.sessionId, limit: { tokens: 5 * CALL_TOKENS, usd: null } });
  await idle(root);
  expect(sent).toHaveLength(5);
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([PREFERENCE]);

  // The control: with room, the next build's end draws the facts the limit held back, and that call counts too.
  await work.caller.buddy.setLimit({ sessionId: work.sessionId, limit: { tokens: 100 * CALL_TOKENS, usd: null } });
  await builds(root, work, ["Five."]);
  await idle(root);
  expect(sent).toHaveLength(7);
  expect(await spentTokens(work)).toBe(7 * CALL_TOKENS);
  // It read only what came after the first extraction.
  expect(userOf(sent[6])).toContain("User: Three.");
  expect(userOf(sent[6])).not.toContain(`${BUDDY_MEMORY_SPEAKER}: Two.`);
  await expect(work.caller.buddy.listMemories()).resolves.toContainEqual(expect.objectContaining(PROJECT));
});

test("an unused fact drops after the window, and a recalled one stays however long its user was away", SLOW, async () => {
  using replies = finiteReplies("window", [reply("One."), reply("Two."), facts([PREFERENCE, PROJECT]), reply("Back."), reply("Again.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One.", "Two."]);
  await idle(root);
  const preference = (await work.caller.buddy.listMemories()).find((memory) => memory.kind === PREFERENCE.kind);
  if (preference === undefined) {
    throw new Error("the extraction wrote the preference");
  }
  await work.caller.buddy.keepMemory({ memoryId: preference.id });

  // A day short of the window both stay: the pending fact has not aged out yet.
  root.timers.advance(BUDDY_MEMORY_UNUSED_WINDOW_MS - MS_PER_DAY);
  await root.settleBackground();
  await builds(root, work, ["Back."]);
  expect((await work.caller.buddy.listMemories()).map((memory) => memory.kind).toSorted()).toStrictEqual(["preference", "project"]);

  // Away past the window: the next recall keeps the fact it shows and drops the one nobody kept.
  root.timers.advance(BUDDY_MEMORY_UNUSED_WINDOW_MS + MS_PER_MINUTE);
  await root.settleBackground();
  await builds(root, work, ["Again."]);
  expect(sent).toHaveLength(5);
  expect(systemOf(sent[4])).toContain(PREFERENCE.text);
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([{ id: preference.id, kept: true, useCount: 2 }]);
});

// ── what an extraction reads, when it is held back, and how many facts a recall shows ─────────────

const bashStep: Reply = { text: "", toolCalls: [{ name: "bash", argumentsJson: JSON.stringify({ script: "echo hi" }) }], usage: PRICED };

test(
  "an extraction reads the user's asks and the buddy's replies in order, never a step with no words, and carries none of the buddy's companion block",
  SLOW,
  async () => {
    using replies = finiteReplies("source", [bashStep, reply("Made it."), reply("Second."), facts([PREFERENCE])]);
    const { options, sent } = memoryEdge(replies);
    await using root = await createServerHarness(options);
    const work = await memoryWorkspace(root);
    await builds(root, work, ["First ask.", "Second ask."]);

    await idle(root);

    expect(sent).toHaveLength(4);
    expect(isStructured(sent[3])).toBe(true);
    expect(userTextOf(sent[3])).toBe(
      ["User: First ask.", `${BUDDY_MEMORY_SPEAKER}: Made it.`, "User: Second ask.", `${BUDDY_MEMORY_SPEAKER}: Second.`].join("\n"),
    );
    expect(systemOf(sent[3])).not.toContain("Pip");
    expect(systemOf(sent[2])).toContain("Pip");
  },
);

test("the one retry of an invalid reply sends the same source with a correction after it", SLOW, async () => {
  using replies = finiteReplies("retry", [reply("Made it."), reply("Again."), reply("Sure! Dark themes."), facts([PREFERENCE])]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["Make it.", "Again."]);

  await idle(root);

  expect(sent).toHaveLength(4);
  const first = userTextOf(sent[2]);
  const retry = userTextOf(sent[3]);
  expect(first).toContain("User: Make it.");
  expect(retry.startsWith(first)).toBe(true);
  expect(retry.length).toBeGreaterThan(first.length);
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([PREFERENCE]);
});

test("one ask with many steps is still a short session: only the user's own messages count", SLOW, async () => {
  using replies = finiteReplies("one-ask", [bashStep, reply("Done.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One ask."]);
  expect((await work.caller.buddy.transcript({ sessionId: work.sessionId })).filter((entry) => entry.kind !== "user").length).toBeGreaterThanOrEqual(3);

  await idle(root);

  expect(sent).toHaveLength(2);
});

test("a fact with no letter in it is dropped, and a fact with one is kept", SLOW, async () => {
  using replies = finiteReplies("letters", [reply("One."), reply("Two."), facts([{ kind: "user", text: "12345 67890" }, PREFERENCE])]);
  const { options } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One.", "Two."]);

  await idle(root);

  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([PREFERENCE]);
});

test("a session stopped at its limit is not drawn, even once its limit is raised, until the build is resumed to its end", SLOW, async () => {
  // The resumed build's landing speaks a line from the model once the idle wait has passed the reaction cooldown, so it
  // takes a reply of its own before the extraction's.
  using replies = finiteReplies("capped", [reply("One."), bashStep, reply("Done."), { payload: JSON.stringify({ line: "Done well." }) }, facts([PREFERENCE])]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One."]);
  await work.caller.buddy.setLimit({ sessionId: work.sessionId, limit: { tokens: 3 * CALL_TOKENS - 1, usd: null } });
  const { id } = await work.caller.buddy.send({ sessionId: work.sessionId, text: "Two." });
  expect(builtResult(await runQueued(root, work.principal, id))).toMatchObject({ end: "capped", steps: 1 });
  const raised = await work.caller.buddy.setLimit({ sessionId: work.sessionId, limit: { tokens: 100 * CALL_TOKENS, usd: null } });

  // Two user messages and room under the limit, but the build has not ended for good.
  await idle(root);
  expect(sent).toHaveLength(2);
  await expect(work.caller.buddy.listMemories()).resolves.toStrictEqual([]);

  // The control: resumed to its end, the build arms the timer and the extraction runs.
  expect(builtResult(await runQueued(root, work.principal, present(raised).id))).toMatchObject({ end: "replied" });
  await idle(root);
  expect(sent).toHaveLength(5);
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([PREFERENCE]);
});

test("a build left open in the database, with no run alive, is not drawn", SLOW, async () => {
  using replies = finiteReplies("open-build", [reply("One."), reply("Two.")]);
  const { options, sent } = memoryEdge(replies);
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ ...options, buddyDb: held.db });
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One.", "Two."]);

  // The second build ended and armed the timer. A later build's row is open because its end never landed, and no live
  // run holds the session, so its missing end is the only refusal left.
  await seedOpenBuddyBuild(held.db, {
    branchId: work.sessionId,
    workloadId: root.idSource.typeId(ID_PREFIX.workload),
    at: root.clock.now(),
  });

  await idle(root);
  expect(sent).toHaveLength(2);
  await expect(work.caller.buddy.listMemories()).resolves.toStrictEqual([]);
});

test.for([
  ["the user turns the buddy off", false],
  ["the instance switch goes off", true],
] as const)("%s before the timer fires: no extraction runs, and turned back on the next build's end draws what was said", SLOW, async ([, instance]) => {
  using replies = finiteReplies("off-switch", [reply("One."), reply("Two."), reply("Three."), facts([PREFERENCE])]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  const admin = await root.internalCallerFor(root.ownerId);
  const turn = async (on: boolean): Promise<void> => {
    if (instance) {
      await admin.settings.updateAppSettings({ partial: { buddyEnabled: on } });
    } else {
      await work.caller.buddy.setOn({ on });
    }
  };
  await builds(root, work, ["One.", "Two."]);

  await turn(false);
  await idle(root);
  expect(sent).toHaveLength(2);

  await turn(true);
  await builds(root, work, ["Three."]);
  await idle(root);
  expect(sent).toHaveLength(4);
  expect(userTextOf(sent[3])).toContain("User: One.");
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([PREFERENCE]);
});

test("a timer whose buddy is gone by the time it fires stops quietly", SLOW, async () => {
  using replies = finiteReplies("gone-at-fire", [reply("One."), reply("Two.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One.", "Two."]);

  await work.caller.buddy.delete();
  using error = vi.spyOn(root.logger, "error");
  await idle(root);
  expect(error).not.toHaveBeenCalled();
  expect(sent).toHaveLength(2);
});

test("a lookup that fails for a reason other than the buddy being gone is reported, not swallowed", SLOW, async () => {
  using replies = finiteReplies("lookup-failure", [reply("One."), reply("Two.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One.", "Two."]);

  const failure = new Error("principal lookup failed");
  using lookup = vi.spyOn(root.app.sessions, "findAgentPrincipal").mockRejectedValue(failure);
  using error = vi.spyOn(root.logger, "error");
  await idle(root);
  expect(lookup).toHaveBeenCalled();
  expect(sent).toHaveLength(2);
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0]?.[0]).toMatchObject({ err: failure, spanName: "buddy.memory.extract", sessionId: work.sessionId });
});

test("an extraction the provider refuses counts nothing and reads its entries again at the next one", SLOW, async () => {
  using replies = finiteReplies("refused", [reply("One."), reply("Two."), reply("Three."), facts([PREFERENCE])]);
  const { options, sent, control } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One.", "Two."]);

  control.refuseStructured = true;
  await idle(root);
  expect(sent).toHaveLength(3);
  expect(isStructured(sent[2])).toBe(true);
  expect(await spentTokens(work)).toBe(2 * CALL_TOKENS);
  await expect(work.caller.buddy.listMemories()).resolves.toStrictEqual([]);

  // Nothing was recorded, so the next extraction starts from the first message again.
  control.refuseStructured = false;
  await builds(root, work, ["Three."]);
  await idle(root);
  expect(sent).toHaveLength(5);
  expect(userTextOf(sent[4])).toContain("User: One.");
  await expect(work.caller.buddy.listMemories()).resolves.toMatchObject([PREFERENCE]);
});

// Every line is 50 tokens, so the share of the context an extraction may read is a whole number of lines.
const LINE_CHARS = 200;
const askOf = (name: string): string => name.padEnd(LINE_CHARS - "User: ".length, "-");
const answerOf = (name: string): string => name.padEnd(LINE_CHARS - `${BUDDY_MEMORY_SPEAKER}: `.length, "-");

test.for([
  ["three newest lines fit the share, so the oldest is left out", 300, 3],
  ["not even the newest line fits the share, so nothing is asked", 80, 0],
] as const)("an extraction reads only the newest lines that fit half the context: %s", SLOW, async ([, size, lines]) => {
  const asks = [askOf("U1"), askOf("U2")];
  const answers = [answerOf("B1"), answerOf("B2")];
  const built = [reply(answers[0] ?? ""), reply(answers[1] ?? "")];
  using replies = finiteReplies("share", lines === 0 ? built : [...built, facts([PREFERENCE])]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, asks);
  await work.caller.buddy.setContextSize({ tokens: size });

  await idle(root);

  const all = [`User: ${asks[0]}`, `${BUDDY_MEMORY_SPEAKER}: ${answers[0]}`, `User: ${asks[1]}`, `${BUDDY_MEMORY_SPEAKER}: ${answers[1]}`];
  // The extraction's request, if one was made, follows the two builds' own.
  const expected = lines === 0 ? [] : [all.slice(all.length - lines).join("\n")];
  expect(sent.slice(2).map(userTextOf)).toStrictEqual(expected);
});

test("recall shows the best kept facts that fit a tenth of the context, and no more", SLOW, async () => {
  // Fifty tokens each, so a context of 3000 recalls exactly six of the eight.
  const texts = Array.from({ length: 8 }, (_, index) => `Fact ${String(index)} `.padEnd(200, "x"));
  using replies = finiteReplies("recall", [reply("One."), reply("Two."), facts(texts.map((text) => ({ kind: "preference", text }))), reply("Three.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const work = await memoryWorkspace(root);
  await builds(root, work, ["One.", "Two."]);
  await idle(root);
  const listed = await work.caller.buddy.listMemories();
  expect(listed).toHaveLength(8);
  for (const memory of listed) {
    await work.caller.buddy.keepMemory({ memoryId: memory.id });
  }
  await work.caller.buddy.setContextSize({ tokens: 3000 });

  await builds(root, work, ["Three."]);

  expect(texts.filter((text) => systemOf(sent[3]).includes(text))).toHaveLength(6);
});
