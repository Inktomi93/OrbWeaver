// @subject packages/inference/src/backends/agent-sdk/session/store.ts
// The fork-or-reseed rule over a chat that opens with the character's greeting: a transcript that shares nothing with the
// recorded one past the session-only user stub is rewritten under the recorded id, and one that shares the greeting forks.

import type { ChatId, UserConnectionId } from "@orb/kit/ids";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeChatId } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { ORB_NOTE_ATTACHMENT } from "#inference/backends/agent-sdk/session/frames.ts";
import { SessionCache } from "#inference/backends/agent-sdk/session/store.ts";
import type { AgentSeedTurn } from "#inference/contract/chat.ts";

// The directive every Anthropic breakpoint carries, checked against the turn store's own parameter type.
const EPHEMERAL_DIRECTIVE = { type: "ephemeral" } as const satisfies Parameters<SessionCache["turnStore"]>[2];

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

// The runtime's own context attachments as SDK 0.3.306 wrote them into a session transcript, captured from its session
// file with the working directory replaced: the environment, model and date reminders, each stored with the render it
// replays as a system message.
const RECORDED_ENVELOPE = {
  isSidechain: false,
  type: "attachment",
  timestamp: "2026-12-11T22:14:47.429Z",
  userType: "external",
  entrypoint: "sdk-ts",
  cwd: "/srv/orbweaver/users/spawn-cwd",
  sessionId: "19430d2a-a10a-4341-9332-e13cf4da4793",
  version: "2.1.306",
  gitBranch: "HEAD",
} as const;
const RECORDED_ENVIRONMENT = {
  ...RECORDED_ENVELOPE,
  parentUuid: "98183c0d-4475-4e2b-93f1-7097a8ba9abd",
  uuid: "ee471c49-be00-4e1e-81e8-d1e6c5a51c04",
  attachment: {
    type: "environment",
    snapshot: {
      workingDirectory: "/srv/orbweaver/users/spawn-cwd",
      isWorktree: false,
      isGitRepo: false,
      additionalWorkingDirectories: [],
      platform: "linux",
      shell: "bash",
      osVersion: "Linux 7.0.0-43-generic",
    },
  },
  rendered: [
    {
      content:
        "<system-reminder>\n# Environment\nYou have been invoked in the following environment: \n - Primary working directory: /srv/orbweaver/users/spawn-cwd\n - Is a git repository: false\n - Platform: linux\n - Shell: bash\n - OS Version: Linux 7.0.0-43-generic\n</system-reminder>",
    },
  ],
  renderedRole: "system",
};
const RECORDED_MODEL = {
  ...RECORDED_ENVELOPE,
  parentUuid: "ee471c49-be00-4e1e-81e8-d1e6c5a51c04",
  uuid: "280a13b5-8de5-482d-8ed9-4dcf48b05fb6",
  attachment: {
    type: "model",
    identity: { modelId: "claude-sonnet-5", marketingName: "Sonnet 5", knowledgeCutoff: "January 2026" },
    text: "You are powered by the model named Sonnet 5. The exact model ID is claude-sonnet-5. Assistant knowledge cutoff is January 2026.",
  },
  rendered: [
    {
      content:
        "<system-reminder>\nYou are powered by the model named Sonnet 5. The exact model ID is claude-sonnet-5. Assistant knowledge cutoff is January 2026.\n</system-reminder>",
    },
  ],
  renderedRole: "system",
};
const RECORDED_DATE = {
  ...RECORDED_ENVELOPE,
  parentUuid: "280a13b5-8de5-482d-8ed9-4dcf48b05fb6",
  uuid: "10882feb-247b-4be5-84e5-0b0e59552108",
  attachment: { type: "date", date: "2026-12-11" },
  rendered: [{ content: "<system-reminder>\nToday's date is 2026-12-11.\n</system-reminder>" }],
  renderedRole: "system",
};

// Another attachment of a kind in the recorded envelope, rendered as `text`.
function runtimeAttachment(kind: string, text: string, extra: Record<string, unknown> = {}): { readonly type: string } & Record<string, unknown> {
  return {
    ...RECORDED_ENVELOPE,
    uuid: `runtime-${kind}-${text.length}`,
    parentUuid: null,
    attachment: { type: kind, ...extra },
    rendered: [{ content: `<system-reminder>\n${text}\n</system-reminder>` }],
    renderedRole: "system",
  };
}

const ENVIRONMENT = RECORDED_ENVIRONMENT;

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
  await cache.turnStore(first.sessionId, undefined, EPHEMERAL_DIRECTIVE, { connectionId: CONNECTION, model: MODEL }).store.append(key, [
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
    .turnStore(first.sessionId, undefined, EPHEMERAL_DIRECTIVE, { connectionId: CONNECTION, model: MODEL })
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
    .turnStore(ownerA.sessionId, undefined, EPHEMERAL_DIRECTIVE, { connectionId: CONNECTION, model: MODEL })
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

type Entry = { readonly type: string } & Record<string, unknown>;

// What the runtime appends to a session after one turn: its prompt, its context reminders and its reply.
function ranTurn(prompt: string, reply: string, context: readonly Entry[]): Entry[] {
  return [
    { type: "user", uuid: `ran-user-${prompt}`, parentUuid: null, message: { role: "user", content: [{ type: "text", text: prompt }] } },
    ...context,
    { type: "assistant", uuid: `ran-assistant-${reply}`, parentUuid: null, message: { role: "assistant", content: [{ type: "text", text: reply }] } },
  ];
}

// The kind of each runtime context attachment in `frames`, in order.
function contextKinds(frames: readonly Entry[]): unknown[] {
  return frames.flatMap((frame) => (frame.type === "attachment" ? [z.object({ type: z.string() }).parse(frame["attachment"]).type] : []));
}

test("a regenerate rewinds and a slid window reseeds in place, each carrying every context reminder once, after the first frame", async () => {
  const cache = new SessionCache(log);
  const seed = [turn("user", "hi"), turn("assistant", "hello"), turn("user", "Any ships?"), turn("assistant", "None.")];
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, seed, MODEL);
  if (first.sessionId === null) {
    throw new Error("the first seed made no session");
  }
  const key = { projectKey: "orbweaver", sessionId: first.sessionId };
  const { store } = cache.turnStore(first.sessionId, undefined, EPHEMERAL_DIRECTIVE, { connectionId: CONNECTION, model: MODEL });
  await store.append(key, ranTurn("And now?", "Fog.", [RECORDED_ENVIRONMENT, RECORDED_MODEL, RECORDED_DATE]));
  const framesOf = async (sessionId: string | null): Promise<Entry[]> =>
    (await cache.store.load({ projectKey: "orbweaver", sessionId: sessionId ?? first.sessionId })) ?? [];

  const rewound = await cache.ensureSeededSession(CHAT, CONNECTION, seed, MODEL);
  expect(rewound).toEqual({ sessionId: first.sessionId, disposition: "rewound" });
  const rewoundFrames = await framesOf(rewound.sessionId);
  expect(rewoundFrames.map((frame) => frame.type)).toEqual(["user", "attachment", "attachment", "attachment", "assistant", "user", "assistant"]);
  expect(contextKinds(rewoundFrames)).toEqual(["environment", "model", "date"]);
  expect(rewoundFrames.slice(1, 4).map((frame) => frame["rendered"])).toEqual([RECORDED_ENVIRONMENT.rendered, RECORDED_MODEL.rendered, RECORDED_DATE.rendered]);
  // Chained in order behind the first frame, and stamped with its time, so the runtime walks each one once.
  expect(rewoundFrames.slice(1, 5).map((frame) => frame["parentUuid"])).toEqual(rewoundFrames.slice(0, 4).map((frame) => frame["uuid"]));
  expect(new Set(rewoundFrames.slice(0, 4).map((frame) => frame["timestamp"])).size).toBe(1);

  const slid = await cache.ensureSeededSession(
    CHAT,
    CONNECTION,
    [turn("user", "Tell me of the fog."), turn("assistant", "Thick."), turn("user", "And?")],
    MODEL,
  );
  expect(slid).toEqual({ sessionId: first.sessionId, disposition: "reseeded" });
  expect(contextKinds(await framesOf(slid.sessionId))).toEqual(["environment", "model", "date"]);
});

test("a newer reminder of a kind replaces the older where it sat, and only a whole system-rendered one is learned", async () => {
  const cache = new SessionCache(log);
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, [turn("user", "hi"), turn("assistant", "hello")], MODEL);
  if (first.sessionId === null) {
    throw new Error("the first seed made no session");
  }
  const key = { projectKey: "orbweaver", sessionId: first.sessionId };
  const { store } = cache.turnStore(first.sessionId, undefined, EPHEMERAL_DIRECTIVE, { connectionId: CONNECTION, model: MODEL });
  await store.append(key, [RECORDED_ENVIRONMENT, RECORDED_DATE]);
  const nextDay = {
    ...RECORDED_DATE,
    uuid: "next-day",
    attachment: { type: "date", date: "2026-12-12" },
    rendered: [{ content: "Today's date is 2026-12-12." }],
  };
  // Neither replays as a system message: the runtime stores no render for an attachment it could not render, and
  // names the user role for one it renders as user text.
  const unrendered = { ...RECORDED_ENVIRONMENT, uuid: "unrendered", rendered: undefined, renderedRole: undefined };
  const userRendered = { ...RECORDED_MODEL, uuid: "user-rendered", renderedRole: "user" };
  await store.append(key, [nextDay, unrendered, userRendered]);
  const other = await cache.ensureSeededSession(makeChatId(), CONNECTION, [turn("user", "another chat"), turn("assistant", "ok")], MODEL);
  const frames = (await cache.store.load({ projectKey: "orbweaver", sessionId: other.sessionId ?? first.sessionId })) ?? [];
  expect(contextKinds(frames)).toEqual(["environment", "date"]);
  expect(frames.slice(1, 3).map((frame) => frame["rendered"])).toEqual([RECORDED_ENVIRONMENT.rendered, nextDay.rendered]);
});
