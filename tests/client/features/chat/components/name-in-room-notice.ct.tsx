// @subject packages/client/src/features/chat/lib/turn-warning-surface.ts
// @subject packages/client/src/lib/adjustment-notice.ts
// A ban on the name of someone in the room is skipped (D358), and the room's notice says where the ban lives: the host
// reads the library list by its own name, or the preset's own phrases, with where to remove it; a member reads that a
// word list held it, and no advice to edit the host's preset or library. Each turn runs on the composed root, and its
// bus reaches the page as the server raised it; only the own server's reply is scripted.

import type { ChatWarning } from "@orb/contracts/chat";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { ChatId, UserId, WordListId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { seedShellState } from "@orb/testkit/browser/spec";
import {
  noticeToast,
  ROOM_PROCEDURES,
  routeAuthConfig,
  routeTrpc,
  SECTION_PROCEDURES,
  SHELL_MOUNT_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { makePromptConfig, present } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import type { Page } from "@playwright/test";
import { warningNotice } from "#client/features/chat/lib/warning-notice.ts";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { findHostedRoom } from "./hosted-room.fixtures.ts";
import { bindOwnServer, ownServerEdge, relayLiveRoom } from "./live-room.fixtures.ts";

const STORY = "tests/client/features/chat/components/_turn-drops-notice-stories/TurnDropsRoomStory";
const LIST_NAME = "Spared names";
const SERVED = [
  ...SECTION_PROCEDURES,
  ...SHELL_MOUNT_PROCEDURES,
  ...ROOM_PROCEDURES,
  "settings.getUserSettings",
  "notifications.presence",
  "rpg.getGame",
  "rpg.listTurnToolCalls",
  "wordLists.list",
  "persona.list",
] as const;

test.use({ viewport: { width: 1280, height: 1000 }, isMobile: false, hasTouch: false });

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

interface SharedRoom {
  readonly host: Caller;
  readonly memberId: UserId;
  readonly chatId: ChatId;
  /** A name the room's turn states, which a ban on it must leave alone. */
  readonly name: string;
}

/** A new room the owner hosts with one corpus character, so each send is one reply, and the corpus's shared member
 *  seated through the room's invite. */
async function sharedRoom(root: Harness, corpus: CorpusPlayback): Promise<SharedRoom> {
  const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
  if (memberId === undefined) {
    throw new Error("The corpus has no shared member");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  // The multi-user toggle is read when a caller is built, so both callers are made after it is set.
  const host = await root.internalCallerFor(root.ownerId);
  const member = await root.internalCallerFor(memberId);
  const corpusRoom = await host.chat.getChat({ chatId: await findHostedRoom(host) });
  const characterId = present(corpusRoom.participants.find((person) => person.characterId !== null)?.characterId);
  const { chat } = await host.chat.startChat({ characterIds: [characterId], opening: "none" });
  const invite = await host.invites.createInvite({ chatId: chat.id, input: { maxUses: 1 } });
  await member.invites.redeemInvite({ token: invite.token });
  const room = await host.chat.getChat({ chatId: chat.id });
  return { host, memberId, chatId: room.id, name: present(room.participants.find((person) => person.characterId === characterId)?.displayName) };
}

/** The host's default preset, holding `params` and nothing else. */
async function presetWith(host: Caller, params: UserIntent): Promise<void> {
  const preset = await host.preset.create({ name: "Name bans", kind: "generation", config: makePromptConfig({ params }) });
  await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
}

/** An own server that takes word bias, so the room's turn expands the preset's words. */
async function bindWordBiasServer(root: Harness): Promise<void> {
  await bindOwnServer(root, {
    kind: "generation",
    generation: { input: ["text"], context: { window: 32_000 }, sampling: { temperature: { min: 0, max: 2 }, logitBias: true } },
    server: { detectServer: false },
  });
}

/** Serve the room to `viewer`'s own browser, through that viewer's own root. */
async function routeRoomAs(page: Page, { root, viewer, chatId }: { readonly root: Harness; readonly viewer: UserId; readonly chatId: ChatId }): Promise<void> {
  await seedShellState(page, { activeSection: "chats" });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  const caller = await root.internalCallerFor(viewer);
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, SERVED),
    "stream.attach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
    "stream.detach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
  });
}

/** The host's turn in the room, on the composed root. */
async function hostTurn(root: Harness, chatId: ChatId): Promise<void> {
  const outcome = await root.services.chat.send({ principal: await root.principalFor(root.ownerId), chatId, content: "Who is here?", timeZone: UTC_TIME_ZONE });
  expect(outcome.aborted, "the premise: the turn ran").toBe(false);
}

/** The drop a ban on a name raises for its list, as the room's bus carries it. */
function listDrop(wordListId: WordListId): ChatWarning {
  return { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.samplingKnobDropped, knob: "wordLists", cause: "name-in-room", wordListId };
}

test("the host reads the list that held a ban on a name by the list's own name, and where to remove it", async ({ corpus, mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, () => ({ content: "Only the wind answers." }));
  await using root = await createCorpusHarness(undefined, { providerFetch: ownServerEdge(server.execute) });
  const room = await sharedRoom(root, corpus);
  const list = await room.host.wordLists.create({ name: LIST_NAME, effect: WORD_EFFECT_BAN, entries: [room.name] });
  await presetWith(room.host, { wordLists: [LIST_NAME] });
  await bindWordBiasServer(root);
  await routeRoomAs(page, { root, viewer: root.ownerId, chatId: room.chatId });
  using _relay = await relayLiveRoom(page, root, room.chatId);
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId: room.chatId });
  await expect(page.getByRole("textbox").first()).toBeVisible();

  await hostTurn(root, room.chatId);
  const notice = noticeToast(page, warningNotice(listDrop(list.id), { host: true, wordLists: new Map([[list.id, LIST_NAME]]) }));
  await expect(notice).toBeVisible();
  // The list's name came from the host's own library: the bus carried only its id.
  await expect(notice).toContainText(LIST_NAME);
  expect(chats, "the premise: one reply answered the turn").toHaveLength(1);
});

test("a ban on a name in the preset's own phrases says so to the host, and where to remove it", async ({ corpus, mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, () => ({ content: "Only the wind answers." }));
  await using root = await createCorpusHarness(undefined, { providerFetch: ownServerEdge(server.execute) });
  const room = await sharedRoom(root, corpus);
  await presetWith(room.host, { wordExtras: [{ phrase: room.name, effect: WORD_EFFECT_BAN }] });
  await bindWordBiasServer(root);
  await routeRoomAs(page, { root, viewer: root.ownerId, chatId: room.chatId });
  using _relay = await relayLiveRoom(page, root, room.chatId);
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId: room.chatId });
  await expect(page.getByRole("textbox").first()).toBeVisible();

  await hostTurn(root, room.chatId);
  const extras: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.samplingKnobDropped, knob: "bannedStrings", cause: "name-in-room" };
  const notice = noticeToast(page, warningNotice(extras));
  await expect(notice).toBeVisible();
  // It names no library list: the preset holds the ban itself.
  expect(warningNotice(extras).title).not.toEqual(warningNotice(listDrop(root.idSource.typeId(ID_PREFIX.wordList))).title);
});

test("a member reads that a word list held a ban on a name, and no advice to edit the host's lists", async ({ corpus, mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, () => ({ content: "Only the wind answers." }));
  await using root = await createCorpusHarness(undefined, { providerFetch: ownServerEdge(server.execute) });
  const room = await sharedRoom(root, corpus);
  const list = await room.host.wordLists.create({ name: LIST_NAME, effect: WORD_EFFECT_BAN, entries: [room.name] });
  await presetWith(room.host, { wordLists: [LIST_NAME] });
  await bindWordBiasServer(root);
  await routeRoomAs(page, { root, viewer: room.memberId, chatId: room.chatId });
  using _relay = await relayLiveRoom(page, root, room.chatId);
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId: room.chatId });
  await expect(page.getByRole("textbox").first()).toBeVisible();

  await hostTurn(root, room.chatId);
  const member = warningNotice(listDrop(list.id), { host: false, wordLists: new Map<WordListId, string>() });
  const notice = noticeToast(page, member);
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText(LIST_NAME);
  // The host's notice for the same drop carries the editing advice the member's leaves out.
  expect(member.description).not.toEqual(warningNotice(listDrop(list.id), { host: true, wordLists: new Map([[list.id, LIST_NAME]]) }).description);
});
