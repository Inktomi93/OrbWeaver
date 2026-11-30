// @subject packages/client/src/features/chat/components/composer-chat-options.tsx
// The Chat options menu offers the Chat settings shortcut to the host exactly when the room earns the Group behavior
// section: a second character, or two present people with a character to answer them.

import type { ChatId } from "@orb/kit/ids";
import { seedShellState } from "@orb/testkit/browser/spec";
import { ROOM_PROCEDURES, routeAuthConfig, routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { CHAT_OPTIONS_NAME, CHAT_SELECT_MESSAGES_NAME, CHAT_SETTINGS_DOOR_NAME } from "#client/features/chat/lib/chat-options-names.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";

const STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
const SERVED = [
  ...SECTION_PROCEDURES,
  ...SHELL_MOUNT_PROCEDURES,
  ...ROOM_PROCEDURES,
  "notifications.presence",
  "invites.selfLeave",
  "chat.archive",
  "chat.getChatLineage",
  "rpg.getGame",
  "rpg.listTurnToolCalls",
] as const;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

/** Serve a corpus room as its host or as the shared member; `characters` keeps only that many of its characters. */
async function routeRoom(
  { root, page, corpus }: { readonly root: ServerTestHarness; readonly page: Page; readonly corpus: CorpusPlayback },
  room: { readonly shared: boolean; readonly viewer: "host" | "member"; readonly characters: number },
): Promise<ChatId> {
  const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
  const captured = corpus.reads["chat.getChat"].find(({ output }) => {
    const humans = output.participants.filter((person) => person.kind === "human").length;
    return room.shared ? output.participants.some((person) => person.userId === memberId) : humans === 1;
  })?.output;
  if (captured === undefined || memberId === undefined) {
    throw new Error("The corpus has no room of the wanted shape");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  const host = await root.internalCallerFor(root.ownerId);
  const roster = captured.participants.flatMap((person) => (person.kind === "character" && person.characterId !== null ? [person.characterId] : []));
  for (const characterId of roster.slice(room.characters)) {
    await host.chat.removeCharacterFromChat({ chatId: captured.id, characterId });
  }
  const viewer = await root.internalCallerFor(room.viewer === "host" ? root.ownerId : memberId);
  await seedShellState(page, { activeSection: "chats" });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(viewer, SERVED));
  return captured.id;
}

async function offersChatSettings(page: Page): Promise<number> {
  await page.getByRole("button", { name: CHAT_OPTIONS_NAME, exact: true }).click();
  // Positive control: the menu is open and holds an item every viewer gets.
  await expect(page.getByRole("menuitem", { name: CHAT_SELECT_MESSAGES_NAME, exact: true })).toBeVisible();
  return page.getByRole("menuitem", { name: CHAT_SETTINGS_DOOR_NAME, exact: true }).count();
}

test("a host's one-character room with two present people offers Chat settings", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const chatId = await routeRoom({ root, page, corpus }, { shared: true, viewer: "host", characters: 1 });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  expect(await offersChatSettings(page)).toBe(1);
});

test("a host's solo one-character room does not offer Chat settings", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const chatId = await routeRoom({ root, page, corpus }, { shared: false, viewer: "host", characters: 1 });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  expect(await offersChatSettings(page)).toBe(0);
});

test("a member of a room that earns the Group behavior section is not offered Chat settings", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const chatId = await routeRoom({ root, page, corpus }, { shared: true, viewer: "member", characters: 1 });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  expect(await offersChatSettings(page)).toBe(0);
});
