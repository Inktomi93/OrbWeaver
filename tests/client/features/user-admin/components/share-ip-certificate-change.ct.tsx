// @subject packages/client/src/features/user-admin/components/share-ip-certificate.tsx
// An active IP certificate offers a change of address, prefilled with the address and ports it covers, so the owner moves it without turning https
// off and typing the order again. Production entry: the Multi-user admin section's Share card over a composed server; the certificate authority is the
// one external edge, so the status read answers an active certificate. Layer: Playwright CT. Red: an active certificate that offers only Turn off.

import type { IpCertificateStatus, ShareStatus } from "@orb/contracts/identity";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { FROZEN_AT_MS } from "@orb/testkit/iso";
import { claimShareOwner, createServerHarness } from "@orb/testkit/node/composed";
import type { AdminResetNamesStory } from "./_admin-action-groups-stories.tsx";

const STORY = "tests/client/features/user-admin/components/_admin-action-groups-stories/AdminResetNamesStory";
const SETTING = { address: "81.2.69.160", httpsPort: 8443, challengePort: 8080 } as const;
const RENEWS_IN_MS = 3_600_000;
const CARD_READS = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "settings.getAppSettingsWithOverrides",
  "settings.listGlobalSettings",
  "admin.listUsers",
  "connection.adminProviders",
  "share.signInMode",
] as const;

test.use({ viewport: { width: 1280, height: 900 } });

test("an active certificate offers a change of address prefilled with what it covers", async ({ page, mount }) => {
  await using harness = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
    bindHost: "0.0.0.0",
    allowPublicBind: true,
  });
  await claimShareOwner(harness);
  const caller = await harness.internalCallerFor(harness.ownerId);
  const idle = await caller.share.status();
  const active: IpCertificateStatus = {
    state: "active",
    setting: SETTING,
    url: `https://${SETTING.address}:${String(SETTING.httpsPort)}`,
    notAfter: FROZEN_AT_MS + RENEWS_IN_MS,
    renewAt: FROZEN_AT_MS,
    renewalFailure: null,
  };
  await page.route("**/api/auth/config", async (route) => {
    const response = await harness.http.request("/api/auth/config");
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, CARD_READS),
    "share.status": (): ShareStatus => ({ ...idle, certificate: active }),
  });
  await mount<typeof AdminResetNamesStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });

  const block = page.locator('[data-ip-certificate-state="active"]');
  await expect(block.locator("[data-ip-certificate-url]")).toHaveCount(1);
  const change = block.locator('[data-ip-certificate-offer="change"]');
  await expect(change).toHaveCount(1);
  await expect(change.locator('input[name="address"]')).toHaveValue(SETTING.address);
  await expect(change.locator('input[name="httpsPort"][inputmode="numeric"]')).toHaveValue(String(SETTING.httpsPort));
  await expect(change.locator('input[name="challengePort"][inputmode="numeric"]')).toHaveValue(String(SETTING.challengePort));
});
