// @subject packages/client/src/features/chat/components/message-metadata-row.tsx
// A reply's provider response id and request id are the handles a vendor support ticket asks for. They show in the
// metadata row under the message-id toggle, each with a control that copies it, and a row the provider never answered
// shows neither. The reply comes from
// a real turn over the Anthropic Messages wire; only the provider's reply is scripted.

import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { ChatId, MessageId } from "@orb/kit/ids";
import { routeAuthConfig, routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicTextReply } from "@orb/testkit/node/helpers";
import { copyActionName } from "@orb/ui/lib";
import type { Page } from "@playwright/test";
import {
  MESSAGE_REQUEST_ID_COPY_SUBJECT,
  MESSAGE_RESPONSE_ID_COPY_SUBJECT,
  MESSAGE_RESPONSE_ID_FIELD_NAME,
} from "#client/features/chat/lib/message-readout-names.ts";
import type { RoomTranscriptStory } from "./_message-reasoning-and-move-stories.tsx";

const STORY = "tests/client/features/chat/components/_message-reasoning-and-move-stories/RoomTranscriptStory";
const MODEL = modelIdSchema.parse("claude-opus-5");
const RESPONSE_SLOT = '[data-slot="message-metadata-response-id"]';
const REQUEST_SLOT = '[data-slot="message-metadata-request-id"]';
const REQUEST_ID = "req_011CVz1";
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

// One real turn on the Anthropic wire. The room stays open until the returned handle is disposed.
async function repliedRoom(
  page: Page,
  appearance: Partial<AppearanceSettings>,
): Promise<AsyncDisposable & { readonly chatId: ChatId; readonly replyId: MessageId; readonly responseId: string }> {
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
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      promptConfig: makePromptConfig({ params: { effort: "low" } }),
      memoryEnabled: false,
      server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      // Only the provider's response headers are added: the request id the Messages API names in `request-id`.
      providerFetch: async (input, init) => {
        const reply = await provider.execute(new Request(input, init));
        const headers = new Headers(reply.headers);
        headers.set("request-id", REQUEST_ID);
        return new Response(reply.body, { status: reply.status, headers });
      },
    }),
  );
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "anthropic", key: "controlled-corpus-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const generated = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  const reply = generated.messages.at(-1);
  if (reply === undefined || reply.generationId === null) {
    throw new Error("The scripted turn committed no reply with a response id");
  }
  // The transcript reads its metadata toggles from the owner's synced settings, so the case writes them there.
  await h.caller.settings.updateUserSettingsSection({ section: "appearance", patch: appearance });
  await routeAuthConfig(page, await (await h.root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(h.caller, PROCEDURES));
  const opened = construction.move();
  return { chatId: h.chatId, replyId: reply.id, responseId: reply.generationId, [Symbol.asyncDispose]: () => opened.disposeAsync() };
}

test("a reply shows its provider response id under the message-id toggle, and the control beside it copies exactly that id", async ({ mount, page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await using room = await repliedRoom(page, { showMessageId: true });
  await mount<typeof RoomTranscriptStory>(STORY, {
    chatId: room.chatId,
    width: 960,
    height: 900,
    appearance: appearanceSettingsSchema.parse({ showMessageId: true }),
    startTurnLabel: "Start a turn",
  });
  const row = page.locator(`[data-message-id="${room.replyId}"]`);
  await expect(row.locator(RESPONSE_SLOT)).toContainText(room.responseId);
  await row.getByRole("button", { name: copyActionName(MESSAGE_RESPONSE_ID_COPY_SUBJECT), exact: true }).click();
  // The row carries a copy control per id, so exactly one status settles as copied: the pressed one.
  await expect(row.locator('[data-slot="copy-button-status"][data-outcome="copied"]')).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(room.responseId);
});

test("under a skin that seats the message number beside the portrait, the number sits there and the response id stays in the metadata row", async ({
  mount,
  page,
}) => {
  const look = { showMessageId: true, chatStyle: "ripple" } as const;
  await using room = await repliedRoom(page, look);
  await mount<typeof RoomTranscriptStory>(STORY, {
    chatId: room.chatId,
    width: 960,
    height: 900,
    appearance: appearanceSettingsSchema.parse(look),
    startTurnLabel: "Start a turn",
  });
  const row = page.locator(`[data-message-id="${room.replyId}"]`);
  const metadata = row.locator('[data-slot="message-metadata-row"]');
  // The positive control: the skin took the number out of the metadata row and set it under the portrait, so the number exists
  // exactly once in the row and not in the metadata band.
  await expect(row.locator('[data-slot="message-metadata-id"]')).toHaveCount(1);
  await expect(metadata.locator('[data-slot="message-metadata-id"]')).toHaveCount(0);
  await expect(metadata.locator(RESPONSE_SLOT)).toContainText(room.responseId);
});

test("a reply shows its provider request id beside the response id, and the control beside it copies exactly that id", async ({ mount, page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await using room = await repliedRoom(page, { showMessageId: true });
  await mount<typeof RoomTranscriptStory>(STORY, {
    chatId: room.chatId,
    width: 960,
    height: 900,
    appearance: appearanceSettingsSchema.parse({ showMessageId: true }),
    startTurnLabel: "Start a turn",
  });
  const row = page.locator(`[data-message-id="${room.replyId}"]`);
  await expect(row.locator(REQUEST_SLOT)).toContainText(REQUEST_ID);
  await row.getByRole("button", { name: copyActionName(MESSAGE_REQUEST_ID_COPY_SUBJECT), exact: true }).click();
  await expect(row.locator('[data-slot="copy-button-status"][data-outcome="copied"]')).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(REQUEST_ID);
});

test("with the message-id toggle off the reply shows no response id", async ({ mount, page }) => {
  await using room = await repliedRoom(page, { showMessageId: false });
  await mount<typeof RoomTranscriptStory>(STORY, {
    chatId: room.chatId,
    width: 960,
    height: 900,
    appearance: appearanceSettingsSchema.parse({ showMessageId: false }),
    startTurnLabel: "Start a turn",
  });
  const row = page.locator(`[data-message-id="${room.replyId}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator(RESPONSE_SLOT)).toHaveCount(0);
  await expect(row.locator(REQUEST_SLOT)).toHaveCount(0);
});

// The narrowest real production width: the id plus its control is wider than this row.
const PHONE_WIDTH = 180;

test("at phone width the id and its copy control stay on one line with no separator between data, and the control rests in the id's ink", async ({
  mount,
  page,
}) => {
  await using room = await repliedRoom(page, { showMessageId: true, showTokenCount: true });
  await mount<typeof RoomTranscriptStory>(STORY, {
    chatId: room.chatId,
    width: PHONE_WIDTH,
    height: 900,
    appearance: appearanceSettingsSchema.parse({ showMessageId: true, showTokenCount: true }),
    startTurnLabel: "Start a turn",
  });
  const row = page.locator(`[data-message-id="${room.replyId}"]`);
  const id = row.locator(RESPONSE_SLOT);
  const copy = row.getByRole("button", { name: copyActionName(MESSAGE_RESPONSE_ID_COPY_SUBJECT), exact: true });
  await expect(id).toBeVisible();
  const [idBox, copyBox] = [await id.boundingBox(), await copy.boundingBox()];
  if (idBox === null || copyBox === null) {
    throw new Error("the id and its control both paint");
  }
  expect(copyBox.y).toBeLessThan(idBox.y + idBox.height);
  expect(idBox.y).toBeLessThan(copyBox.y + copyBox.height);
  // The control stays inside the row: the id gives way before the control wraps or overflows.
  const rowBox = await row.locator('[data-slot="message-metadata-row"]').boundingBox();
  expect(copyBox.x + copyBox.width).toBeLessThanOrEqual((rowBox?.x ?? 0) + (rowBox?.width ?? 0) + 1);
  await expect(row.locator('[data-slot="message-metadata-row"]')).not.toContainText("·");
  const inkOf = (locator: typeof id): Promise<string> => locator.evaluate((element) => getComputedStyle(element).color);
  expect(await inkOf(copy)).toBe(await inkOf(id));
});

test("a failed copy gives the id a field of its own, named for what it holds, on a line of its own", async ({ mount, page }) => {
  // The CT config reuses one browser context per worker, and a context reset keeps granted permissions, so a clipboard
  // grant from an earlier case would let this write succeed. Without the grant Chromium refuses it.
  await page.context().clearPermissions();
  await using room = await repliedRoom(page, { showMessageId: true });
  await mount<typeof RoomTranscriptStory>(STORY, {
    chatId: room.chatId,
    width: PHONE_WIDTH,
    height: 900,
    appearance: appearanceSettingsSchema.parse({ showMessageId: true }),
    startTurnLabel: "Start a turn",
  });
  const row = page.locator(`[data-message-id="${room.replyId}"]`);
  await row.getByRole("button", { name: copyActionName(MESSAGE_RESPONSE_ID_COPY_SUBJECT), exact: true }).click();
  const field = row.getByRole("textbox", { name: MESSAGE_RESPONSE_ID_FIELD_NAME, exact: true });
  await expect(field).toBeVisible();
  await expect(field).toHaveValue(room.responseId);
  const [fieldBox, metaBox] = [await field.boundingBox(), await row.locator('[data-slot="message-metadata-row"]').boundingBox()];
  if (fieldBox === null || metaBox === null) {
    throw new Error("the field and the row both paint");
  }
  // The block takes the row's full width, so nothing sits beside it.
  expect(fieldBox.width).toBeGreaterThanOrEqual(metaBox.width - 2);
});
