// @subject packages/inference/src/backends/agent-sdk/session/store.ts
// @subject packages/inference/src/backends/agent-sdk/session/frames.ts
// The fork-or-reseed rule over a chat that opens with the character's greeting: a transcript that shares nothing with the
// recorded one past the session-only user stub is rewritten under the recorded id, and one that shares the greeting forks.
// The store one turn's runtime reads: seeded frames carry the envelope the runtime writes on its own main chain, the
// cache pin lands on that turn's session alone, and a delete reaches the cache's store.

import type { AgentSdkSessionId } from "@orb/inference";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeChatId } from "@orb/testkit/node/helpers";
import { SessionCache } from "#inference/backends/agent-sdk/session/store.ts";
import type { AgentSeedTurn } from "#inference/contract/chat.ts";

// The directive every Anthropic breakpoint carries, checked against the turn store's own parameter type.
const EPHEMERAL_DIRECTIVE = { type: "ephemeral" } as const satisfies Parameters<SessionCache["turnStore"]>[2];

const log = { debug: (): void => undefined, info: (): void => undefined, warn: (): void => undefined, error: (): void => undefined };
const CHAT = makeChatId();
const IDS = createSeededIds(FIXTURE_ID_CURSOR);
const CONNECTION = IDS.typeId("user_connection");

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

// The runtime's own context attachments as SDK 0.3.306 wrote them into a session transcript after a turn, captured from
// its session file with the working directory replaced: the environment, model and date reminders, each stored with the
// render it would replay. The spawn plugin keeps them out of every request, so no seed carries them.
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

type Entry = { readonly type: string } & Record<string, unknown>;

// What the runtime appends to a session after one turn: its prompt, its context reminders and its reply.
function ranTurn(prompt: string, reply: string): Entry[] {
  return [
    { type: "user", uuid: `ran-user-${prompt}`, parentUuid: null, message: { role: "user", content: [{ type: "text", text: prompt }] } },
    RECORDED_ENVIRONMENT,
    RECORDED_MODEL,
    RECORDED_DATE,
    { type: "assistant", uuid: `ran-assistant-${reply}`, parentUuid: null, message: { role: "assistant", content: [{ type: "text", text: reply }] } },
  ];
}

test("a regenerate rewinds, a slid window reseeds and a new chat seeds with the chat's own frames alone, after the runtime wrote its reminders", async () => {
  const cache = new SessionCache(log);
  const seed = [turn("user", "hi"), turn("assistant", "hello"), turn("user", "Any ships?"), turn("assistant", "None.")];
  const first = await cache.ensureSeededSession(CHAT, CONNECTION, seed);
  if (first.sessionId === null) {
    throw new Error("the first seed made no session");
  }
  const key = { projectKey: "orbweaver", sessionId: first.sessionId };
  await cache.turnStore(first.sessionId, undefined, EPHEMERAL_DIRECTIVE).store.append(key, ranTurn("And now?", "Fog."));
  const typesOf = async (sessionId: string | null): Promise<string[]> =>
    ((await cache.store.load({ projectKey: "orbweaver", sessionId: sessionId ?? first.sessionId })) ?? []).map((frame) => frame.type);
  // Positive control: the runtime's turn, reminders and all, is in the session it ran on.
  expect(await typesOf(first.sessionId)).toEqual(["user", "assistant", "user", "assistant", "user", "attachment", "attachment", "attachment", "assistant"]);

  const rewound = await cache.ensureSeededSession(CHAT, CONNECTION, seed);
  expect(rewound).toEqual({ sessionId: first.sessionId, disposition: "rewound" });
  expect(await typesOf(rewound.sessionId)).toEqual(["user", "assistant", "user", "assistant"]);

  const slid = await cache.ensureSeededSession(CHAT, CONNECTION, [turn("user", "Tell me of the fog."), turn("assistant", "Thick."), turn("user", "And?")]);
  expect(slid).toEqual({ sessionId: first.sessionId, disposition: "reseeded" });
  expect(await typesOf(slid.sessionId)).toEqual(["user", "assistant", "user"]);

  const other = await cache.ensureSeededSession(makeChatId(), CONNECTION, [turn("user", "another chat"), turn("assistant", "ok")]);
  expect(await typesOf(other.sessionId)).toEqual(["user", "assistant"]);
});

const PROJECT_KEY = "orbweaver";
const CACHE_CONTROL = "cache_control";
// A transcript of the runtime's own subagent, which lives under its own subpath of the session.
const SUBAGENT_SUBPATH = "subagents/agent-1";

// Seed one chat and return the key of the session it made.
async function seeded(cache: SessionCache, seed: readonly AgentSeedTurn[]): Promise<{ readonly projectKey: string; readonly sessionId: AgentSdkSessionId }> {
  const { sessionId } = await cache.ensureSeededSession(makeChatId(), CONNECTION, seed);
  if (sessionId === null) {
    throw new Error("the seed made no session");
  }
  return { projectKey: PROJECT_KEY, sessionId };
}

test("every seeded frame carries the main-chain envelope the runtime writes for its own turns", async () => {
  const cache = new SessionCache(log);
  const key = await seeded(cache, [
    turn("user", "hi"),
    { role: "system", content: [{ type: "text", text: "The lamp is low." }] },
    turn("assistant", "hello"),
    turn("user", "Any ships?"),
  ]);
  const frames = (await cache.turnStore(key.sessionId, undefined, EPHEMERAL_DIRECTIVE).store.load(key)) ?? [];
  expect(frames.map((frame) => frame.type)).toEqual(["user", "attachment", "assistant", "user"]);
  for (const frame of frames) {
    expect(frame).toMatchObject({ isSidechain: RECORDED_ENVELOPE.isSidechain, userType: RECORDED_ENVELOPE.userType });
  }
});

test("the cache pin lands on the turn's own main transcript, never on another session or a subagent transcript", async () => {
  const cache = new SessionCache(log);
  const pinned: AgentSeedTurn[] = [turn("user", "hi"), { ...turn("assistant", "hello"), cachePin: true }, turn("user", "Any ships?")];
  const own = await seeded(cache, pinned);
  const other = await seeded(cache, [turn("user", "another chat"), turn("assistant", "ok"), turn("user", "and?")]);
  const view = cache.turnStore(own.sessionId, pinned, EPHEMERAL_DIRECTIVE);
  expect(view.marked()).toBe(false);
  await view.store.append({ ...own, subpath: SUBAGENT_SUBPATH }, ranTurn("Look outside.", "Fog."));

  expect(JSON.stringify(await view.store.load(other))).not.toContain(CACHE_CONTROL);
  expect(JSON.stringify(await view.store.load({ ...own, subpath: SUBAGENT_SUBPATH }))).not.toContain(CACHE_CONTROL);
  expect(view.marked()).toBe(false);
  // Positive control: the same view pins the turn's own transcript.
  expect(JSON.stringify(await view.store.load(own))).toContain(CACHE_CONTROL);
  expect(view.marked()).toBe(true);
});

test("a delete through the store a turn's runtime reads removes the session from the cache's store", async () => {
  const cache = new SessionCache(log);
  const key = await seeded(cache, [turn("user", "hi"), turn("assistant", "hello")]);
  const { delete: remove } = cache.turnStore(key.sessionId, undefined, EPHEMERAL_DIRECTIVE).store;
  if (remove === undefined) {
    throw new Error("the turn's store offers the runtime no delete");
  }
  expect(await cache.store.load(key)).toHaveLength(2);
  await remove(key);
  expect(await cache.store.load(key)).toBeNull();
});
