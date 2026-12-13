// @subject packages/client/src/features/chat/components/chat-options-menu.tsx
// @subject packages/client/src/features/chat/hooks/use-chat-row-mutations.ts
// The host compacts the open room from Chat options: the transcript's context divider then says the rows above it are
// compacted and its peek opens the summary the model wrote. A second press with nothing new says so. The server's own
// answers are served over a corpus root whose provider writes the summary; the room's chat binding and its preset's
// one-row verbatim tail are set through the product's verbs.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { seedShellState } from "@orb/testkit/browser/spec";
import {
  createShellAmbientReads,
  noticeToast,
  ROOM_PROCEDURES,
  routeAuthConfig,
  routeOrbSocket,
  routeTrpc,
  SECTION_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { CHAT_OPTIONS_NAME, CHAT_SELECT_MESSAGES_NAME } from "#client/features/chat/lib/chat-options-names.ts";
import { CHAT_COMPACT_NAME, CHAT_COMPACT_PEEK_NAME, CHAT_NOTHING_TO_COMPACT, contextDividerText } from "#client/features/chat/lib/chat-surface-names.ts";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { findHostedRoom } from "./hosted-room.fixtures.ts";

const ROOM_STORY = "tests/client/features/chat/components/_turn-drops-notice-stories/TurnDropsRoomStory";
const SUMMARY = "The keeper lit every lantern on the pier and promised to wait for the tide.";
// The room needs rows above the one-row tail for the pass to summarize.
const MIN_ROWS = 3;

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1280, height: 900 } });

test("the host compacts from Chat options, the divider shows the summary, and a second press has nothing new", async ({ corpus, mount, page }) => {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: SUMMARY,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute });
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host, async (id) => {
    const fit = await host.chat.previewContextFit({ chatId: id });
    const uncompacted = "unbound" in fit || fit.compactSummary === null;
    return uncompacted && (await host.chat.listMessages({ chatId: id })).messages.length >= MIN_ROWS;
  });
  const connection = await host.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Proxy",
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await host.connection.setBinding({ task: "chat", connectionId: connection.id });
  const { defaultPresetId } = (await host.settings.getUserSettings()).config.seeds;
  if (defaultPresetId === null) {
    throw new Error("the corpus owner has no default preset to set a verbatim tail on");
  }
  const preset = await host.preset.get({ id: defaultPresetId });
  await host.preset.update({
    id: defaultPresetId,
    config: { ...preset.config, params: { ...preset.config.params, compaction: { mode: "managed", verbatimTail: 1 } } },
  });

  await seedShellState(page, { activeSection: "chats" });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(host, [
      ...SECTION_PROCEDURES,
      ...ROOM_PROCEDURES,
      "notifications.presence",
      "rpg.getGame",
      "rpg.listTurnToolCalls",
      "chat.compact",
    ]),
    "stream.attach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
  });
  await routeOrbSocket(page, { awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }], frames: () => Promise.resolve([]) });
  await mount<typeof TurnDropsRoomStory>(ROOM_STORY, { chatId });

  const compacted = page.locator('[data-slot="context-boundary-divider"]').filter({ hasText: contextDividerText(true) });
  const compact = async (): Promise<void> => {
    await page.getByRole("button", { name: CHAT_OPTIONS_NAME, exact: true }).click();
    // Positive control: the menu is open and holds the actions every role shares.
    await expect(page.getByRole("menuitem", { name: CHAT_SELECT_MESSAGES_NAME, exact: true })).toBeVisible();
    await page.getByRole("menuitem", { name: CHAT_COMPACT_NAME, exact: true }).click();
  };
  // The room is drawn and nothing above it is compacted yet.
  await expect(page.getByRole("button", { name: CHAT_OPTIONS_NAME, exact: true })).toBeVisible();
  await expect(compacted).toHaveCount(0);

  await compact();
  await expect(compacted).toBeVisible();
  await compacted.getByRole("button", { name: CHAT_COMPACT_PEEK_NAME, exact: true }).click();
  await expect(page.getByText(SUMMARY, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(noticeToast(page, { title: CHAT_NOTHING_TO_COMPACT })).toHaveCount(0);

  await compact();
  await expect(noticeToast(page, { title: CHAT_NOTHING_TO_COMPACT })).toHaveCount(1);
});
