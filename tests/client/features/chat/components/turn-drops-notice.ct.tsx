// @subject packages/client/src/features/chat/lib/turn-warning-surface.ts
// The dropped-settings notice after a turn, as the host's room shows it. It is said once per preset and connection pair:
// the same drops on the same pair stay quiet, and another model or another default preset says its set again. The
// notice's door opens the host's default preset on its Params view; a cache control, which is no setting of the preset,
// offers no such door, and neither does a pinned Protocol that names the one Auto would use. A dropped own-server option's
// door opens the host's chat connection on its own-server options, and a stored row that names no feature names them all.
// The turns arrive over the room's scripted socket as the server sends them.

import { CHAT_API_LABELS, CHAT_CONTINUE_REPLY_NAME, factRowId, MAX_CONTEXT_NAME } from "@orb/client/lib";
import type { ChatWarning } from "@orb/contracts/chat";
import { OWN_SERVER_FEATURES_IGNORED_CODE, SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { BUILTIN_PROVIDERS, OWN_SERVER_FEATURES, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { StreamFrame } from "@orb/contracts/stream";
import { NATIVE_BAN_LIMITS } from "@orb/contracts/word-lists";
import type { ChatId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { groupThousands } from "@orb/kit/strings";
import { seedShellState } from "@orb/testkit/browser/spec";
import type { TrpcRecorder } from "@orb/testkit/ct";
import {
  createShellAmbientReads,
  noticeToast,
  ROOM_PROCEDURES,
  routeAuthConfig,
  routeOrbSocket,
  routeTrpc,
  SECTION_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { OPEN_CONNECTIONS_NAME } from "#client/features/chat/lib/send-failure-copy.ts";
import { OPEN_OWN_SERVER_OPTIONS_NAME, OPEN_PARAMS_NAME, turnDropsNotice, warningNotice } from "#client/features/chat/lib/warning-notice.ts";
import { PRESET_EDITOR_VIEW_LABELS } from "#client/features/preset/lib/preset-names.ts";
import { FACT_GROUP_LABELS } from "#client/lib/endpoint-feature-leaves.ts";
import { ALERTS_REGION_NAME, TOAST_CLOSE_NAME } from "#ui/primitives/toast/toast-names.ts";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { findHostedRoom } from "./hosted-room.fixtures.ts";

const STORY = "tests/client/features/chat/components/_turn-drops-notice-stories/TurnDropsRoomStory";
// Past any sequence the corpus room holds, so the scripted frames land as new live events.
const FIRST_SEQ = 1_000_000;
// More reconnects than the case waits through before it closes the notice; each one is a dropped connection.
const RECONNECTS_UNTIL_CLOSED = 1000;
const PROVIDER = BUILTIN_PROVIDERS[0]?.id;
const MODEL = "vendor/first";
const OTHER_MODEL = "vendor/second";
const TOP_K: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.samplingKnobDropped, knob: "topK" };
const CACHE: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.cacheControlAdjusted };
// A pinned Protocol that gave up a setting while the Responses route would have kept every one.
const PINNED_FELL_BACK: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.pinnedRouteFellBack, autoApi: "responses" };
// Two banned phrases of three left out while one rode, and all of them left out.
const SOME_PHRASES: ChatWarning = {
  code: SETTINGS_ADJUSTED_CODE,
  adjustment: WARNING_CODE.samplingKnobDropped,
  knob: "bannedStrings",
  droppedCount: 2,
  sentCount: 1,
};
// Six stop sequences asked for, four kept: the model's ceiling cut the last two.
const CLIPPED_STOPS: ChatWarning = {
  code: SETTINGS_ADJUSTED_CODE,
  adjustment: WARNING_CODE.samplingKnobDropped,
  knob: "stop",
  droppedCount: 2,
  sentCount: 4,
};
const SEQUENCE_PHRASES: ChatWarning = { ...SOME_PHRASES, cause: "sequence" };
const TOKENIZER_PHRASES: ChatWarning = { ...SOME_PHRASES, cause: "tokenizer" };
const ALL_PHRASES: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.samplingKnobDropped, knob: "bannedStrings" };
// Orbweaver's own ban kept one phrase after every retry at its place: the ban ran, so this is no drop of the phrases.
const KEPT_AFTER_RETRIES: ChatWarning = { ...ALL_PHRASES, cause: "kept-after-retries" };
// A warning with its own notice: once it shows, every frame sent before it was handled.
const SENTINEL: ChatWarning = { code: "provider_refused" };
const DOWNGRADED: ChatWarning = { code: "model_downgraded" };
const OWN_SERVER_IGNORED: ChatWarning = { code: OWN_SERVER_FEATURES_IGNORED_CODE, features: ["antislop"] };
// The reads the preset editor makes once the notice's door has opened it.
const PRESET_PROCEDURES = [
  "settings.getUserSettings",
  "sessions.me",
  "preset.get",
  "preset.update",
  "preset.list",
  "preset.resolveEffective",
  "preset.listUsage",
  "wordLists.list",
  "wordLists.status",
  "connection.resolveChatCapability",
  "connection.providersAvailable",
  "connection.list",
] as const;
// The reads the connection editor makes once the own-server notice's door has opened it.
const EDITOR_PROCEDURES = [
  "credentials.list",
  "credentials.storageStatus",
  "connection.get",
  "connection.capabilities",
  "connection.catalogModels",
  "connection.resolveExplain",
  "connection.embedSpaceChangePreview",
  "search.spaceStatus",
  "connection.update",
] as const;
test.use({ viewport: { width: 1280, height: 1000 }, isMobile: false, hasTouch: false });

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

/** One whole turn on a model: it starts, raises each warning, and completes, on seqs the room has not passed. */
function turnFrames(
  room: { readonly root: Harness; readonly chatId: ChatId },
  turn: { readonly model: string; readonly warnings: readonly ChatWarning[]; readonly from: number },
): readonly StreamFrame[] {
  const { root, chatId } = room;
  const { model, warnings, from } = turn;
  if (PROVIDER === undefined) {
    throw new Error("The product lists no built-in provider");
  }
  const turnId = root.idSource.typeId(ID_PREFIX.chatTurn);
  return [
    {
      channel: "chat",
      chatId,
      seq: from,
      event: { type: "turnStarted", chatId, turnId, intent: "send", api: null, provider: PROVIDER, model, speakerCharacterId: null, targetMessageId: null },
    },
    ...warnings.map((warning, index): StreamFrame => ({ channel: "chat", chatId, seq: from + 1 + index, event: { type: "warning", chatId, ...warning } })),
    { channel: "chat", chatId, seq: from + 1 + warnings.length, event: { type: "turnCompleted", chatId, turnId, intent: "send", messageId: null } },
  ];
}

async function serveRoom(
  page: Page,
  {
    root,
    corpus,
    host,
    chatId,
    extra = [],
  }: {
    readonly root: Harness;
    readonly corpus: Parameters<typeof createShellAmbientReads>[0];
    readonly host: Caller;
    readonly chatId: ChatId;
    /** Reads a surface the case opens from the room makes. */
    readonly extra?: readonly (typeof EDITOR_PROCEDURES)[number][];
  },
): Promise<TrpcRecorder> {
  await seedShellState(page, { activeSection: "chats" });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  return routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(host, [
      ...SECTION_PROCEDURES,
      ...ROOM_PROCEDURES,
      ...PRESET_PROCEDURES,
      ...extra,
      "notifications.presence",
      "rpg.getGame",
      "rpg.listTurnToolCalls",
    ]),
    "stream.attach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
  });
}

test("the same drops on the same preset and connection stay quiet, and another model or default preset says them again", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  const room = { root, chatId };
  const first = await host.preset.create({ name: "First default", kind: "generation" });
  const second = await host.preset.create({ name: "Second default", kind: "generation" });
  await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: first.id } });
  const settingsChanged: StreamFrame = { channel: "user", event: { type: "settingsChanged" } };
  // Each connection serves the frames of the phase the case has reached, and ends without a close, so the client keeps
  // reconnecting; a repeat of a phase's frames is a replay the seq guard drops. The first connection opened after a
  // close serves the next phase.
  const phases: readonly (readonly StreamFrame[])[] = [
    turnFrames(room, { model: MODEL, warnings: [TOP_K], from: FIRST_SEQ }),
    // The next turn: the same drops on the same pair, then a frame with its own notice.
    [
      ...turnFrames(room, { model: MODEL, warnings: [TOP_K], from: FIRST_SEQ + 10 }),
      { channel: "chat", chatId, seq: FIRST_SEQ + 20, event: { type: "warning", chatId, ...SENTINEL } },
    ],
    // Another model on the same preset.
    turnFrames(room, { model: OTHER_MODEL, warnings: [TOP_K], from: FIRST_SEQ + 30 }),
    // The host switches default preset: the page learns of it through the user bus and reads the settings again.
    [settingsChanged],
    // The model the first pair knew, under the other preset.
    turnFrames(room, { model: MODEL, warnings: [TOP_K], from: FIRST_SEQ + 40 }),
  ];
  let phase = 0;
  const calls = await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(phases[phase] ?? []),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();
  const toasts = page.getByRole("region", { name: ALERTS_REGION_NAME, exact: true }).locator('[data-slot="toast-root"]');
  const close = async (notice: ReturnType<typeof noticeToast>): Promise<void> => {
    await notice.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
    await expect(notice).toHaveCount(0);
    phase += 1;
  };

  const dropped = noticeToast(page, warningNotice(TOP_K));
  await expect(dropped).toBeVisible();
  await close(dropped);

  // Once the sentinel shows, the second turn was handled, and its repeat of the same drops raised nothing.
  const said = noticeToast(page, warningNotice(SENTINEL));
  await expect(said).toBeVisible();
  await expect(toasts).toHaveCount(1);
  await close(said);

  // The positive control: a pair the room has not seen says its set.
  const otherModel = noticeToast(page, warningNotice(TOP_K));
  await expect(otherModel).toBeVisible();
  await otherModel.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
  await expect(otherModel).toHaveCount(0);

  await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: second.id } });
  const readsBefore = calls.count("settings.getUserSettings");
  phase += 1;
  // The user bus frame reaches the page, which reads the new default; the turn of the next phase starts after that read.
  await expect.poll(() => calls.count("settings.getUserSettings")).toBeGreaterThan(readsBefore);
  phase += 1;
  const otherPreset = noticeToast(page, warningNotice(TOP_K));
  await expect(otherPreset).toBeVisible();
});

// A plan limit downgrades every turn until it resets, so a downgrade is said when it starts and not on each repeat.
test("a model downgrade on every turn of one connection is said once", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  const room = { root, chatId };
  const phases: readonly (readonly StreamFrame[])[] = [
    turnFrames(room, { model: MODEL, warnings: [DOWNGRADED], from: FIRST_SEQ }),
    [
      ...turnFrames(room, { model: MODEL, warnings: [DOWNGRADED], from: FIRST_SEQ + 10 }),
      { channel: "chat", chatId, seq: FIRST_SEQ + 20, event: { type: "warning", chatId, ...SENTINEL } },
    ],
  ];
  let phase = 0;
  await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(phases[phase] ?? []),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();
  const toasts = page.getByRole("region", { name: ALERTS_REGION_NAME, exact: true }).locator('[data-slot="toast-root"]');

  const downgraded = noticeToast(page, warningNotice(DOWNGRADED));
  await expect(downgraded).toBeVisible();
  // The notice sends the reader to the connection whose model they should check, so it carries the connection door.
  await expect(downgraded.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toBeVisible();
  await downgraded.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
  await expect(downgraded).toHaveCount(0);
  phase += 1;

  // Once the sentinel shows, the second turn was handled, and its repeat of the downgrade raised nothing.
  await expect(noticeToast(page, warningNotice(SENTINEL))).toBeVisible();
  await expect(toasts).toHaveCount(1);
});

test("a partial banned-phrase drop raises its own notice, which says the rest were sent, and a whole drop keeps the plain one", async ({
  corpus,
  mount,
  page,
}) => {
  // The two cases must read differently, or a ban that partly works reads as one that failed.
  expect(warningNotice(SOME_PHRASES)).not.toEqual(warningNotice(ALL_PHRASES));
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  const room = { root, chatId };
  const phases: readonly (readonly StreamFrame[])[] = [
    turnFrames(room, { model: MODEL, warnings: [SOME_PHRASES], from: FIRST_SEQ }),
    turnFrames(room, { model: OTHER_MODEL, warnings: [ALL_PHRASES], from: FIRST_SEQ + 10 }),
  ];
  let phase = 0;
  await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(phases[phase] ?? []),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  const some = noticeToast(page, warningNotice(SOME_PHRASES));
  await expect(some).toBeVisible();
  await some.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
  await expect(some).toHaveCount(0);
  phase += 1;

  await expect(noticeToast(page, warningNotice(ALL_PHRASES))).toBeVisible();
});

test("a dropped setting's notice opens the host's default preset on Params, and a cache control offers no door", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  const room = { root, chatId };
  const preset = await host.preset.create({ name: "Door default", kind: "generation" });
  await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  const phases: readonly (readonly StreamFrame[])[] = [
    turnFrames(room, { model: MODEL, warnings: [CACHE], from: FIRST_SEQ }),
    turnFrames(room, { model: OTHER_MODEL, warnings: [TOP_K], from: FIRST_SEQ + 10 }),
  ];
  let phase = 0;
  await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(phases[phase] ?? []),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  const cache = noticeToast(page, warningNotice(CACHE));
  await expect(cache).toBeVisible();
  await expect(cache.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toHaveCount(0);
  await cache.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
  phase += 1;

  const dropped = noticeToast(page, warningNotice(TOP_K));
  await expect(dropped).toBeVisible();
  await dropped.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true }).click();
  // The preset editor is open on its Params view, on the preset the host's turns run.
  await expect(page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(preset.name, { exact: false }).first()).toBeVisible();
});

test("a pinned Protocol that gave up a setting names the Protocol Auto would send the turn with, and offers no Params door", async ({
  corpus,
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> =>
      Promise.resolve(turnFrames({ root, chatId }, { model: MODEL, warnings: [PINNED_FELL_BACK], from: FIRST_SEQ })),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  const notice = noticeToast(page, warningNotice(PINNED_FELL_BACK));
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(CHAT_API_LABELS.responses);
  // The Protocol is a connection setting, not a preset one.
  await expect(notice.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toHaveCount(0);
});

test("a stop list clipped to the model's ceiling raises a notice that states the asked and kept counts, apart from the phrase notice", async ({
  corpus,
  mount,
  page,
}) => {
  expect(warningNotice(CLIPPED_STOPS).description).not.toEqual(warningNotice(SOME_PHRASES).description);
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  const room = { root, chatId };
  const phases: readonly (readonly StreamFrame[])[] = [turnFrames(room, { model: MODEL, warnings: [CLIPPED_STOPS], from: FIRST_SEQ })];
  await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(phases[0] ?? []),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  const clipped = noticeToast(page, warningNotice(CLIPPED_STOPS));
  await expect(clipped).toBeVisible();
  await expect(clipped).toContainText(String((CLIPPED_STOPS.droppedCount ?? 0) + (CLIPPED_STOPS.sentCount ?? 0)));
  await expect(clipped).toContainText(String(CLIPPED_STOPS.sentCount));
});

test("a partial banned-phrase drop the server cannot ban as written opens Params on the Words section, and one its tokenizer could not check offers the connection", async ({
  corpus,
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  const room = { root, chatId };
  const preset = await host.preset.create({ name: "Phrase default", kind: "generation" });
  await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  // A vLLM server states the phrase ban, so the preset's Params draws the Words section under it.
  const server = await host.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "phrase-model",
    label: "Phrase box",
  });
  await host.connection.setBinding({ task: "chat", connectionId: server.id });
  const phases: readonly (readonly StreamFrame[])[] = [
    turnFrames(room, { model: OTHER_MODEL, warnings: [TOKENIZER_PHRASES], from: FIRST_SEQ }),
    turnFrames(room, { model: MODEL, warnings: [SEQUENCE_PHRASES], from: FIRST_SEQ + 10 }),
  ];
  let phase = 0;
  await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(phases[phase] ?? []),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  // A tokenizer that could not answer is the connection's to fix, so the door is the connection's and never the preset's.
  const tokenizer = noticeToast(page, warningNotice(TOKENIZER_PHRASES));
  await expect(tokenizer).toBeVisible();
  await expect(tokenizer.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toBeVisible();
  await expect(tokenizer.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toHaveCount(0);
  await tokenizer.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
  await expect(tokenizer).toHaveCount(0);
  phase += 1;

  const sequence = noticeToast(page, warningNotice(SEQUENCE_PHRASES));
  await expect(sequence).toBeVisible();
  await sequence.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true }).click();
  await expect(page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true })).toHaveAttribute("aria-selected", "true");
  // The door lands on the section that holds the phrases: the Words section takes focus.
  await expect(page.locator('[data-slot="preset-words"] div[tabindex="-1"]')).toBeFocused();
});

test("a phrase Orbweaver's own ban kept after its retries says so with the try count, never as a dropped setting, and opens Params on the Words section", async ({
  corpus,
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  const preset = await host.preset.create({ name: "Kept default", kind: "generation" });
  await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  // A vLLM server states the phrase ban, so the preset's Params draws the Words section under it.
  const server = await host.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "kept-model",
    label: "Kept box",
  });
  await host.connection.setBinding({ task: "chat", connectionId: server.id });
  const frames = turnFrames({ root, chatId }, { model: MODEL, warnings: [KEPT_AFTER_RETRIES], from: FIRST_SEQ });
  await serveRoom(page, { root, corpus, host, chatId });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(frames),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  const kept = noticeToast(page, warningNotice(KEPT_AFTER_RETRIES));
  await expect(kept).toBeVisible();
  // The fact the notice carries is how many tries the place had, and it never reads as the phrases going unsent.
  await expect(kept).toContainText(String(NATIVE_BAN_LIMITS.maxCutsPerPosition));
  expect(warningNotice(KEPT_AFTER_RETRIES).title).not.toBe(warningNotice(ALL_PHRASES).title);
  expect(warningNotice(KEPT_AFTER_RETRIES).description).not.toBe(warningNotice(ALL_PHRASES).description);
  await kept.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true }).click();
  await expect(page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-slot="preset-words"] div[tabindex="-1"]')).toBeFocused();
});

// A preset's Max context past the model's window runs at the window, and the room says both figures. The notice and its
// door to the Params must fit the narrowest real phone as well as the desktop.
const CLAMPED_ASKED = 300_000;
const CLAMPED_APPLIED = 150_000;
const CLAMPED: ChatWarning = {
  code: SETTINGS_ADJUSTED_CODE,
  adjustment: WARNING_CODE.contextWindowClamped,
  askedWindow: CLAMPED_ASKED,
  appliedWindow: CLAMPED_APPLIED,
};
const PREFILL_BY_TOOLS: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillSuppressedByTools };
const PREFILL_LOST: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillContinuationLost };
// A plain send whose tools stood the preset's tail prefill down: the server raises this code, never the Continue one.
const TAIL_PREFILL_BY_TOOLS: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.tailPrefillSuppressedByTools };
const CLAMP_VIEWPORTS = [
  { label: "desktop", viewport: { width: 1280, height: 1000 }, touch: false },
  { label: "phone", viewport: { width: 390, height: 844 }, touch: true },
] as const;

for (const { label, viewport, touch } of CLAMP_VIEWPORTS) {
  test.describe(`a clamped context window at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    test("raises one notice that names the window asked and the window applied, and opens Params on the Max context tokens row", async ({
      corpus,
      mount,
      page,
    }) => {
      await using root = await createCorpusHarness();
      const host = await root.internalCallerFor(root.ownerId);
      const chatId = await findHostedRoom(host);
      const preset = await host.preset.create({ name: "Clamp default", kind: "generation" });
      await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
      // A vLLM server states a window, so the preset's Params draws the Max context tokens row.
      const server = await host.connection.create({
        providerId: VLLM_PROVIDER_ID,
        credentialId: null,
        baseUrl: "http://127.0.0.1:8000/v1",
        model: "clamp-model",
        label: "Clamp box",
      });
      await host.connection.setBinding({ task: "chat", connectionId: server.id });
      const frames = turnFrames({ root, chatId }, { model: MODEL, warnings: [CLAMPED], from: FIRST_SEQ });
      await serveRoom(page, { root, corpus, host, chatId });
      const socket = await routeOrbSocket(page, {
        awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
        dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
        frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(frames),
      });
      await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
      await socket.served();
      const toasts = page.getByRole("region", { name: ALERTS_REGION_NAME, exact: true }).locator('[data-slot="toast-root"]');
      const notice = noticeToast(page, warningNotice(CLAMPED));
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(groupThousands(CLAMPED_ASKED));
      await expect(notice).toContainText(groupThousands(CLAMPED_APPLIED));
      await expect(notice.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toBeVisible();
      await expect(toasts).toHaveCount(1);
      const box = await notice.boundingBox();
      expect(box).not.toBeNull();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);

      await notice.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true }).click();
      await expect(page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true })).toHaveAttribute("aria-selected", "true");
      // The door lands on the number the notice names: its box takes focus.
      await expect(page.getByRole("textbox", { name: `${MAX_CONTEXT_NAME} value`, exact: true })).toBeFocused();
    });

    test("a turn that raised several drops says each one's own fact, so the clamp's windows and the continuation's cause survive the group", async ({
      corpus,
      mount,
      page,
    }) => {
      await using root = await createCorpusHarness();
      const host = await root.internalCallerFor(root.ownerId);
      const chatId = await findHostedRoom(host);
      const drops = [CLAMPED, PREFILL_BY_TOOLS, PREFILL_LOST];
      const frames = turnFrames({ root, chatId }, { model: MODEL, warnings: drops, from: FIRST_SEQ });
      await serveRoom(page, { root, corpus, host, chatId });
      const socket = await routeOrbSocket(page, {
        awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
        dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
        frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(frames),
      });
      await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
      await socket.served();
      // The cadence orders a group's drops, so the notice is found by its title and read for each drop.
      const notice = page
        .getByRole("region", { name: ALERTS_REGION_NAME, exact: true })
        .locator('[data-slot="toast-root"]')
        .filter({ has: page.locator('[data-slot="toast-title"]').filter({ hasText: turnDropsNotice(drops).title }) });
      await expect(notice).toBeVisible();
      for (const drop of drops) {
        await expect(notice).toContainText(warningNotice(drop).title);
      }
      expect(new Set(drops.map((drop) => warningNotice(drop).title)).size).toBe(drops.length);
      const box = await notice.boundingBox();
      expect(box).not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
    });
  });
}

// Tools stand a continuation down on two turns: a Continue, whose notice names that action, and a plain send that ended
// on the preset's own prefill, whose notice must name no action the user never took.
const TOOLS_ON_TURNS = [
  { turn: "a Continue with tools on", drop: PREFILL_BY_TOOLS, namesContinue: true },
  { turn: "a plain send with tools on and a preset prefill", drop: TAIL_PREFILL_BY_TOOLS, namesContinue: false },
] as const;

for (const { turn, drop, namesContinue } of TOOLS_ON_TURNS) {
  test(`the tools-on notice after ${turn} names Continue only when the turn was one`, async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness();
    const host = await root.internalCallerFor(root.ownerId);
    const chatId = await findHostedRoom(host);
    const frames = turnFrames({ root, chatId }, { model: MODEL, warnings: [drop], from: FIRST_SEQ });
    await serveRoom(page, { root, corpus, host, chatId });
    const socket = await routeOrbSocket(page, {
      awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
      dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
      frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(frames),
    });
    await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
    await socket.served();
    const notice = page
      .getByRole("region", { name: ALERTS_REGION_NAME, exact: true })
      .locator('[data-slot="toast-root"]')
      .filter({ has: page.locator('[data-slot="toast-title"]').filter({ hasText: turnDropsNotice([drop]).title }) });
    await expect(notice).toBeVisible();
    expect((await notice.textContent())?.includes(CHAT_CONTINUE_REPLY_NAME)).toBe(namesContinue);
  });
}

// A reply that used up the ban's tries, grouped with the continuation a tool turn lost. On a 1280x800 desktop the grouped
// notice must fit the toast cap, so its door sits under the reasons, never over them.
const OUT_OF_RETRIES: ChatWarning = { ...ALL_PHRASES, cause: "reply-out-of-retries" };
const SHORT_DESKTOP = { width: 1280, height: 800 } as const;

test.describe("a grouped notice on a 1280x800 desktop", () => {
  test.use({ viewport: SHORT_DESKTOP, isMobile: false, hasTouch: false });

  test("keeps its Params door below every line of its reasons", async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness();
    const host = await root.internalCallerFor(root.ownerId);
    const chatId = await findHostedRoom(host);
    const preset = await host.preset.create({ name: "Grouped default", kind: "generation" });
    await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
    const drops = [OUT_OF_RETRIES, PREFILL_BY_TOOLS];
    const frames = turnFrames({ root, chatId }, { model: MODEL, warnings: drops, from: FIRST_SEQ });
    await serveRoom(page, { root, corpus, host, chatId });
    const socket = await routeOrbSocket(page, {
      awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
      dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
      frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(frames),
    });
    await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
    await socket.served();
    const grouped = turnDropsNotice(drops);
    const notice = page
      .getByRole("region", { name: ALERTS_REGION_NAME, exact: true })
      .locator('[data-slot="toast-root"]')
      .filter({ has: page.locator('[data-slot="toast-title"]').filter({ hasText: grouped.title }) });
    const door = notice.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true });
    await expect(door).toBeVisible();
    // The toast's description is the node after its title; the primitive gives it no slot of its own.
    const reasons = await notice.locator('[data-slot="toast-title"] + *').boundingBox();
    const doorBox = await door.boundingBox();
    // Each drop keeps its own fact in the group.
    for (const drop of drops) {
      await expect(notice).toContainText(warningNotice(drop).title);
    }
    expect(reasons).not.toBeNull();
    expect(doorBox).not.toBeNull();
    expect((reasons?.y ?? 0) + (reasons?.height ?? 0)).toBeLessThanOrEqual(doorBox?.y ?? 0);
    expect((doorBox?.y ?? 0) + (doorBox?.height ?? 0)).toBeLessThanOrEqual(SHORT_DESKTOP.height);
  });
});

// The own-server options a paid service never receives are turned off in the connection's editor, so the host's door lands
// there: the editor of the connection the host's turns run on, Advanced open, focus on the group the notice names.
test("a dropped own-server option's notice opens the host's chat connection with focus on its own-server options", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  // The host's chat connection is a paid row that declared the antislop proxy, which is what the turn dropped.
  const chat = await host.connection.resolveChatCapability();
  const paid = await host.connection.get({ connectionId: chat.connectionId });
  await host.connection.update({
    connectionId: paid.id,
    patch: {
      declared: {
        ...paid.declared,
        routes: [
          { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { antislop: true } },
          { route: { wire: "openai-compat", api: null, path: null }, features: { antislop: true } },
        ],
      },
    },
  });
  await serveRoom(page, { root, corpus, host, chatId, extra: EDITOR_PROCEDURES });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> =>
      Promise.resolve(turnFrames({ root, chatId }, { model: MODEL, warnings: [OWN_SERVER_IGNORED], from: FIRST_SEQ })),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  const notice = noticeToast(page, warningNotice(OWN_SERVER_IGNORED));
  await expect(notice).toBeVisible();
  const door = notice.getByRole("button", { name: OPEN_OWN_SERVER_OPTIONS_NAME, exact: true });
  await door.focus();
  await door.press("Enter");
  const group = page.getByRole("group", { name: FACT_GROUP_LABELS["own-server"].label, exact: true });
  await expect(group).toBeFocused();
  await expect(group).toBeInViewport();
  // It is the editor of the connection the host's turns run on, at the row the turn dropped.
  await expect(page.locator('[data-slot="connection-editor"]').getByText(paid.label, { exact: true }).first()).toBeVisible();
  await expect(group.locator(`[data-fact="${factRowId(["features", "antislop"])}"]`)).toBeVisible();
});

// A durable row stored before the warning named its features names none; it dropped whichever were set, so it reads as all.
test("an own-server notice replayed from a row that names no features names every own-server option", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  await serveRoom(page, { root, corpus, host, chatId });
  // The turn's frames with the stored row between its start and its end, each on the next seq.
  const [started, completed] = turnFrames({ root, chatId }, { model: MODEL, warnings: [], from: FIRST_SEQ });
  if (started === undefined || completed?.channel !== "chat") {
    throw new Error("a turn has a start and an end frame");
  }
  const stored: readonly StreamFrame[] = [
    started,
    { channel: "chat", chatId, seq: FIRST_SEQ + 1, event: { type: "warning", chatId, code: OWN_SERVER_FEATURES_IGNORED_CODE } },
    { ...completed, seq: FIRST_SEQ + 2 },
  ];
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
    dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
    frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(stored),
  });
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await socket.served();

  await expect(noticeToast(page, warningNotice({ code: OWN_SERVER_FEATURES_IGNORED_CODE, features: [...OWN_SERVER_FEATURES] }))).toBeVisible();
});
