// @subject packages/client/src/features/chat/components/variant-wire-viewer.tsx
// What this reply sent lists the macros the turn resolved, read off the stored prompt's macro slice: a plugin's macro appears once with
// its legacy hyphen spelling beside it, and a reply that registered no macro shows no macro section. The turn runs on the composed
// server with a live plugin guest; the viewer reads its stored prompt through the production verb.

import { spawn } from "node:child_process";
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
  installMacroGuest,
} from "@orb/testkit/node/composed";
import type { VariantWireViewerStory } from "./_chat-reads-boundary-stories.tsx";

const STORIES = "tests/client/features/chat/components/_chat-reads-boundary-stories";
const READS = ["sessions.me", "settings.getUserSettings", "connection.list", "connection.listBindings", "chat.getVariantWire", "plugin.listMacros"] as const;
const PLUGIN_NAME = "Omen Deck";

test("a reply's prompt view lists the macros its turn resolved, a plugin macro once with its hyphen spelling beside it", async ({ mount, page }) => {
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
      server: { pluginSpawn: spawn },
    }),
  );
  await installMacroGuest(h.root, h.owner, { slug: "omen-deck", name: PLUGIN_NAME }, [{ name: "omen", description: "Draws an omen.", answer: "OMEN-VALUE" }]);
  const macro = (await h.caller.plugin.listMacros()).find((row) => row.pluginName === PLUGIN_NAME)?.name;
  const character = h.characters[0];
  if (macro === undefined || character === undefined) {
    throw new Error("The room needs its plugin macro and its character");
  }
  await h.caller.character.update({ characterId: character.id, input: { description: `A bold knight. {{${macro}}}` } });
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "we sail on" });
  const assistant = sent.messages.find((message) => message.role === "assistant");
  if (assistant === undefined) {
    throw new Error("the turn produced no assistant message");
  }
  const wire = await h.caller.chat.getVariantWire({ chatId: h.chatId, variantId: assistant.selectedVariantId });
  const legacySpelling = wire.macros?.registered.find((entry) => entry.aliasOf === macro)?.name;
  if (legacySpelling === undefined) {
    throw new Error("The stored slice records no legacy spelling for the plugin's macro");
  }
  await routeTrpc(page, serveCorpusProcedures(h.caller, READS));
  await mount<typeof VariantWireViewerStory>(`${STORIES}/VariantWireViewerStory`, { chatId: h.chatId, variantId: assistant.selectedVariantId });

  const dialog = page.getByRole("dialog");
  const registered = dialog.locator('[data-slot="macro-registered"]');
  await expect(registered.filter({ hasText: `{{${macro}}}` })).toHaveCount(1);
  await expect(registered.filter({ hasText: `{{${macro}}}` }).locator('[data-slot="macro-aliases"]')).toContainText(`{{${legacySpelling}}}`);
  // The spelling is beside the macro, not a row of its own.
  await expect(registered).toHaveCount(1);
});
