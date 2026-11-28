// @subject packages/client/src/features/chat/components/composer.tsx
// @subject packages/client/src/features/chat/hooks/use-send-message.ts
// Simple send posts what the composer holds: the staged picture goes up with the text, the server stores both on one message that asks for no
// reply, and the composer clears both. Production entry: the room's composer over a corpus room the owner hosts, the picture uploaded
// through the composer's own upload door answered by the root's stored asset, the post through the server's own commit verb. Layer:
// Playwright CT. Red: a Simple send that posts the text alone, so the message carries no picture and the staged picture stays in the strip.

import { MESSAGE_TOOLS_LABEL } from "@orb/client/lib";
import type { StoredAsset } from "@orb/contracts/assets";
import { ID_PREFIX } from "@orb/kit/ids";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  makeAssetBytes,
  seedAsset,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";
import { CHAT_MESSAGE_INPUT_NAME } from "#client/features/chat/lib/chat-surface-names.ts";
import { COMPOSER_SIMPLE_SEND_NAME } from "#client/features/chat/lib/composer-menu-names.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";

const STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
const UPLOAD_ROUTE = "**/api/assets/upload";
const SETTINGS_READS = [
  "chat.getGroupConfig",
  "chat.listChatInjections",
  "databank.listActiveForChat",
  "worldInfo.listForChat",
  "chat.listEffectiveRegex",
  "regex.listForChat",
  "automation.listRules",
] as const;
const DRAFT = "Look at this lantern.";
const FILE_NAME = "lantern.png";
const ATTACHMENT = '[data-slot="composer-attachment"]';

test("Simple send posts the staged picture with the text and clears the composer", async ({ corpus, mount, page }) => {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The keeper preserves the orbital ledger.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false });
  await seedCorpusConnections(root, await root.principalFor(root.ownerId));
  const caller = await root.internalCallerFor(root.ownerId);
  const principal = await root.principalFor(root.ownerId);
  // A room started here, so the commit resolves a connection the way a live room does; the committed corpus rooms are snapshots.
  const chatId = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat.id;
  // The upload door answers with a picture the root really stored, so the commit's ownership check sees an asset the owner holds.
  const { stored } = await seedAsset(root, {
    automationDepth: 0,
    principal,
    kind: "attachment",
    mime: "image/png",
    bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
  });
  await page.route(UPLOAD_ROUTE, (route) => route.fulfill({ json: { assetId: stored.assetId, hash: stored.hash, created: false } satisfies StoredAsset }));
  await seedShellState(page, { activeSection: "chats" });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [
      ...SECTION_PROCEDURES,
      ...ROOM_PROCEDURES,
      ...SETTINGS_READS,
      "rpg.getGame",
      "rpg.listTurnToolCalls",
      "chat.commitMessage",
    ]),
  });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });

  const input = page.getByRole("textbox", { name: CHAT_MESSAGE_INPUT_NAME, exact: true });
  await input.fill(DRAFT);
  await input.evaluate((element, name) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([1, 2, 3, 4])], name, { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, FILE_NAME);
  await expect(page.locator(ATTACHMENT)).toHaveCount(1);

  await page.getByRole("button", { name: MESSAGE_TOOLS_LABEL, exact: true }).click();
  await page.getByRole("menuitem", { name: COMPOSER_SIMPLE_SEND_NAME, exact: true }).click();

  await expect(input).toHaveValue("");
  await expect(page.locator(ATTACHMENT)).toHaveCount(0);
  const posted = (await caller.chat.listMessages({ chatId })).messages.find((message) => message.content.includes(DRAFT));
  expect(posted?.content).toContain(stored.assetId);
});
