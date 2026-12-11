// @subject packages/client/src/features/chat/lib/turn-warning-surface.ts
// @subject packages/client/src/lib/adjustment-notice.ts
// Tools stand a continuation down. A plain send that ends on the chat's response prefill raises the tail-prefill notice,
// which names no Continue; a Continue raises its own notice, which names it. Both turns run on the composed root in a
// folded game, whose state tools ride the narrator request, and their bus reaches the page as the server raised it.
// Only the own server's reply is scripted.

import { CHAT_CONTINUE_REPLY_NAME } from "@orb/client/lib";
import type { ChatWarning } from "@orb/contracts/chat";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import { RPG_NO_CHANGES_TOOL } from "@orb/contracts/rpg";
import type { ChatId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { seedShellState } from "@orb/testkit/browser/spec";
import {
  noticeToast,
  ROOM_PROCEDURES,
  routeAuthConfig,
  routeTrpc,
  SECTION_PROCEDURES,
  SHELL_MOUNT_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { present } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { warningNotice } from "#client/features/chat/lib/warning-notice.ts";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { findHostedRoom } from "./hosted-room.fixtures.ts";
import { bindOwnServer, ownServerEdge, relayLiveRoom } from "./live-room.fixtures.ts";

const STORY = "tests/client/features/chat/components/_turn-drops-notice-stories/TurnDropsRoomStory";
const SERVED = [
  ...SECTION_PROCEDURES,
  ...SHELL_MOUNT_PROCEDURES,
  ...ROOM_PROCEDURES,
  "settings.getUserSettings",
  "notifications.presence",
  "rpg.getGame",
  "rpg.listTurnToolCalls",
  "wordLists.list",
  "persona.list",
] as const;
// Each reply writes prose and closes the game's state round with its no-change call.
const REPLY = { content: "The keeper nods.", toolCalls: [{ id: "state-round", name: RPG_NO_CHANGES_TOOL, arguments: "{}" }], finish: "tool_calls" } as const;
const TAIL_PREFILL: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.tailPrefillSuppressedByTools };
const CONTINUE_PREFILL: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillSuppressedByTools };

test.use({ viewport: { width: 1280, height: 1000 }, isMobile: false, hasTouch: false });

test("a plain send with tools on names no Continue, and a Continue with tools on raises its own notice", async ({ mount, page }) => {
  const chats: RecordedRequest[] = [];
  using server = openAiServer(chats, () => REPLY, 2);
  await using root = await createCorpusHarness(undefined, { providerFetch: ownServerEdge(server.execute) });
  const principal = await root.principalFor(root.ownerId);
  const host = await root.internalCallerFor(root.ownerId);
  const corpusRoom = await host.chat.getChat({ chatId: await findHostedRoom(host) });
  const characterId = present(corpusRoom.participants.find((person) => person.characterId !== null)?.characterId);
  const { chat } = await host.chat.startChat({ characterIds: [characterId], opening: "none" });
  const chatId: ChatId = chat.id;
  // An own server that takes tools and a response prefill, where tools stand a prefill down.
  await bindOwnServer(root, {
    kind: "generation",
    generation: {
      input: ["text"],
      context: { window: 32_000 },
      tools: { parallel: true, silencesProse: false },
      turns: { assistantPrefill: true, midConversationSystem: true, historySystemRows: true },
    },
    server: { detectServer: false },
    routes: [
      { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
      { route: { wire: "openai-compat", api: null, path: null }, features: { prefill: "prefix-flag" } },
    ],
  });
  await root.services.rpg.createGame({ principal, chatId, mode: "lite" });
  await root.services.rpg.updateConfig({ principal, chatId, extractionMode: "folded", patch: { stateCaptureVehicle: "tools" } });
  await root.services.chat.setChatInjection({
    principal,
    chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: "The keeper's hand stops halfway to the bell.",
  });

  await seedShellState(page, { activeSection: "chats" });
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  await routeTrpc(page, {
    ...serveCorpusProcedures(host, SERVED),
    "stream.attach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
    "stream.detach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
  });
  using _relay = await relayLiveRoom(page, root, chatId);
  await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
  await expect(page.getByRole("textbox").first()).toBeVisible();

  const sent = await root.services.chat.send({ principal, chatId, content: "Ring the bell.", timeZone: UTC_TIME_ZONE });
  expect(sent.aborted, "the premise: the send ran").toBe(false);
  const plain = noticeToast(page, warningNotice(TAIL_PREFILL));
  await expect(plain).toBeVisible();
  // The send was no Continue, so its notice never names one.
  await expect(plain).not.toContainText(CHAT_CONTINUE_REPLY_NAME);

  const reply = present(sent.messages.findLast((message) => message.role === "assistant"));
  const continued = await root.services.chat.continueTurn({ principal, chatId, messageId: reply.id, timeZone: UTC_TIME_ZONE });
  expect(continued.aborted, "the premise: the Continue ran").toBe(false);
  const resumed = noticeToast(page, warningNotice(CONTINUE_PREFILL));
  await expect(resumed).toBeVisible();
  await expect(resumed).toContainText(CHAT_CONTINUE_REPLY_NAME);
  expect(chats, "the premise: each turn asked the own server once").toHaveLength(2);
});
