// @subject packages/client/src/features/chat/lib/turn-warning-surface.ts
// @subject packages/client/src/lib/adjustment-notice.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// Tools stand a continuation down. A plain send that ends on a response prefill raises the tail-prefill notice, which
// names no Continue; a Continue raises its own notice, which names it. The host's tail-prefill notice opens where the
// prefill was written: the chat's Injections for one of the chat's own injections, the preset's Prompt view for a
// section of the preset the turn ran. A member's notice offers no door, and the Continue's notice offers no prefill door.
// Every turn runs on the composed root in a folded game, whose state tools ride the narrator request, and the room's
// frames reach the page as the viewer's own stream socket delivers them. Only the own server's reply is scripted.

import { CHAT_CONTINUE_REPLY_NAME } from "@orb/client/lib";
import type { ChatWarning } from "@orb/contracts/chat";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { PromptSection } from "@orb/contracts/preset";
import { DEFAULT_PROMPT_CONFIG, mintPromptSectionId } from "@orb/contracts/preset";
import type { ChatId, WordListId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { seedShellState } from "@orb/testkit/browser/spec";
import { noticeToast, ROOM_PROCEDURES, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig, present } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { OpenAiReply, RecordedRequest } from "@orb/testkit/node/helpers";
import { offeredToolNames, openAiServer, quietRpgCall } from "@orb/testkit/node/helpers";
import type { Locator } from "@playwright/test";
import { CHAT_CONTEXT_TAB_LABELS } from "#client/features/chat/lib/chat-context-tab-labels.ts";
import { OPEN_INJECTIONS_NAME, OPEN_PROMPT_NAME, warningNotice } from "#client/features/chat/lib/warning-notice.ts";
import { PRESET_EDITOR_VIEW_LABELS } from "#client/features/preset/lib/preset-names.ts";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { PRESET_EDITOR_PROCEDURES, routeRoomAs, sharedRoom } from "./hosted-room.fixtures.ts";
import { bindOwnServer, ownServerEdge, relayLiveRoom } from "./live-room.fixtures.ts";
import { THIS_CHAT_PROCEDURES } from "./regex-stop-room.fixtures.ts";

const STORY = "tests/client/features/chat/components/_turn-drops-notice-stories/TurnDropsRoomStory";
const SERVED = [
  ...SECTION_PROCEDURES,
  ...SHELL_MOUNT_PROCEDURES,
  ...ROOM_PROCEDURES,
  ...THIS_CHAT_PROCEDURES,
  ...PRESET_EDITOR_PROCEDURES,
  "notifications.presence",
  "rpg.getGame",
  "rpg.listTurnToolCalls",
  "rpg.getTrackerView",
  "rpg.revealHidden",
  "chat.previewAssembly",
  "persona.list",
] as const;
// Each reply writes prose and closes the game's state round with the quiet call the request offers.
const quietReply = (body: Record<string, JsonValue>): OpenAiReply => {
  const quiet = quietRpgCall(offeredToolNames(JSON.stringify(body)));
  return { content: "The keeper nods.", toolCalls: [{ id: "state-round", name: quiet.name, arguments: quiet.argumentsJson }], finish: "tool_calls" };
};
const TAIL_PREFILL: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.tailPrefillSuppressedByTools };
const CONTINUE_PREFILL: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillSuppressedByTools };
const PREFILL_TEXT = "The keeper's hand stops halfway to the bell.";
// A preset section the model continues: an assistant message at the tail.
const PREFILL_SECTION = {
  type: "literal",
  id: mintPromptSectionId("keeper-pause"),
  name: "Keeper's pause",
  role: "assistant",
  content: PREFILL_TEXT,
  enabled: true,
  inject: { depth: 0 },
} as const satisfies PromptSection;

test.use({ viewport: { width: 1280, height: 1000 }, isMobile: false, hasTouch: false });

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;

/** The room's turns run on an own server that takes tools and a response prefill, where tools stand a prefill down,
 *  inside a folded game whose state tools ride every turn. */
async function toolsOn(root: Harness, chatId: ChatId): Promise<void> {
  const principal = await root.principalFor(root.ownerId);
  await bindOwnServer(root, {
    kind: "generation",
    generation: {
      input: ["text"],
      context: { window: 32_000 },
      tools: { parallel: true, silencesProse: false },
      turns: { assistantPrefill: true, midConversationSystem: true, historySystemRows: true },
    },
    server: { detectServer: false },
    routes: [
      { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
      { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { prefill: "prefix-flag" } },
    ],
  });
  await root.services.rpg.createGame({ principal, chatId, mode: "lite" });
  await root.services.rpg.updateConfig({ principal, chatId, extractionMode: "folded", patch: { stateCaptureVehicle: "tools" } });
}

/** A response prefill written as one of the chat's own injections. */
async function chatPrefill(root: Harness, chatId: ChatId): Promise<void> {
  await root.services.chat.setChatInjection({
    principal: await root.principalFor(root.ownerId),
    chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: PREFILL_TEXT,
  });
}

/** The host's plain send, on the composed root. */
async function hostSend(root: Harness, chatId: ChatId): Promise<Awaited<ReturnType<Harness["services"]["chat"]["send"]>>> {
  const sent = await root.services.chat.send({ principal: await root.principalFor(root.ownerId), chatId, content: "Ring the bell.", timeZone: UTC_TIME_ZONE });
  expect(sent.aborted, "the premise: the send ran").toBe(false);
  return sent;
}

/** Every door a prefill notice can offer, so an absence is checked against each. */
function prefillDoors(notice: Locator): Locator {
  return notice.getByRole("button", { name: new RegExp(`^(${OPEN_PROMPT_NAME}|${OPEN_INJECTIONS_NAME})$`, "u") });
}

test("the host's notice for a chat's own prefill opens its Injections and names no Continue, and a Continue raises its own notice with no prefill door", async ({
  corpus,
  mount,
  page,
}) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, quietReply, 2);
  await using root = await createCorpusHarness(undefined, { providerFetch: ownServerEdge(server.execute) });
  const { chatId } = await sharedRoom(root, corpus);
  await toolsOn(root, chatId);
  await chatPrefill(root, chatId);
  await seedShellState(page, { activeSection: "chats" });
  await routeRoomAs(page, { root, viewer: root.ownerId, chatId, procedures: SERVED });
  await using _relay = await relayLiveRoom(page, root, chatId, root.ownerId);
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await expect(page.getByRole("textbox").first()).toBeVisible();

  const sent = await hostSend(root, chatId);
  const plain = noticeToast(page, warningNotice(TAIL_PREFILL));
  await expect(plain).toBeVisible();
  // The send was no Continue, so its notice never names one.
  await expect(plain).not.toContainText(CHAT_CONTINUE_REPLY_NAME);
  await expect(plain.getByRole("button", { name: OPEN_PROMPT_NAME, exact: true })).toHaveCount(0);

  const reply = present(sent.messages.findLast((message) => message.role === "assistant"));
  const continued = await root.services.chat.continueTurn({
    principal: await root.principalFor(root.ownerId),
    chatId,
    messageId: reply.id,
    timeZone: UTC_TIME_ZONE,
  });
  expect(continued.aborted, "the premise: the Continue ran").toBe(false);
  const resumed = noticeToast(page, warningNotice(CONTINUE_PREFILL));
  await expect(resumed).toBeVisible();
  await expect(resumed).toContainText(CHAT_CONTINUE_REPLY_NAME);
  await expect(prefillDoors(resumed)).toHaveCount(0);
  expect(chats, "the premise: each turn asked the own server once").toHaveLength(2);

  await plain.getByRole("button", { name: OPEN_INJECTIONS_NAME, exact: true }).click();
  // This chat is open with its Injections section expanded, which lists the prefill.
  await expect(page.getByRole("tab", { name: CHAT_CONTEXT_TAB_LABELS.settings, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("complementary").getByText(PREFILL_TEXT, { exact: true })).toBeVisible();
});

test("the host's notice for a prefill the preset's section wrote opens the preset on its Prompt view", async ({ corpus, mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, quietReply, 1);
  await using root = await createCorpusHarness(undefined, { providerFetch: ownServerEdge(server.execute) });
  const room = await sharedRoom(root, corpus);
  const preset = await room.host.preset.create({
    name: "Tail prefill",
    kind: "generation",
    config: makePromptConfig({ sections: [...DEFAULT_PROMPT_CONFIG.sections, PREFILL_SECTION] }),
  });
  await room.host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  await toolsOn(root, room.chatId);
  await seedShellState(page, { activeSection: "chats" });
  await routeRoomAs(page, { root, viewer: root.ownerId, chatId: room.chatId, procedures: SERVED });
  await using _relay = await relayLiveRoom(page, root, room.chatId, root.ownerId);
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId: room.chatId });
  await expect(page.getByRole("textbox").first()).toBeVisible();

  await hostSend(root, room.chatId);
  const notice = noticeToast(page, warningNotice(TAIL_PREFILL));
  await expect(notice).toBeVisible();
  await expect(notice.getByRole("button", { name: OPEN_INJECTIONS_NAME, exact: true })).toHaveCount(0);
  await notice.getByRole("button", { name: OPEN_PROMPT_NAME, exact: true }).click();
  // The preset editor is open on its Prompt view, on the preset the host's turns run, whose rack lists the section.
  await expect(page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.prompt, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(preset.name, { exact: false }).first()).toBeVisible();
  await expect(page.getByText(PREFILL_SECTION.name, { exact: true }).first()).toBeVisible();
});

test("a member reads the tools-on notice for the host's prefill with no door to the host's preset or injections", async ({ corpus, mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, quietReply, 1);
  await using root = await createCorpusHarness(undefined, { providerFetch: ownServerEdge(server.execute) });
  const room = await sharedRoom(root, corpus);
  await toolsOn(root, room.chatId);
  await chatPrefill(root, room.chatId);
  await seedShellState(page, { activeSection: "chats" });
  await routeRoomAs(page, { root, viewer: room.memberId, chatId: room.chatId, procedures: SERVED });
  await using _relay = await relayLiveRoom(page, root, room.chatId, room.memberId);
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId: room.chatId });
  await expect(page.getByRole("textbox").first()).toBeVisible();

  await hostSend(root, room.chatId);
  const notice = noticeToast(page, warningNotice(TAIL_PREFILL, { host: false, wordLists: new Map<WordListId, string>() }));
  await expect(notice).toBeVisible();
  await expect(prefillDoors(notice)).toHaveCount(0);
});
