// @subject packages/client/src/features/chat/components/variant-wire-viewer.tsx
// A reply that never ran (a seeded greeting) opens the prompt view on its empty state, which says why nothing was captured and how
// the server's operator can turn capture on, in the words the empty state's copy home holds. The room is seeded through the production
// transcript import, so the row has no stored prompt, and the viewer reads it through the production verb.

import { createCharacterSchema } from "@orb/contracts/character";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { WIRE_NO_PROMPT_DESCRIPTION, WIRE_NO_PROMPT_TITLE } from "#client/features/chat/lib/chat-surface-names.ts";
import type { VariantWireViewerStory } from "./_chat-reads-boundary-stories.tsx";

const STORIES = "tests/client/features/chat/components/_chat-reads-boundary-stories";
const READS = ["sessions.me", "settings.getUserSettings", "connection.list", "connection.listBindings", "chat.getVariantWire", "plugin.listMacros"] as const;

test("a seeded greeting's prompt view says nothing was captured and how capture is turned on", async ({ mount, page }) => {
  await using construction = new AsyncDisposableStack();
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "A reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      characters: [createCharacterSchema.parse({ handle: "aria", name: "Aria", description: "A bold knight." })],
      providerFetch: (input, init) => physical.execute(new Request(input, init)),
      transcript: [{ role: "assistant", speakerHandle: "aria", content: "Well met, traveller." }],
    }),
  );
  const greeting = (await h.caller.chat.listMessages({ chatId: h.chatId })).messages.find((message) => message.role === "assistant");
  if (greeting === undefined) {
    throw new Error("The seeded room must hold its assistant line");
  }
  expect((await h.caller.chat.getVariantWire({ chatId: h.chatId, variantId: greeting.selectedVariantId })).prompt).toBeNull();
  await routeTrpc(page, serveCorpusProcedures(h.caller, READS));
  await mount<typeof VariantWireViewerStory>(`${STORIES}/VariantWireViewerStory`, { chatId: h.chatId, variantId: greeting.selectedVariantId });

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(WIRE_NO_PROMPT_TITLE, { exact: true })).toBeVisible();
  await expect(dialog.getByText(WIRE_NO_PROMPT_DESCRIPTION, { exact: true })).toBeVisible();
});
