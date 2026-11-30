// @subject packages/client/src/features/user-admin/components/share-card.tsx
// The Share card's notice for a relay that came back up under another address names the address friends hold that no longer works, beside the new
// link, so the owner can tell which of the links they sent out is dead. Production entry: the Multi-user admin section's Share card over a composed
// server; the relay is the one external edge, so the status read answers the relay's two links in turn. Layer: Playwright CT. Red: a notice that says
// the link changed and never says which link, or one that shows the new link as the old one.

import type { ShareStatus } from "@orb/contracts/identity";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { claimShareOwner, createServerHarness } from "@orb/testkit/node/composed";
import type { AdminResetNamesStory } from "./_admin-action-groups-stories.tsx";

const STORY = "tests/client/features/user-admin/components/_admin-action-groups-stories/AdminResetNamesStory";
const FIRST_LINK = "https://first-link.trycloudflare.com";
const SECOND_LINK = "https://second-link.trycloudflare.com";
const CARD_READS = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "settings.getAppSettingsWithOverrides",
  "settings.listGlobalSettings",
  "admin.listUsers",
  "connection.adminProviders",
  "share.signInMode",
] as const;

// The card polls a live relay every few seconds; the second link shows on the first poll.
const POLL_WINDOW_MS = 15_000;

test.use({ viewport: { width: 1280, height: 900 } });

test("a relay that comes back up under another link says which link stopped working", async ({ page, mount }) => {
  await using harness = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
    bindHost: "0.0.0.0",
    allowPublicBind: true,
  });
  await claimShareOwner(harness);
  const caller = await harness.internalCallerFor(harness.ownerId);
  const idle = await caller.share.status();
  const relayUp = (url: string): ShareStatus => ({ ...idle, relay: { state: "up", relay: "quick", url } });
  let reads = 0;
  await page.route("**/api/auth/config", async (route) => {
    const response = await harness.http.request("/api/auth/config");
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  // The first read finds the relay up at its first link; every poll after it finds the relay up at the second.
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, [...CARD_READS, "chat.listChats"]),
    "share.status": (): ShareStatus => {
      reads += 1;
      return relayUp(reads === 1 ? FIRST_LINK : SECOND_LINK);
    },
  });
  await mount<typeof AdminResetNamesStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });

  const notice = page.locator('[data-share-notice="link-changed"]');
  await expect(page.locator(`[data-share-url="${FIRST_LINK}"]`)).toHaveCount(1);
  // The positive control: the card first shows the first link with no notice, so the notice below is the change and not the first sight of a link.
  await expect(notice).toHaveCount(0);
  await expect(page.locator(`[data-share-url="${SECOND_LINK}"]`)).toHaveCount(1, { timeout: POLL_WINDOW_MS });
  await expect(notice.locator("[data-share-old-url]")).toHaveAttribute("data-share-old-url", FIRST_LINK);
  await expect(notice.locator("[data-share-old-url]")).toHaveText(FIRST_LINK);
});
