// @subject packages/inference/src/backends/agent-sdk/session/frames.ts
// The resume gate compares a stored session with the seed run by run: consecutive same-role rows are one run on both sides,
// so a split a role floor keeps apart still matches, while an edit to any row inside a run, or a seed that grew, does not.
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import {
  buildSeedFrames,
  isBranchDivergence,
  pinnedRunOf,
  sessionContainsSeedPrefix,
  sessionMatchesSeed,
  toSeedTurns,
  withCachePin,
} from "#inference/backends/agent-sdk/session/frames.ts";
import type { SessionCache } from "#inference/backends/agent-sdk/session/store.ts";
import type { AgentSeedTurn } from "#inference/contract/chat.ts";
import { AGENT_PROMPT_TAIL_JOINER } from "#inference/contract/chat.ts";
import { agentSdkSessionIdSchema } from "#inference/contract/identity.ts";

// The directive every Anthropic breakpoint carries, checked against the turn store's own parameter type.
const EPHEMERAL_DIRECTIVE = { type: "ephemeral" } as const satisfies Parameters<SessionCache["turnStore"]>[2];

const CACHE_CONTROL = "cache_control";
const messageSchema = z.looseObject({ role: z.string(), content: z.unknown() });
const SESSION = agentSdkSessionIdSchema.parse("6f9619ff-8b86-4011-b42d-00c04fc964ff");

const turn = (role: AgentSeedTurn["role"], value: string): AgentSeedTurn => ({ role, content: [{ type: "text", text: value }] });
const user = (value: string): AgentSeedTurn => turn("user", value);
const assistant = (value: string): AgentSeedTurn => turn("assistant", value);

/** The frames a session holds after it was seeded from `seed`. */
const storedFrom = (seed: readonly AgentSeedTurn[]): ReturnType<typeof buildSeedFrames> => buildSeedFrames(seed, SESSION);

test("a seed that splits a run where the stored session split it elsewhere still matches, and a seed with an edited row inside the run does not", () => {
  const stored = storedFrom([user("hi"), assistant("ab"), assistant("c")]);
  expect(sessionMatchesSeed(stored, [user("hi"), assistant("a"), assistant("bc")])).toBe(true);
  // The later row of the run is what changed: dropping it from the comparison would resume the stale session.
  expect(sessionMatchesSeed(stored, [user("hi"), assistant("ab"), assistant("edited")])).toBe(false);
  expect(sessionMatchesSeed(stored, [user("hi"), assistant("ab")])).toBe(false);
  expect(sessionMatchesSeed(stored, [user("hi"), assistant("ab"), assistant("c"), user("more")])).toBe(false);
});

test("an edit to the first row of a run, or to a later run, is a divergence that keeps the shared lead", () => {
  const stored = storedFrom([user("hi"), assistant("one"), assistant("two"), user("next"), assistant("last")]);
  const seed = [user("hi"), assistant("one"), assistant("TWO"), user("next"), assistant("last")];
  expect(sessionMatchesSeed(stored, seed)).toBe(false);
  expect(sessionContainsSeedPrefix(stored, seed)).toBe(false);
  // The opening user run is still shared, so this is a branch and not an unrelated transcript.
  expect(isBranchDivergence(stored, seed, false)).toBe(true);
  expect(isBranchDivergence(stored, [user("other"), assistant("one")], false)).toBe(false);
});

test("a user run of several rows is one prompt joined the way the turn sends it, and an empty row adds no separator", () => {
  const stored = storedFrom([user(`first${AGENT_PROMPT_TAIL_JOINER}second`)]);
  expect(sessionMatchesSeed(stored, [user("first"), user("second")])).toBe(true);
  expect(sessionMatchesSeed(stored, [user("first"), user(""), user("second")])).toBe(true);
  expect(sessionMatchesSeed(stored, [user("first"), user("other")])).toBe(false);
  // An assistant run joins with nothing between its rows.
  expect(sessionMatchesSeed(storedFrom([user("hi"), assistant("ab")]), [user("hi"), assistant("a"), assistant("b")])).toBe(true);
  expect(sessionMatchesSeed(storedFrom([user("hi"), assistant("a b")]), [user("hi"), assistant("a"), assistant("b")])).toBe(false);
});

test("a stored session that grew past the seed holds the seed as its prefix without matching it", () => {
  const stored = storedFrom([user("hi"), assistant("hello"), user("again")]);
  const seed = [user("hi"), assistant("hello")];
  expect(sessionContainsSeedPrefix(stored, seed)).toBe(true);
  expect(sessionMatchesSeed(stored, seed)).toBe(false);
});

test("trailing whitespace the session's mirrored frame keeps does not make the run differ from the trimmed seed", () => {
  const stored = storedFrom([user("hi"), assistant("reply \n")]);
  expect(sessionMatchesSeed(stored, [user("hi"), assistant("reply")])).toBe(true);
  expect(sessionMatchesSeed(stored, [user("hi"), assistant("reply!")])).toBe(false);
});

// A chat that opens with the character's greeting gets a session-only user stub in front of both sides; the stub is the
// same on every such chat, so it is not a lead the two transcripts share.
test("two greeting-first transcripts that share nothing past the stub are not a branch, and one that shares the greeting is", () => {
  const stored = storedFrom(toSeedTurns([assistant("greeting"), user("hi"), assistant("hello")]));
  const unrelated = toSeedTurns([assistant("another greeting"), user("yo")]);
  expect(isBranchDivergence(stored, unrelated, true)).toBe(false);
  const edited = toSeedTurns([assistant("greeting"), user("hi"), assistant("edited")]);
  expect(isBranchDivergence(stored, edited, true)).toBe(true);
  // A user-first chat keeps its lead: its first run is a real turn.
  expect(isBranchDivergence(storedFrom([user("hi"), assistant("a")]), [user("hi"), assistant("b")], false)).toBe(true);
});

test("a loaded transcript drops every breakpoint an earlier prompt persisted and carries this turn's pin on its run alone", () => {
  const directive = EPHEMERAL_DIRECTIVE;
  const seed = [user("hi"), assistant("one"), assistant("two"), { ...user("next"), cachePin: true as const }, assistant("last")];
  const stored = storedFrom(seed).map((entry) => {
    const message = messageSchema.parse(entry["message"]);
    // A prompt the runtime persisted with the marker a previous turn put on it.
    return message.role === "assistant" && JSON.stringify(message.content).includes("one")
      ? { ...entry, message: { ...message, content: [{ type: "text", text: "one", [CACHE_CONTROL]: directive }] } }
      : entry;
  });
  const marks = (entries: Parameters<typeof withCachePin>[0]): string[] =>
    entries.flatMap((entry) => (JSON.stringify(entry["message"] ?? null).includes(CACHE_CONTROL) ? [JSON.stringify(entry["message"])] : []));
  expect(marks(stored)).toHaveLength(1);
  const cleared = withCachePin(stored, null);
  expect(cleared.marked).toBe(false);
  expect(marks(cleared.entries)).toEqual([]);
  const run = pinnedRunOf(toSeedTurns(seed));
  expect(run).toBe(2);
  const pinned = withCachePin(stored, run === null ? null : { run, directive });
  expect(pinned.marked).toBe(true);
  expect(marks(pinned.entries)).toEqual([JSON.stringify({ role: "user", content: [{ type: "text", text: "next", [CACHE_CONTROL]: directive }] })]);
  // The stored rows themselves never change.
  expect(marks(stored)).toHaveLength(1);
});
