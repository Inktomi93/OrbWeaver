// @subject packages/client/src/features/notifications/hooks/use-named-payload.ts
// Entry: the registered bell over the CT runtime, the corpus root's own inbox verbs answering, and a plugin list the page reads for the
// plugin each row is about. Layer: CT, because the subject is the sentence a stored row prints and the name its Open Plugins door
// carries. Red: the row ignoring the name the server stored (the list's name wins over the payload), or a row stored before the
// server wrote the name losing it (it reads "A plugin" and the door loses the plugin's name).
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { makePluginRow } from "@orb/testkit/node/helpers";
import { NOTIFICATIONS_BELL_NAME, openPluginsName } from "#client/features/notifications/lib/notifications-copy.ts";
import type { NotificationInboxStory } from "./_ct-stories.tsx";

const STORY = "tests/client/features/notifications/_ct-stories/NotificationInboxStory";
const INBOX_PROCEDURES = ["notifications.list", "notifications.markAllRead", "notifications.dismiss"] as const;
const ROW = '[data-slot="inbox-row"]';
const STORED_NAME = "Name the server stored";
const LISTED_NAME = "Name the plugin list holds";
const LEGACY_LISTED_NAME = "Observatory Keeper";

test("a plugin-disabled row prints the name its payload carries, and a row stored without one reads the plugin list", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.notifications.markAllRead();
  const named = makePluginRow({ name: LISTED_NAME });
  const legacy = makePluginRow({ name: LEGACY_LISTED_NAME });
  await root.services.notifications.record({
    event: { type: "plugin-disabled", recipientUserId: root.ownerId, pluginId: named.id, pluginName: STORED_NAME },
  });
  await root.services.notifications.record({ event: { type: "plugin-disabled", recipientUserId: root.ownerId, pluginId: legacy.id } });
  await routeTrpc(page, { ...serveCorpusProcedures(caller, INBOX_PROCEDURES), "plugin.list": () => [named, legacy] });
  await mount<typeof NotificationInboxStory>(STORY, {});
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(NOTIFICATIONS_BELL_NAME)}`, "u") }).click();

  const storedRow = page.locator(ROW).filter({ hasText: STORED_NAME });
  const legacyRow = page.locator(ROW).filter({ hasText: LEGACY_LISTED_NAME });
  await expect(storedRow).toHaveCount(1);
  await expect(storedRow.getByRole("button", { name: openPluginsName(STORED_NAME), exact: true })).toHaveCount(1);
  await expect(legacyRow).toHaveCount(1);
  await expect(legacyRow.getByRole("button", { name: openPluginsName(LEGACY_LISTED_NAME), exact: true })).toHaveCount(1);
});
