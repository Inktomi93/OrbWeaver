// @subject packages/client/src/features/notifications/hooks/use-inbox-stream.ts
// Entry: the registered notifications bell mounted over the CT runtime, with the multiplexed socket stubbed to deliver two
// notifications frames. Layer: CT, because the subject is what the browser raises for a frame the server flagged; the server's
// decision to flag is the stream suite's. Red: the hook toasting every frame (the unflagged row also toasts), toasting none
// (the flagged row does not), or titling the toast with anything but the sentence the inbox row prints for that row.
import { ID_PREFIX } from "@orb/kit/ids";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { absenceWindow, noticeToast, routeOrbSocket, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { rowCopy } from "#client/features/notifications/lib/notification-row-copy.ts";
import type { NotificationToastStory } from "./_ct-stories.tsx";

const UNFLAGGED_TOAST_WINDOW_MS = 1000;
const STORY = "tests/client/features/notifications/_ct-stories/NotificationToastStory";
const INBOX_PROCEDURES = ["notifications.list", "notifications.markAllRead", "notifications.dismiss", "plugin.list"] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
};

test("a frame flagged toast raises one toast titled as its inbox row, and an unflagged frame raises none", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const handle = (await root.principalFor(root.ownerId)).handle;
  const chatId = root.idSource.typeId(ID_PREFIX.chat);
  const flagged = await root.services.notifications.record({ event: { type: "kicked", recipientUserId: root.ownerId, chatId } });
  const unflagged = await root.services.notifications.record({
    event: { type: "handoff-accepted", recipientUserId: root.ownerId, chatId, newHostHandle: handle },
  });
  await routeTrpc(page, { ...serveCorpusProcedures(caller, INBOX_PROCEDURES), ...STREAM_ROUTES });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "notifications" }],
    frames: [
      { channel: "notifications", seq: flagged.seq, event: flagged, toast: true },
      { channel: "notifications", seq: unflagged.seq, event: unflagged, toast: false },
    ],
  });
  await mount<typeof NotificationToastStory>(STORY, {});
  await socket.served();

  await expect(noticeToast(page, { title: rowCopy(flagged.payload, undefined) })).toHaveCount(1);
  // The unflagged frame follows the flagged one, so a toast raised for it renders a beat later: the absence holds a window,
  // then counts every toast root, because a toast stacked behind a newer one is hidden from a role query.
  await absenceWindow(page, UNFLAGGED_TOAST_WINDOW_MS);
  await expect(page.locator('[data-slot="toast-root"]')).toHaveCount(1);
});
