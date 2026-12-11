// @subject packages/inference/src/backends/agent-sdk/session/store.ts
// The fork-or-reseed rule over a chat that opens with the character's greeting: a transcript that shares nothing with the
// recorded one past the session-only user stub is rewritten under the recorded id, and one that shares the greeting forks.

import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeChatId } from "@orb/testkit/node/helpers";
import { SessionCache } from "#inference/backends/agent-sdk/session/store.ts";
import type { AgentSeedTurn } from "#inference/contract/chat.ts";

const log = { debug: (): void => undefined, info: (): void => undefined, warn: (): void => undefined, error: (): void => undefined };
const CHAT = makeChatId();
const CONNECTION = createSeededIds(FIXTURE_ID_CURSOR).typeId("user_connection");

const turn = (role: AgentSeedTurn["role"], value: string): AgentSeedTurn => ({ role, content: [{ type: "text", text: value }] });

test("a greeting-first chat whose transcript diverges entirely is reseeded under the recorded id", async () => {
  const cache = new SessionCache(log);
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, [turn("assistant", "greeting"), turn("user", "hi"), turn("assistant", "hello")]);
  expect(first.disposition).toBe("seeded");
  const slid = await cache.ensureSeededSession(CHAT, CONNECTION, [turn("assistant", "another greeting"), turn("user", "yo")]);
  expect(slid).toEqual({ sessionId: first.sessionId, disposition: "reseeded" });
});

test("a greeting-first chat that keeps its greeting and user turn forks to a new lineage, and swiping back re-adopts the first", async () => {
  const cache = new SessionCache(log);
  const greeting = turn("assistant", "greeting");
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "hello")]);
  expect(first.disposition).toBe("seeded");
  const swiped = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "another take")]);
  expect(swiped.disposition).toBe("forked");
  expect(swiped.sessionId).not.toBe(first.sessionId);
  const back = await cache.ensureSeededSession(CHAT, CONNECTION, [greeting, turn("user", "hi"), turn("assistant", "hello")]);
  expect(back).toEqual({ sessionId: first.sessionId, disposition: "readopted" });
});
