// @subject packages/client/src/features/chat/components/message-metadata-row.tsx
// @subject packages/client/src/features/chat/lib/message-readout.ts
// A reply's metadata row states the cost it recorded, marked estimated when the route's price produced it, or why it has
// none, and the modality split of its tokens when the provider reported one. Both replies come from real turns; only the provider's
// bytes are scripted.

import type { MessageView } from "@orb/contracts/chat";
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
import { ESTIMATED_COST_WORD, modalityTokensLabel, UNPRICED_COST_LEAD, UNPRICED_COST_WORDS } from "#client/features/chat/lib/message-readout-names.ts";
import { ESTIMATE_MARK } from "#client/lib/estimate-mark.ts";
import { imageRoom, nativeText } from "../../../../server/domain/chat/engine/inline-image-physical.ts";
import type { RoomTranscriptStory } from "./_message-reasoning-and-move-stories.tsx";

const STORY = "tests/client/features/chat/components/_message-reasoning-and-move-stories/RoomTranscriptStory";
// A curated Anthropic price exists for this model and the direct wire reports no cost, so the reply's cost is estimated.
const MODEL = modelIdSchema.parse("claude-opus-5");
// No curated row prices this model, so its reply has no cost.
const UNPRICED_MODEL = modelIdSchema.parse("claude-unpriced-9");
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

/** A room whose provider answers a direct Anthropic turn on `model` with one scripted reply. */
async function anthropicRoom(model: typeof MODEL): Promise<ChatRoot> {
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("Anthropic provider has no endpoint");
  }
  const provider = createCorpusProviderExecution({
    baseUrl: endpoint,
    modelIds: [model],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    anthropicMessages: () => anthropicTextReply(model, "The lamp is lit."),
  });
  return await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "low" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: (input, init) => provider.execute(new Request(input, init)),
  });
}

/** Bind the room's chat to a direct Anthropic connection on `model` and commit one reply. */
async function replyOn(h: ChatRoot, model: typeof MODEL): Promise<MessageView> {
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "anthropic", key: "controlled-corpus-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const reply = (await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).messages.at(-1);
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  return reply;
}

test("a priced reply states its cost as estimated where the cost readout is on, and states none where it is off", async ({ mount, page }) => {
  await using h = await anthropicRoom(MODEL);
  const reply = await replyOn(h, MODEL);
  expect(reply.costProvenance).toBe("estimated");

  await mountRoom(page, h, mount, { showGenerationCost: true });
  const row = page.locator(`[data-message-id="${reply.id}"]`);
  await expect(row.locator(COST_SLOT)).toContainText(`${ESTIMATE_MARK}$`);
  await expect(row.locator(COST_SLOT)).toContainText(ESTIMATED_COST_WORD);

  await mountRoom(page, h, mount, { showGenerationCost: false });
  await expect(page.locator(`[data-message-id="${reply.id}"]`)).toBeVisible();
  await expect(page.locator(`[data-message-id="${reply.id}"] ${COST_SLOT}`)).toHaveCount(0);
});

test("a reply on a route with no price says why it has no cost", async ({ mount, page }) => {
  await using h = await anthropicRoom(UNPRICED_MODEL);
  const reply = await replyOn(h, UNPRICED_MODEL);
  expect(reply).toMatchObject({ costUsd: null, costProvenance: "unrecorded", unpricedReason: "no-price" });

  await mountRoom(page, h, mount, { showGenerationCost: true });
  await expect(page.locator(`[data-message-id="${reply.id}"] ${COST_SLOT}`)).toHaveText(`${UNPRICED_COST_LEAD} ${UNPRICED_COST_WORDS["no-price"]}`);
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
