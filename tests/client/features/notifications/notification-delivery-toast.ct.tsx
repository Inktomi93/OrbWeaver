// @subject packages/client/src/features/notifications/hooks/use-inbox-stream.ts
// Entry: the registered notifications bell and the inbox room mounted over the CT runtime, with the multiplexed socket stubbed to
// deliver notifications frames. Layer: CT, because the subject is what the browser raises for a frame the server flagged; the
// server's decision to flag is the stream suite's. Red: the hook toasting every frame (the unflagged row also toasts), toasting none
// (the flagged row does not), titling the toast with anything but the sentence the inbox row prints for that row, a plugin-disabled
// toast that omits the plugin's name, or an automation notice whose text is the title instead of the description.
import { ID_PREFIX } from "@orb/kit/ids";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { absenceWindow, noticeToast, routeOrbSocket, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { rowCopy } from "#client/features/notifications/lib/notification-row-copy.ts";
import { AUTOMATION_NOTICE_TITLE } from "#client/features/notifications/lib/notifications-copy.ts";
import type { NotificationToastStory } from "./_ct-stories.tsx";

const UNFLAGGED_TOAST_WINDOW_MS = 1000;
const NOTICE_TEXT = "The nightly summary finished.";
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

  await expect(noticeToast(page, { title: rowCopy(flagged.payload) })).toHaveCount(1);
  // The unflagged frame follows the flagged one, so a toast raised for it renders a beat later: the absence holds a window,
  // then counts every toast root, because a toast stacked behind a newer one is hidden from a role query.
  await absenceWindow(page, UNFLAGGED_TOAST_WINDOW_MS);
  await expect(page.locator('[data-slot="toast-root"]')).toHaveCount(1);
});

test("a plugin-disabled toast names the plugin the way its inbox row does, and an automation notice puts its text in the description", async ({
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const pluginName = "Oracle Deck";
  const disabled = await root.services.notifications.record({
    event: { type: "plugin-disabled", recipientUserId: root.ownerId, pluginId: root.idSource.typeId(ID_PREFIX.plugin), pluginName },
  });
  const notice = await root.services.notifications.record({
    event: {
      type: "automation-notice",
      recipientUserId: root.ownerId,
      chatId: null,
      message: NOTICE_TEXT,
      source: { kind: "rule", ruleId: root.idSource.typeId(ID_PREFIX.automationRule) },
    },
  });
  await routeTrpc(page, { ...serveCorpusProcedures(caller, INBOX_PROCEDURES), ...STREAM_ROUTES });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "notifications" }],
    frames: [
      { channel: "notifications", seq: disabled.seq, event: disabled, toast: true },
      { channel: "notifications", seq: notice.seq, event: notice, toast: true },
    ],
  });
  await mount<typeof NotificationToastStory>(STORY, {});
  await socket.served();

  await expect(noticeToast(page, { title: rowCopy(disabled.payload) })).toHaveCount(1);
  await expect(page.locator('[data-slot="toast-title"]').filter({ hasText: pluginName })).toHaveCount(1);
  await expect(noticeToast(page, { title: AUTOMATION_NOTICE_TITLE, description: NOTICE_TEXT })).toHaveCount(1);
});
