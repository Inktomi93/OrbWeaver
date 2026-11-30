// @subject packages/client/src/data/invalidation-user.ts
// Entry: the production delivery section beside the registered bell over the CT runtime, the corpus root's own settings and inbox
// verbs answering both, and the root's own `settingsChanged` event carried to the page over the scripted socket. Layer: CT, because
// the subject is what the open bell shows once a pick changes what the inbox withholds; the withholding is the server's, which the
// corpus root runs. Red: the settings-change invalidation leaving the inbox read out, so the bell keeps counting a row its owner muted.
import { ID_PREFIX } from "@orb/kit/ids";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { routeAuthConfig, routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { DELIVERY_ITEMS, deliveryKindLabel } from "#client/features/notifications/lib/notification-delivery-model.ts";
import { NOTIFICATIONS_BELL_NAME, notificationsBellLabel } from "#client/features/notifications/lib/notifications-copy.ts";
import { forwardUserEvent } from "../../components/_forward-user-event.ts";
import type { NotificationDeliveryInboxStory } from "./_ct-stories.tsx";

const STORY = "tests/client/features/notifications/_ct-stories/NotificationDeliveryInboxStory";
const PROCEDURES = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "notifications.list",
  "notifications.markAllRead",
  "notifications.dismiss",
  "plugin.list",
  "settings.getUserSettings",
  "settings.updateUserSettingsSection",
] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
};

test("muting a kind takes its unread row off the open bell without a reload", async ({ corpus, mount, page }) => {
  await using cleanup = new AsyncDisposableStack();
  const root = cleanup.use(await createCorpusHarness());
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.notifications.markAllRead();
  await root.services.notifications.record({ event: { type: "kicked", recipientUserId: root.ownerId, chatId: root.idSource.typeId(ID_PREFIX.chat) } });
  await routeAuthConfig(page, { ...corpus.auth.signedInConfig, multiHumanCapable: true });
  await routeTrpc(page, { ...serveCorpusProcedures(caller, PROCEDURES), ...STREAM_ROUTES });
  await forwardUserEvent(page, root, "settingsChanged", cleanup);
  await mount<typeof NotificationDeliveryInboxStory>(STORY, {});
  const bell = page.getByRole("button", { name: notificationsBellLabel(1, false), exact: true });
  await expect(bell).toBeVisible();

  const muted = DELIVERY_ITEMS.find((item) => item.value === "mute");
  if (muted === undefined) {
    throw new Error("The delivery options omit muting");
  }
  await page.getByRole("combobox", { name: deliveryKindLabel("kicked"), exact: true }).click();
  await page.getByRole("option", { name: muted.label, exact: true }).click();

  await expect(page.getByRole("button", { name: NOTIFICATIONS_BELL_NAME, exact: true })).toBeVisible();
  await expect(bell).toHaveCount(0);
});
