// @subject packages/client/src/features/chat/components/message-actions-row.tsx
// "View wire trace…" is the host's: the menu offers it on a character reply to the room's host and not to a viewer who only
// joined. The server refuses a non-host the read as well (`read-gates.int.test.ts`); this is the menu's own gate.

import { chatDetailSchema } from "@orb/contracts/chat";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { ChatId, MessageId } from "@orb/kit/ids";
import { routeAuthConfig, routeTrpc, serveCorpusProcedures, trpcError, trpcHold } from "@orb/testkit/ct";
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

/** A hosted room with a character reply, and that reply's id. */
async function hostedReply(root: Harness): Promise<{ readonly chatId: ChatId; readonly reply: MessageId }> {
  const viewer = await root.internalCallerFor(root.ownerId);
  for (const room of (await viewer.chat.listChats({ limit: 100 })).items) {
    const detail = await viewer.chat.getChat({ chatId: room.id });
    const page = await viewer.chat.listMessages({ chatId: room.id });
    const reply = page.messages.find((message) => message.role === "assistant" && message.kind === "standard" && message.characterId !== null);
    if (detail.viewerIsHost && page.previousCursor === null && page.messages.length <= SHORT_ROOM_MAX && reply !== undefined) {
      return { chatId: room.id, reply: reply.id };
    }
  }
  throw new Error("The corpus has no hosted room with a character reply");
}

for (const { who, viewerIsHost } of [
  { who: "a host", viewerIsHost: true },
  { who: "a joined member", viewerIsHost: false },
]) {
  test(`${who} is ${viewerIsHost ? "" : "not "}offered the wire trace on a character reply`, async ({ mount, page, corpusMedia }) => {
    await using root = await createCorpusHarness();
    const { chatId, reply } = await hostedReply(root);
    const caller = await root.internalCallerFor(root.ownerId);
    const served = serveCorpusProcedures(caller, PROCEDURES);
    await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
    // The room is the same; only the viewer's standing in it differs, which is what the menu's own gate reads.
    await routeTrpc(page, {
      ...served,
      "chat.getChat": (input) => {
        const hold = trpcHold<"chat.getChat">();
        caller.chat.getChat(input).then(
          (detail) => hold.release(chatDetailSchema.parse({ ...JSON.parse(JSON.stringify(detail)), viewerIsHost })),
          () => hold.release(trpcError()),
        );
        return hold;
      },
    });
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
