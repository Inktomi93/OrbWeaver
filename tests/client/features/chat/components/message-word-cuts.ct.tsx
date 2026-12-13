// @subject packages/client/src/features/chat/components/message-metadata-row.tsx
// @subject packages/client/src/features/chat/components/variant-wire-viewer.tsx
// A reply the native phrase ban cut says how many phrases it cut in the transcript's metadata row, and the host's record of
// what the reply sent names each cut phrase and why. A reply the ban never cut shows no count. Both replies come from real
// turns on the composed server; only the own server's chat stream and tokenizer are scripted.

import { createCharacterSchema } from "@orb/contracts/character";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { WordCut } from "@orb/contracts/word-lists";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { ChatId, MessageId, MessageVariantId } from "@orb/kit/ids";
import { routeAuthConfig, routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig, present } from "@orb/testkit/iso";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { OpenAiReply, OpenAiServer, RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, vllmTokenizeResponse } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { WIRE_VIEWER_TITLE, wireWordCutsHeading } from "#client/features/chat/lib/chat-surface-names.ts";
import { messageWordCutsLabel, wordCutLine } from "#client/features/chat/lib/message-readout-names.ts";
import type { VariantWireViewerStory } from "./_chat-reads-boundary-stories.tsx";
import type { RoomTranscriptStory } from "./_message-reasoning-and-move-stories.tsx";

const TRANSCRIPT_STORY = "tests/client/features/chat/components/_message-reasoning-and-move-stories/RoomTranscriptStory";
const WIRE_STORY = "tests/client/features/chat/components/_chat-reads-boundary-stories/VariantWireViewerStory";
const BANNED = "a testament to";
const CUT: WordCut = { phrase: BANNED, reason: "ban" };
// The first turn's reply is cut at the banned phrase, stepped one token and continued; the second turn's is clean.
const REPLIES: readonly OpenAiReply[] = [
  { content: "She smiled. A testament to love." },
  { content: " The", finish: "length" },
  { content: " end." },
  { content: "She smiled warmly." },
];
const TRANSCRIPT_PROCEDURES = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "chat.getChat",
  "character.get",
  "chat.listMessages",
  "chat.listReactions",
  "chat.listMessageVariants",
  "chat.getVariantWire",
  "chat.previewContextFit",
  "plugin.list",
  "plugin.listDisplayTransforms",
  "plugin.listSurfaces",
  "regex.listScripts",
  "regex.listDisplayScripts",
  "rpg.getGame",
  "rpg.listTurnToolCalls",
] as const;
const WIRE_PROCEDURES = ["sessions.me", "settings.getUserSettings", "connection.list", "connection.listBindings", "chat.getVariantWire"] as const;

interface CutRoom {
  readonly h: ChatRoot;
  readonly chatId: ChatId;
  readonly cutId: MessageId;
  readonly cutVariantId: MessageVariantId;
  readonly cleanId: MessageId;
}

/** The own server's answers, one per chat request in order. */
function inOrder(): () => OpenAiReply {
  let next = 0;
  return () => {
    const reply = REPLIES[next];
    next += 1;
    return present(reply);
  };
}

/** A room whose preset bans {@link BANNED}, on an own server that runs the native ban, after a cut turn and a clean one. */
async function cutRoom(stack: AsyncDisposableStack, server: OpenAiServer, chats: readonly RecordedRequest[]): Promise<CutRoom> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const h = stack.use(
    await createChatRoot({
      memoryEnabled: false,
      promptConfig: makePromptConfig({ params: { wordExtras: [{ phrase: BANNED, effect: WORD_EFFECT_BAN }] } }),
      characters: [createCharacterSchema.parse({ handle: "aria", name: "Aria", description: "A bold knight." })],
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (path.endsWith("/tokenize")) {
          return vllmTokenizeResponse(z.object({ prompt: z.string() }).parse(await request.json()).prompt);
        }
        return path.endsWith("/chat/completions") ? await server.execute(request) : await corpus.execute(request);
      },
    }),
  );
  // The own server, stated as its user would: it takes token bias, continues a reply and counts through vLLM's tokenizer.
  const features = { structuredMode: "guided-decoding", phraseBan: true, tokenizeApi: "vllm", prefill: "continue-final-message" } as const;
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        output: { structured: ["schema"] },
        sampling: { temperature: { min: 0, max: 2 }, logitBias: true },
        turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
      },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features },
      ],
    },
  });
  await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: connection.id });
  const cut = present((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." })).messages.at(-1));
  expect(cut.content, "the premise: the ban cut the phrase and the reply asked again").toBe("She smiled. The end.");
  const clean = present((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Again." })).messages.at(-1));
  expect(chats, "the premise: the clean turn asked once").toHaveLength(REPLIES.length);
  return { h, chatId: h.chatId, cutId: cut.id, cutVariantId: cut.selectedVariantId, cleanId: clean.id };
}

test("a cut reply counts its cut phrases in the metadata row, and a clean reply shows no count", async ({ mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, inOrder(), REPLIES.length);
  await using stack = new AsyncDisposableStack();
  const room = await cutRoom(stack, server, chats);
  await routeAuthConfig(page, await (await room.h.root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(room.h.caller, TRANSCRIPT_PROCEDURES));
  await mount<typeof RoomTranscriptStory>(TRANSCRIPT_STORY, {
    chatId: room.chatId,
    width: 960,
    height: 900,
    appearance: appearanceSettingsSchema.parse({}),
    startTurnLabel: "Start a turn",
  });

  const cutRow = page.locator(`[data-message-id="${room.cutId}"]`);
  const cleanRow = page.locator(`[data-message-id="${room.cleanId}"]`);
  await expect(cutRow.locator('[data-slot="message-metadata-word-cuts"]')).toHaveText(present(messageWordCutsLabel({ ban: 1, push: 0 })));
  // The control: the clean reply is drawn beside it and carries no count.
  await expect(cleanRow).toBeVisible();
  await expect(cleanRow.locator('[data-slot="message-metadata-word-cuts"]')).toHaveCount(0);
});

test("the host's record of what a cut reply sent names each cut phrase and why", async ({ mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, inOrder(), REPLIES.length);
  await using stack = new AsyncDisposableStack();
  const room = await cutRoom(stack, server, chats);
  await routeTrpc(page, serveCorpusProcedures(room.h.caller, WIRE_PROCEDURES));
  await mount<typeof VariantWireViewerStory>(WIRE_STORY, { chatId: room.chatId, variantId: room.cutVariantId });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(WIRE_VIEWER_TITLE);
  const section = dialog.locator('[data-slot="wire-word-cuts"]');
  await expect(section).toContainText(wireWordCutsHeading(1));
  await expect(section).toContainText(wordCutLine(CUT));
});

test("the host's count on a cut reply opens the record of what it sent, at the cut phrases", async ({ mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, inOrder(), REPLIES.length);
  await using stack = new AsyncDisposableStack();
  const room = await cutRoom(stack, server, chats);
  await routeAuthConfig(page, await (await room.h.root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(room.h.caller, TRANSCRIPT_PROCEDURES));
  await mount<typeof RoomTranscriptStory>(TRANSCRIPT_STORY, {
    chatId: room.chatId,
    width: 960,
    height: 900,
    appearance: appearanceSettingsSchema.parse({}),
    startTurnLabel: "Start a turn",
  });

  const cutRow = page.locator(`[data-message-id="${room.cutId}"]`);
  await cutRow.getByRole("button", { name: present(messageWordCutsLabel({ ban: 1, push: 0 })), exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(WIRE_VIEWER_TITLE);
  // The cuts are the first thing in view, not below the whole prompt.
  const section = dialog.locator('[data-slot="wire-word-cuts"]');
  await expect(section).toContainText(wordCutLine(CUT));
  await expect(section).toBeInViewport({ ratio: 1 });
});
