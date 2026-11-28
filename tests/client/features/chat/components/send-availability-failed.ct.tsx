// A room whose send-availability read failed says so on the next-turn line: the room's ability to reply is unknown, so
// the line states that rather than staying silent as it does for a room known to reply. Send stays enabled, since only a
// resolved refusal holds it.
// @subject packages/client/src/features/chat/lib/next-turn-line.ts
// @subject packages/client/src/features/chat/components/composer-next-turn-line.tsx

import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { CHAT_MESSAGE_INPUT_NAME, CHAT_SEND_NAME } from "#client/features/chat/lib/chat-surface-names.ts";
import { SEND_CHECK_FAILED_COPY } from "#client/lib/turn-refusal-copy.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";

const STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
const DRAFT = "Is the room able to answer?";
const NEXT_TURN_LINE = '[data-slot="composer-next-turn"]';

// A touch pointer: the next-turn line is the coarse-pointer carrier of the reason.
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test("a room whose availability read failed says the check failed and still lets Send through", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const room = corpus.reads["chat.getChat"][0]?.output;
  if (room === undefined) {
    throw new Error("The committed corpus omitted a room");
  }
  await seedShellState(page, { activeSection: "chats" });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "plugin.listCommands", "rpg.getGame", "rpg.listTurnToolCalls"]),
    // The room's own verdict read fails; production serves every other read.
    ...serveCorpusProcedures(caller, ["chat.checkSendAvailability"], () => trpcError({ code: "INTERNAL_SERVER_ERROR" })),
  });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId: room.id });

  const input = page.getByRole("textbox", { name: CHAT_MESSAGE_INPUT_NAME, exact: true });
  await input.fill(DRAFT);
  await expect(page.getByRole("button", { name: CHAT_SEND_NAME, exact: true })).toBeEnabled();
  const line = page.locator(NEXT_TURN_LINE);
  await expect(line).toHaveText(SEND_CHECK_FAILED_COPY);
  await expect(line).toHaveAttribute("data-failed", "");
});

// The control: the same room with its read answered by production carries no line.
test("a room whose availability read answered has no next-turn line", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const room = corpus.reads["chat.getChat"][0]?.output;
  if (room === undefined) {
    throw new Error("The committed corpus omitted a room");
  }
  await seedShellState(page, { activeSection: "chats" });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "plugin.listCommands", "rpg.getGame", "rpg.listTurnToolCalls"]),
  });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId: room.id });

  const input = page.getByRole("textbox", { name: CHAT_MESSAGE_INPUT_NAME, exact: true });
  await input.fill(DRAFT);
  await expect(page.getByRole("button", { name: CHAT_SEND_NAME, exact: true })).toBeEnabled();
  await expect(page.locator(NEXT_TURN_LINE)).toHaveCount(0);
});
