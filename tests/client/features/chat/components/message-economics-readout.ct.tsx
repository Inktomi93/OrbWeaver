// @subject packages/client/src/features/chat/components/message-metadata-row.tsx
// @subject packages/client/src/features/chat/lib/message-readout.ts
// A reply's metadata row states the cost it recorded, marked estimated when the route's price produced it, and the
// modality split of its tokens when the provider reported one. Both replies come from real turns; only the provider's
// bytes are scripted.

import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeAuthConfig, routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicTextReply } from "@orb/testkit/node/helpers";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { ESTIMATED_COST_MARK, ESTIMATED_COST_WORD, modalityTokensLabel } from "#client/features/chat/lib/message-readout-names.ts";
import { imageRoom, nativeText } from "../../../../server/domain/chat/engine/inline-image-physical.ts";
import type { RoomTranscriptStory } from "./_message-reasoning-and-move-stories.tsx";

const STORY = "tests/client/features/chat/components/_message-reasoning-and-move-stories/RoomTranscriptStory";
// A curated Anthropic price exists for this model and the direct wire reports no cost, so the reply's cost is estimated.
const MODEL = modelIdSchema.parse("claude-opus-5");
const PROCEDURES = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "chat.getChat",
  "character.get",
  "chat.listMessages",
  "chat.listReactions",
  "chat.listMessageVariants",
  "chat.previewContextFit",
  "plugin.list",
  "plugin.listDisplayTransforms",
  "plugin.listSurfaces",
  "regex.listScripts",
  "regex.listDisplayScripts",
  "rpg.getGame",
  "rpg.listTurnToolCalls",
] as const;
const COST_SLOT = '[data-slot="message-metadata-recorded-cost"]';
const SPLIT_SLOT = '[data-slot="message-metadata-modality-split"]';

async function mountRoom(page: Page, h: ChatRoot, mount: PlaywrightTestArgs["mount"], appearance: Partial<AppearanceSettings>): Promise<void> {
  // The transcript reads its metadata toggles from the owner's synced settings, so the case writes them there.
  await h.caller.settings.updateUserSettingsSection({ section: "appearance", patch: appearance });
  await routeAuthConfig(page, await (await h.root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(h.caller, PROCEDURES));
  await mount<typeof RoomTranscriptStory>(STORY, {
    chatId: h.chatId,
    width: 960,
    height: 900,
    appearance: appearanceSettingsSchema.parse(appearance),
    startTurnLabel: "Start a turn",
  });
}

test("a priced reply states its cost as estimated where the cost readout is on, and states none where it is off", async ({ mount, page }) => {
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("Anthropic provider has no endpoint");
  }
  const provider = createCorpusProviderExecution({
    baseUrl: endpoint,
    modelIds: [MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    anthropicMessages: () => anthropicTextReply(MODEL, "The lamp is lit."),
  });
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "low" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: (input, init) => provider.execute(new Request(input, init)),
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "anthropic", key: "controlled-corpus-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const reply = (await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).messages.at(-1);
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  expect(reply.costProvenance).toBe("estimated");

  await mountRoom(page, h, mount, { showGenerationCost: true });
  const row = page.locator(`[data-message-id="${reply.id}"]`);
  await expect(row.locator(COST_SLOT)).toContainText(`${ESTIMATED_COST_MARK}$`);
  await expect(row.locator(COST_SLOT)).toContainText(ESTIMATED_COST_WORD);

  await mountRoom(page, h, mount, { showGenerationCost: false });
  await expect(page.locator(`[data-message-id="${reply.id}"]`)).toBeVisible();
  await expect(page.locator(`[data-message-id="${reply.id}"] ${COST_SLOT}`)).toHaveCount(0);
});

test("a reply whose provider split its prompt by modality states the split beside its token count", async ({ mount, page }) => {
  await using room = await imageRoom([[nativeText("She hums the tune back.")], [nativeText("Plain prose.")]], false, {
    usageMetadata: new Map([
      [
        0,
        {
          promptTokenCount: 30,
          candidatesTokenCount: 4,
          totalTokenCount: 34,
          promptTokensDetails: [
            { modality: "TEXT", tokenCount: 20 },
            { modality: "AUDIO", tokenCount: 10 },
          ],
        },
      ],
    ]),
  });
  const split = (await room.turn()).messages.at(-1);
  const plain = (await room.turn()).messages.at(-1);
  if (split === undefined || plain === undefined) {
    throw new Error("a scripted turn committed no reply");
  }
  await mountRoom(page, room.h, mount, { showTokenCount: true });
  await expect(page.locator(`[data-message-id="${split.id}"] ${SPLIT_SLOT}`)).toContainText(modalityTokensLabel("audio", 10));
  // The control: a reply whose provider split nothing is loaded beside it and states no split.
  await expect(page.locator(`[data-message-id="${plain.id}"]`)).toBeVisible();
  await expect(page.locator(`[data-message-id="${plain.id}"] ${SPLIT_SLOT}`)).toHaveCount(0);
});
