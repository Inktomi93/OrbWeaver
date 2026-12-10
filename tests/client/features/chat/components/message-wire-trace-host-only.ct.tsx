// @subject packages/client/src/features/chat/components/message-actions-row.tsx
// "View wire trace…" is the host's: the menu offers it on a character reply to the room's host and not to a viewer who only
// joined. The server refuses a non-host the read as well (`read-gates.int.test.ts`); this is the menu's own gate.

import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { ChatId, MessageId } from "@orb/kit/ids";
import { routeAuthConfig, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { MESSAGE_ACTIONS_MENU_NAME, MESSAGE_COPY_NAME, MESSAGE_VIEW_WIRE_TRACE_NAME } from "#client/features/chat/lib/message-action-names.ts";
import type { RoomTranscriptStory } from "./_message-reasoning-and-move-stories.tsx";

const STORY = "tests/client/features/chat/components/_message-reasoning-and-move-stories/RoomTranscriptStory";
const PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "chat.getChat",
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
// A short room keeps every row mounted, so the reply is on screen.
const SHORT_ROOM_MAX = 8;

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;

/** The owner's room with a character reply, and that reply's id. */
async function hostedReply(root: Harness): Promise<{ readonly chatId: ChatId; readonly reply: MessageId }> {
  const host = await root.internalCallerFor(root.ownerId);
  for (const room of (await host.chat.listChats({ limit: 100 })).items) {
    const detail = await host.chat.getChat({ chatId: room.id });
    const page = await host.chat.listMessages({ chatId: room.id });
    const reply = page.messages.find((message) => message.role === "assistant" && message.kind === "standard" && message.characterId !== null);
    // A short room keeps every row mounted, so the reply is on screen.
    if (detail.viewerIsHost && page.previousCursor === null && page.messages.length <= SHORT_ROOM_MAX && reply !== undefined) {
      return { chatId: room.id, reply: reply.id };
    }
  }
  throw new Error("The corpus has no short hosted room with a character reply");
}

for (const viewerIsHost of [true, false]) {
  test(`${viewerIsHost ? "the host is" : "a member who joined the room is not"} offered the wire trace on a character reply`, async ({
    corpus,
    mount,
    page,
    corpusMedia,
  }) => {
    await using root = await createCorpusHarness();
    const { chatId, reply } = await hostedReply(root);
    const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
    if (memberId === undefined) {
      throw new Error("The corpus has no second human");
    }
    await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
    // The multi-human capability binds when a caller is built, so both callers follow the setting.
    const host = await root.internalCallerFor(root.ownerId);
    const member = await root.internalCallerFor(memberId);
    await member.invites.redeemInvite({ token: (await host.invites.createInvite({ chatId, input: {} })).token });
    await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
    await routeTrpc(page, serveCorpusProcedures(viewerIsHost ? host : member, PROCEDURES));
    await corpusMedia();
    await mount<typeof RoomTranscriptStory>(STORY, {
      chatId,
      width: 960,
      height: 900,
      appearance: appearanceSettingsSchema.parse({}),
      startTurnLabel: "Start a turn",
    });
    const row = page.locator(`[data-message-id="${reply}"]`);
    await row.hover();
    await row.getByRole("button", { name: MESSAGE_ACTIONS_MENU_NAME, exact: true }).click();
    // Positive control: the menu is open and carries its Copy item either way.
    await expect(page.getByRole("menuitem", { name: MESSAGE_COPY_NAME, exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: MESSAGE_VIEW_WIRE_TRACE_NAME, exact: true })).toHaveCount(viewerIsHost ? 1 : 0);
  });
}
