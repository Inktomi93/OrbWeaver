// @subject packages/client/src/features/chat/lib/turn-warning-surface.ts
// @subject packages/client/src/lib/adjustment-notice.ts
// A ban on the name of someone in the room is skipped (D358), and the room's notice says where the ban lives: the host
// reads the library list by its own name, or the preset's own phrases, with where to remove it; a member reads that a
// word list held it, and no advice to edit the host's preset or library. Each turn runs on the composed root, and its
// frames reach the page as the viewer's own stream socket delivers them, so a member's run through the member
// projection; only the own server's reply is scripted.

import type { ChatWarning } from "@orb/contracts/chat";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { ChatId, WordListId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { seedShellState } from "@orb/testkit/browser/spec";
import { noticeToast, ROOM_PROCEDURES, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { warningNotice } from "#client/features/chat/lib/warning-notice.ts";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { routeRoomAs, sharedRoom } from "./hosted-room.fixtures.ts";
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
  await seedShellState(page, { activeSection: "chats" });
  await routeRoomAs(page, { root, viewer: root.ownerId, chatId: room.chatId, procedures: SERVED });
  await using _relay = await relayLiveRoom(page, root, room.chatId);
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
  await seedShellState(page, { activeSection: "chats" });
  await routeRoomAs(page, { root, viewer: root.ownerId, chatId: room.chatId, procedures: SERVED });
  await using _relay = await relayLiveRoom(page, root, room.chatId);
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
  await seedShellState(page, { activeSection: "chats" });
  await routeRoomAs(page, { root, viewer: room.memberId, chatId: room.chatId, procedures: SERVED });
  await using _relay = await relayLiveRoom(page, root, room.chatId, room.memberId);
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
