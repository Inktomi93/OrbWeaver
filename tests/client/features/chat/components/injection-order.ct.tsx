// @subject packages/client/src/features/chat/components/injections-manager.tsx
// An injection's order, the tiebreak among injections at one depth, is shown on its row and survives an edit of the row: saving a new
// content must not clear the order the injection was stored with. Production entry: the chat's Injections section over a corpus room the
// owner hosts, the injection saved through the production verb and edited through the row's own form. Layer: Playwright CT. Red: a row
// that has no Order field, or one whose autosave drops the stored order.

import { INJECTIONS_LABEL } from "@orb/client/lib";
import { NEW_CHAT_INJECTION_PLACEMENT } from "@orb/contracts/chat";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { CHAT_INJECTION_ROW_LEAD } from "#client/features/chat/lib/chat-settings-names.ts";
import { CHAT_INJECTION_CONTENT_NAME, CHAT_INJECTION_ORDER_NAME } from "#client/features/chat/lib/chat-surface-names.ts";
import type { ChatContextTabStory } from "./_chat-forks-stories.tsx";
import { hostedRoom } from "./hosted-room.fixtures.ts";

const TAB_STORY = "tests/client/features/chat/components/_chat-forks-stories/ChatContextTabStory";
const TAB_PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "chat.getChat",
  "chat.listForks",
  "chat.listChatInjections",
  "chat.setChatInjection",
  "chat.deleteChatInjection",
  "chat.setRoomOverrides",
  "databank.listActiveForChat",
  "worldInfo.listForChat",
  "regex.listForChat",
  "chat.listEffectiveRegex",
  "chat.getUserMacroPicks",
  "chat.getVariablePicks",
] as const;
const WIDTH = 480;
const STORED_ORDER = 7;
const EDITED = "The kettle is on, and the order stays.";

test("an injection's order is on its row and an edit of the row keeps it", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const { chatId, host } = await hostedRoom(root, page, TAB_PROCEDURES);
  const saved = await host.chat.setChatInjection({ chatId, ...NEW_CHAT_INJECTION_PLACEMENT, content: "The kettle is on.", order: STORED_ORDER });
  await mount<typeof ChatContextTabStory>(TAB_STORY, { chatId, width: WIDTH });
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(INJECTIONS_LABEL)}`, "u") }).click();
  await page
    .getByRole("button", { name: new RegExp(`^${RegExp.escape(CHAT_INJECTION_ROW_LEAD)} \\d`, "u") })
    .first()
    .click();
  await expect(page.getByLabel(CHAT_INJECTION_ORDER_NAME, { exact: true })).toHaveValue(String(STORED_ORDER));

  await page.getByLabel(CHAT_INJECTION_CONTENT_NAME, { exact: true }).fill(EDITED);
  await expect
    .poll(async () => (await host.chat.listChatInjections({ chatId })).find((row) => row.id === saved.id))
    .toMatchObject({ content: EDITED, order: STORED_ORDER });
});
