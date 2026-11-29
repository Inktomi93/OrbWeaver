// @subject packages/client/src/features/chat/components/reaction-picker.tsx
// Entry: the production chat room shell over the corpus room, opened through a message row's own "Add a reaction" door.
// Layer: component test, because the subject is a rendered dialog tied to the row that opened it. Red: the picker opens
// without naming the chat and the variant it reacts to, so the popup for the clicked row cannot be told from another's.
import { seedShellState } from "@orb/testkit/browser/spec";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { Page } from "@playwright/test";
import { MESSAGE_REACTION_ADD_NAME } from "#client/features/chat/lib/message-action-names.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";
import type { ReadingRoom } from "./chat-style-reading.fixtures.ts";
import { createReadingRoom, openReadingStyle, roomStoryProps } from "./chat-style-reading.fixtures.ts";

const ROOM_STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
const ROW = '[data-slot="message-row"]';
const DESKTOP = { width: 1440, height: 900 } as const;

let readingRoom: ReadingRoom;

test.beforeAll(async () => {
  readingRoom = await createReadingRoom();
});

test.afterAll(async () => {
  await readingRoom.root[Symbol.asyncDispose]();
});

test.use({ viewport: DESKTOP, hasTouch: false, isMobile: false });

test("the reaction picker opened from a message row is the one for that row's chat and variant", async ({ corpus, mount, page }) => {
  const caller = await readingRoom.root.internalCallerFor(readingRoom.root.ownerId);
  const { messages } = await caller.chat.listMessages({ chatId: readingRoom.roomId, limit: 1 });
  const last = messages.at(-1);
  if (last === undefined) {
    throw new Error("The corpus room has no message");
  }
  await openReadingStyle(page, corpus, "document");
  await seedShellState(page, { activeSection: "chats" });
  await mount<typeof ChatRoomShellStory>(ROOM_STORY, roomStoryProps());
  const row = page.locator(ROW).last();
  await expect(row).toHaveAttribute("data-message-id", last.id);
  await row.getByRole("button", { name: MESSAGE_REACTION_ADD_NAME, exact: true }).click();
  await expect(pickerFor(page, readingRoom.roomId, last.selectedVariantId)).toBeVisible();
});

function pickerFor(page: Page, chatId: string, variantId: string): ReturnType<Page["locator"]> {
  return page.locator(`[data-slot="reaction-picker"][data-chat-id="${chatId}"][data-variant-id="${variantId}"]`);
}
