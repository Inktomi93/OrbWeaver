// @subject packages/client/src/features/notifications/components/notifications-room.tsx
// Entry: the production shell on a phone with the You sheet closed, the inbox room mounted beside it as the app root mounts it, the
// corpus root's own inbox verbs answering, and a flagged notifications frame delivered over the scripted socket. Layer: CT, because
// the subject is what a phone shows while the only bell sits inside a closed sheet, and where the toast's action takes the reader.
// Red: the room attached by the bell (no bell exists with the sheet closed, so no toast and no unread mark), a toast action that
// does nothing on a phone, or one that opens the sheet without landing on the inbox.
import { BUDDY_HATCH_PROMPT_NEVER } from "@orb/contracts/settings";
import { ID_PREFIX } from "@orb/kit/ids";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { createShellAmbientReads, noticeToast, routeOrbSocket, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { rowCopy } from "#client/features/notifications/lib/notification-row-copy.ts";
import { NOTIFICATIONS_BELL_NAME, OPEN_INBOX_LABEL } from "#client/features/notifications/lib/notifications-copy.ts";
import type { AppRootStory } from "./_ct-stories.tsx";

const STORY = "tests/client/features/notifications/_ct-stories/AppRootStory";
const INBOX_PROCEDURES = ["notifications.list", "notifications.markAllRead", "notifications.dismiss"] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
};

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a flagged arrival toasts and marks the You tab with the sheet closed, and the toast's action opens the sheet on the inbox", async ({
    corpus,
    mount,
    page,
  }) => {
    await using root = await createCorpusHarness();
    const caller = await root.internalCallerFor(root.ownerId);
    await caller.notifications.markAllRead();
    // This journey is the inbox's, so the owner has already silenced the buddy's hatch prompt.
    await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { hatchPrompt: BUDDY_HATCH_PROMPT_NEVER } });
    const viewer = await caller.sessions.me();
    const arrival = await root.services.notifications.record({
      event: { type: "kicked", recipientUserId: root.ownerId, chatId: root.idSource.typeId(ID_PREFIX.chat) },
    });
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, viewer.userId),
      ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...INBOX_PROCEDURES]),
      ...STREAM_ROUTES,
    });
    const socket = await routeOrbSocket(page, {
      awaitRooms: [{ channel: "notifications" }],
      frames: [{ channel: "notifications", seq: arrival.seq, event: arrival, toast: true }],
    });
    await mount<typeof AppRootStory>(STORY, {});
    await socket.served();

    const toast = noticeToast(page, { title: rowCopy(arrival.payload) });
    await expect(toast).toHaveCount(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const waiting = (await caller.notifications.list({})).items.filter((item) => item.readAt === null || item.actionable).length;
    await expect(page.getByRole("status").filter({ hasText: `${NOTIFICATIONS_BELL_NAME}: ${String(waiting)} waiting` })).toHaveCount(1);

    await toast.getByRole("button", { name: OPEN_INBOX_LABEL, exact: true }).click();

    const inbox = page.getByRole("dialog").getByRole("group", { name: NOTIFICATIONS_BELL_NAME });
    await expect(inbox).toBeFocused();
    await expect(inbox.getByText(rowCopy(arrival.payload), { exact: true })).toBeVisible();
  });
});
