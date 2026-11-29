// @subject packages/client/src/features/chat/components/assembly-preview-diagnostics.tsx
// The host's Preview diagnostics name the world-info keys the latest user message matched, apart from a key only earlier
// history matched. The trace comes from a real previewAssembly read on a corpus root after two committed user messages.

import { createCharacterSchema } from "@orb/contracts/character";
import { createEntrySchema, updateEntrySchema } from "@orb/contracts/world-info";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { CHAT_PREVIEW_DIAGNOSTICS_LABEL, CHAT_PREVIEW_LATEST_MATCH_LABEL } from "#client/features/chat/lib/chat-surface-names.ts";
import type { AssemblyPreviewTabStory } from "./_assembly-preview-stories.tsx";

const STORY = "tests/client/features/chat/components/_assembly-preview-stories/AssemblyPreviewTabStory";
const EARLIER_KEY = "castle";
const LATEST_KEY = "dragon";
const PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "chat.getChat",
  "chat.listMessages",
  "chat.previewAssembly",
  "chat.getShapeTrace",
  "plugin.listMacros",
] as const;

test("the diagnostics name the key the latest message matched and leave out a key only earlier history matched", async ({ mount, page }) => {
  // Committing a message indexes it, so the embed edge answers; no case here starts a reply, so `take` refuses.
  using plan = finiteReplies("latest-match", []);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused finite reply fallback",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: plan.take(), toolCalls: [], usage: { promptTokens: 4, completionTokens: 2 } }),
  });
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute });
  const caller = await root.internalCallerFor(root.ownerId);
  const card = await caller.character.create({
    input: createCharacterSchema.parse({ handle: "lorekeeper", name: "Lorekeeper", description: "Keeps the lore." }),
  });
  const { chat } = await caller.chat.startChat({ characterIds: [card.id], opening: "none" });
  await caller.chat.commitMessage({ chatId: chat.id, content: `The ${EARLIER_KEY} gates are shut.`, timeZone: UTC_TIME_ZONE });
  await caller.chat.commitMessage({ chatId: chat.id, content: `A ${LATEST_KEY} circles overhead.`, timeZone: UTC_TIME_ZONE });
  const book = await caller.worldInfo.createBook({ input: { name: "Lore" } });
  for (const key of [EARLIER_KEY, LATEST_KEY]) {
    const created = await caller.worldInfo.createEntry({ bookId: book.id, input: createEntrySchema.parse({ title: `About ${key}`, content: `${key} lore` }) });
    await caller.worldInfo.updateEntry({
      entryId: created.id,
      input: updateEntrySchema.parse({ keys: [key], metadata: { keyMode: "literal", scopeMode: "keyword" } }),
    });
  }
  await caller.worldInfo.attachToChat({ chatId: chat.id, bookId: book.id });
  await root.settleBackground();
  const { trace } = await caller.chat.previewAssembly({ chatId: chat.id, timeZone: UTC_TIME_ZONE });
  // The earlier key matched too, so a line that only echoed every matched key could not tell the two apart.
  expect(trace.matchedKeys).toEqual(
    expect.arrayContaining([
      { key: EARLIER_KEY, matchedLatestUserMessage: false },
      { key: LATEST_KEY, matchedLatestUserMessage: true },
    ]),
  );
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof AssemblyPreviewTabStory>(STORY, { chatId: chat.id });

  await page.getByRole("button", { name: CHAT_PREVIEW_DIAGNOSTICS_LABEL, exact: true }).click();
  const latest = page.getByText(CHAT_PREVIEW_LATEST_MATCH_LABEL, { exact: true }).locator("xpath=..");
  await expect(latest).toContainText(LATEST_KEY);
  await expect(latest).not.toContainText(EARLIER_KEY);
});
