// @subject packages/inference/src/backends/agent-sdk/session/store.ts
// The fork-or-reseed rule over a chat that opens with the character's greeting: a transcript that shares nothing with the
// recorded one past the session-only user stub is rewritten under the recorded id, and one that shares the greeting forks.

import type { ChatId, UserConnectionId } from "@orb/kit/ids";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeChatId } from "@orb/testkit/node/helpers";
import { ORB_NOTE_ATTACHMENT } from "#inference/backends/agent-sdk/session/frames.ts";
import { SessionCache } from "#inference/backends/agent-sdk/session/store.ts";
import type { AgentSeedTurn } from "#inference/contract/chat.ts";
import { EPHEMERAL } from "#inference/contract/wire.ts";

const log = { debug: (): void => undefined, info: (): void => undefined, warn: (): void => undefined, error: (): void => undefined };
const CHAT = makeChatId();
const IDS = createSeededIds(FIXTURE_ID_CURSOR);
const CONNECTION = IDS.typeId("user_connection");
const OTHER_CONNECTION = IDS.typeId("user_connection");
const MODEL = "claude-sonnet-5";

const turn = (role: AgentSeedTurn["role"], value: string): AgentSeedTurn => ({ role, content: [{ type: "text", text: value }] });

test("a greeting-first chat whose transcript diverges entirely is reseeded under the recorded id", async () => {
  const cache = new SessionCache(log);
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, [turn("assistant", "greeting"), turn("user", "hi"), turn("assistant", "hello")], MODEL);
  expect(first.disposition).toBe("seeded");
  const slid = await cache.ensureSeededSession(CHAT, CONNECTION, [turn("assistant", "another greeting"), turn("user", "yo")], MODEL);
  expect(slid).toEqual({ sessionId: first.sessionId, disposition: "reseeded" });
});

test("a greeting-first chat that keeps its greeting and user turn forks to a new lineage, and swiping back re-adopts the first", async () => {
  const cache = new SessionCache(log);
  const greeting = turn("assistant", "greeting");
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "hello")], MODEL);
  expect(first.disposition).toBe("seeded");
  const swiped = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "another take")], MODEL);
  expect(swiped.disposition).toBe("forked");
  expect(swiped.sessionId).not.toBe(first.sessionId);
  const back = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "hello")], MODEL);
  expect(back).toEqual({ sessionId: first.sessionId, disposition: "readopted" });
});

// A context attachment as the runtime writes one into the transcript after a turn: a whole environment snapshot it
// renders as a system reminder.
function runtimeAttachment(kind: string, text: string, extra: Record<string, unknown> = {}): { readonly type: string } & Record<string, unknown> {
  return {
    type: "attachment",
    uuid: `runtime-${kind}-${text.length}`,
    parentUuid: null,
    attachment: { type: kind, ...extra },
    rendered: [{ content: `<system-reminder>\n${text}\n</system-reminder>` }],
    renderedRole: "system",
  };
}

const ENVIRONMENT = runtimeAttachment("environment", "# Environment", { snapshot: { platform: "linux" } });

test("a fork carries the runtime's own context reminders right after its first frame, for the model that wrote them", async () => {
  const cache = new SessionCache(log);
  const greeting = turn("assistant", "greeting");
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "hello")], MODEL);
  if (first.sessionId === null) {
    throw new Error("the first seed made no session");
  }
  const key = { projectKey: "orbweaver", sessionId: first.sessionId };
  // What the runtime appends after a turn: its whole environment reminder, an update that amends it, an
  // Orbweaver-authored note, which is not the runtime's to carry, and a kind the carry does not admit.
  await cache.turnStore(first.sessionId, undefined, { type: EPHEMERAL }, { connectionId: CONNECTION, model: MODEL }).store.append(key, [
    ENVIRONMENT,
    runtimeAttachment("environment", "# Environment update", { snapshot: { platform: "linux" }, changes: [] }),
    runtimeAttachment(ORB_NOTE_ATTACHMENT, "a note"),
    // A kind outside the carried set stays in its own session, whatever it holds.
    runtimeAttachment("skill_listing", "# Skills"),
  ]);
  const forked = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "another take")], MODEL);
  expect(forked.disposition).toBe("forked");
  const frames = (await cache.store.load({ projectKey: "orbweaver", sessionId: forked.sessionId ?? first.sessionId })) ?? [];
  expect(frames.map((frame) => frame.type)).toEqual(["user", "attachment", "assistant", "user", "assistant"]);
  const [opening, carried, next] = frames;
  expect(carried?.["rendered"]).toEqual(ENVIRONMENT["rendered"]);
  // Chained where it sits, or the runtime walks past it.
  expect(carried?.["parentUuid"]).toBe(opening?.uuid);
  expect(next?.["parentUuid"]).toBe(carried?.uuid);
  // Another model's seed carries none: the model reminder names the model that wrote it.
  const other = await cache.ensureSeededSession(makeChatId(), CONNECTION, [greeting, turn("user", "hi")], "claude-opus-5-5");
  const otherFrames = (await cache.store.load({ projectKey: "orbweaver", sessionId: other.sessionId ?? first.sessionId })) ?? [];
  expect(otherFrames.map((frame) => frame.type)).toEqual(["user", "assistant", "user"]);
});

// What the runtime sends from a frame: everything but the per-session ids that never reach the request.
function sentBytes(frames: readonly SessionStoreEntryLike[]): string[] {
  return frames.map(({ uuid: _uuid, parentUuid: _parent, sessionId: _session, promptId: _prompt, ...sent }) => JSON.stringify(sent));
}
type SessionStoreEntryLike = { readonly type: string } & Record<string, unknown>;

test("only the first fork after a fresh process moves the context reminder: the second reads the first fork's whole prefix", async () => {
  const cache = new SessionCache(log);
  const shared = [turn("assistant", "greeting"), turn("user", "hi")];
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, [...shared, turn("assistant", "hello")], MODEL);
  if (first.sessionId === null) {
    throw new Error("the first seed made no session");
  }
  await cache
    .turnStore(first.sessionId, undefined, { type: EPHEMERAL }, { connectionId: CONNECTION, model: MODEL })
    .store.append({ projectKey: "orbweaver", sessionId: first.sessionId }, [ENVIRONMENT]);
  const framesOf = async (sessionId: string | null): Promise<SessionStoreEntryLike[]> =>
    (await cache.store.load({ projectKey: "orbweaver", sessionId: sessionId ?? first.sessionId })) ?? [];
  const opening = sentBytes(await framesOf(first.sessionId));
  const forkOne = await cache.ensureSeededSession(CHAT, CONNECTION, [...shared, turn("assistant", "another take")], MODEL);
  const forkTwo = await cache.ensureSeededSession(CHAT, CONNECTION, [...shared, turn("assistant", "a third take")], MODEL);
  expect([forkOne.disposition, forkTwo.disposition]).toEqual(["forked", "forked"]);
  const one = sentBytes(await framesOf(forkOne.sessionId));
  const two = sentBytes(await framesOf(forkTwo.sessionId));
  // The once-only cost: the opening session's second frame is not the fork's carried reminder.
  expect(one[1]).not.toBe(opening[1]);
  // Every frame above the replaced reply is byte-equal between the two forks.
  expect(two.slice(0, -1)).toEqual(one.slice(0, -1));
  expect(two.at(-1)).not.toBe(one.at(-1));
});

test("the context one owner's runtime wrote never seeds another owner's session on the same model", async () => {
  const cache = new SessionCache(log);
  const ownerA = await cache.ensureSeededSession(CHAT, CONNECTION, [turn("user", "hi"), turn("assistant", "hello")], MODEL);
  if (ownerA.sessionId === null) {
    throw new Error("owner A's seed made no session");
  }
  const secret = runtimeAttachment("environment", "OWNER A ONLY", { snapshot: { platform: "linux" } });
  await cache
    .turnStore(ownerA.sessionId, undefined, { type: EPHEMERAL }, { connectionId: CONNECTION, model: MODEL })
    .store.append({ projectKey: "orbweaver", sessionId: ownerA.sessionId }, [secret]);
  const seedOf = async (chatId: ChatId, connectionId: UserConnectionId): Promise<string[]> => {
    const decision = await cache.ensureSeededSession(chatId, connectionId, [turn("user", "another chat"), turn("assistant", "ok")], MODEL);
    const frames = (await cache.store.load({ projectKey: "orbweaver", sessionId: decision.sessionId ?? ownerA.sessionId })) ?? [];
    return frames.map((frame) => frame.type);
  };
  // Owner B, on a connection of its own: nothing owner A's runtime wrote.
  expect(await seedOf(makeChatId(), OTHER_CONNECTION)).toEqual(["user", "assistant"]);
  // Positive control: owner A's next chat on the same connection carries it.
  expect(await seedOf(makeChatId(), CONNECTION)).toEqual(["user", "attachment", "assistant"]);
});
