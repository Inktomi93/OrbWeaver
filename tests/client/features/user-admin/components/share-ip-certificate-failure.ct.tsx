// Each way a certificate order fails (the authority cannot reach the challenge port, the authority refuses, the https
// port will not open) or a served certificate runs out leaves the Share card in `failed` with its own guidance, and the line announced as the alert is that
// guidance, never the server's raw diagnostic (which stays on the card as secondary details). Production entry: the
// Multi-user admin section's Share card over a composed server whose fake authority, occupied port and frozen clock produce each failure
// for real. Layer: Playwright CT. Each code's guidance is read against its own fixed words, not against the function that writes it, so a
// code that shows another code's guidance fails. Red: announcing the failure's message in the alert, a guidance that points above, or two codes' guidance swapped.
import { createServer } from "node:net";
import type { IpCertificateFailureCode } from "@orb/contracts/identity";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, ipCertificateSettingSchema } from "@orb/contracts/identity";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createControlledTimers, createFrozenClock, FROZEN_AT_MS } from "@orb/testkit/iso";
import { claimShareOwner, createServerHarness } from "@orb/testkit/node/composed";
import { freeLoopbackPort, startFakeAcme } from "@orb/testkit/node/helpers";
import type { AdminResetNamesStory } from "./_admin-action-groups-stories.tsx";

const STORY = "tests/client/features/user-admin/components/_admin-action-groups-stories/AdminResetNamesStory";
const ADDRESS = "81.2.69.160";
const TOKEN = "ct_ip_certificate_token";
const NOT_AFTER = FROZEN_AT_MS + 160 * 3_600_000;
const PROVOKED = ["validation_failed", "issuance_failed", "listener_failed"] as const satisfies readonly IpCertificateFailureCode[];
const CARD_READS = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "settings.getAppSettingsWithOverrides",
  "settings.listGlobalSettings",
  "admin.listUsers",
  "connection.adminProviders",
  "share.status",
  "share.signInMode",
] as const;

/** What each failure tells the person, as fixed fragments: the port the fix names is the one this case configured. */
function guidanceFragments(code: IpCertificateFailureCode, ports: { readonly challengePort: number; readonly httpsPort: number }): readonly string[] {
  switch (code) {
    case "validation_failed":
      return ["could not reach this server on port 80", `forward port 80 to port ${String(ports.challengePort)}`];
    case "issuance_failed":
      return ["did not issue the certificate", "Wait a few minutes, then try again"];
    case "listener_failed":
      return [`could not open https port ${String(ports.httpsPort)}`, "Pick a free port below"];
    case "expired":
      return ["ran out because every renewal failed", "Check the port forwarding below"];
    default:
      throw new Error("Unreachable IP certificate failure code", { cause: code satisfies never });
  }
}

test.use({ viewport: { width: 1280, height: 900 } });

for (const code of PROVOKED) {
  test(`a ${code} certificate order leaves the Share card with that failure's own guidance`, async ({ page, mount }) => {
    await using owners = new AsyncDisposableStack();
    const challengePort = await freeLoopbackPort();
    // The authority fetches the challenge from the port it is told; the card's order names another, so the check cannot land.
    const authority = await startFakeAcme({
      challengePort: code === "validation_failed" ? await freeLoopbackPort() : challengePort,
      token: TOKEN,
      notBefore: FROZEN_AT_MS,
      notAfter: NOT_AFTER,
      ...(code === "issuance_failed"
        ? { refuseOrder: { type: "urn:ietf:params:acme:error:rejectedIdentifier", detail: "the authority refused this address" } }
        : {}),
    });
    owners.defer(authority.close);
    const harness = owners.use(
      await createServerHarness({
        env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
        bindHost: "0.0.0.0",
        allowPublicBind: true,
        share: { acme: { directoryUrl: authority.directoryUrl, polling: { attempts: 2, minMs: 1, maxMs: 2 } } },
      }),
    );
    await claimShareOwner(harness);
    const caller = await harness.internalCallerFor(harness.ownerId);
    const httpsPort = await freeLoopbackPort();
    if (code === "listener_failed") {
      const occupant = createServer();
      await new Promise<void>((resolve) => occupant.listen(httpsPort, "0.0.0.0", resolve));
      owners.defer(() => new Promise<void>((resolve) => occupant.close(() => resolve())));
    }
    await caller.share.enableIpCertificate(ipCertificateSettingSchema.parse({ address: ADDRESS, challengePort, httpsPort }));
    await harness.settleSharing();
    // The server's own status says which failure this is; the card is read against it.
    const { certificate } = await caller.share.status();
    if (certificate.state !== "failed") {
      throw new Error(`The order was expected to fail with ${code}, not leave the card ${certificate.state}`);
    }
    expect(certificate.failure.code).toBe(code);

    await page.route("**/api/auth/config", async (route) => {
      const response = await harness.http.request("/api/auth/config");
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    });
    await routeTrpc(page, serveCorpusProcedures(caller, CARD_READS));
    await mount<typeof AdminResetNamesStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });
    const failed = page.locator(`[data-ip-certificate-failure="${code}"]`);
    await expect(failed).toHaveCount(1);
    const ports = { challengePort, httpsPort };
    // The alert is what a screen reader hears: the fix, not the socket error.
    for (const fragment of guidanceFragments(code, ports)) {
      await expect(failed.getByRole("alert")).toContainText(fragment);
    }
    await expect(failed.getByRole("alert")).not.toContainText(certificate.failure.message);
    await expect(failed.getByText(certificate.failure.message, { exact: false })).toBeVisible();
    // The port fields render below the failure, so the guidance never sends the person above it.
    await expect(failed.getByRole("alert")).not.toContainText("above");
    for (const other of PROVOKED.filter((candidate) => candidate !== code)) {
      for (const fragment of guidanceFragments(other, ports).filter((candidate) => !guidanceFragments(code, ports).includes(candidate))) {
        await expect(page.getByText(fragment, { exact: false })).toHaveCount(0);
      }
    }
  });
}

test("a certificate that ran out because every renewal failed leaves the Share card with the expired guidance", async ({ page, mount }) => {
  await using owners = new AsyncDisposableStack();
  const clock = createFrozenClock();
  // biome-ignore lint/nursery/useDisposables: the harness takes this scheduler over and disposes it with the server root.
  const baseTimers = createControlledTimers(clock);
  const pending = new Set<{ readonly fire: () => void; readonly cancel: () => void }>();
  const timers = {
    ...baseTimers,
    timeoutUnref: (callback: () => void, ms: number): (() => void) => {
      const cancel = baseTimers.timeoutUnref(callback, ms);
      const entry = { fire: callback, cancel };
      pending.add(entry);
      return (): void => {
        pending.delete(entry);
        cancel();
      };
    },
  };
  const challengePort = await freeLoopbackPort();
  const httpsPort = await freeLoopbackPort();
  const authority = await startFakeAcme({ challengePort, token: TOKEN, notBefore: FROZEN_AT_MS, notAfter: NOT_AFTER });
  owners.defer(authority.close);
  const harness = owners.use(
    await createServerHarness({
      env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
      bindHost: "0.0.0.0",
      allowPublicBind: true,
      clock,
      timers,
      share: { acme: { directoryUrl: authority.directoryUrl, polling: { attempts: 2, minMs: 1, maxMs: 2 } } },
    }),
  );
  await claimShareOwner(harness);
  const caller = await harness.internalCallerFor(harness.ownerId);
  await caller.share.enableIpCertificate(ipCertificateSettingSchema.parse({ address: ADDRESS, challengePort, httpsPort }));
  await harness.settleSharing();
  expect((await caller.share.status()).certificate).toMatchObject({ state: "active" });
  // Every renewal is refused from here, and the clock reaches the day the served certificate ends.
  authority.refuseOrders({ type: "urn:ietf:params:acme:error:rejectedIdentifier", detail: "the authority refuses every renewal" });
  clock.advance(NOT_AFTER - clock.now());
  for (const entry of [...pending]) {
    entry.cancel();
    entry.fire();
  }
  await harness.settleSharing();
  const { certificate } = await caller.share.status();
  if (certificate.state !== "failed") {
    throw new Error(`The certificate was expected to expire, not leave the card ${certificate.state}`);
  }
  expect(certificate.failure.code).toBe("expired");

  await page.route("**/api/auth/config", async (route) => {
    const response = await harness.http.request("/api/auth/config");
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await routeTrpc(page, serveCorpusProcedures(caller, CARD_READS));
  await mount<typeof AdminResetNamesStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });
  const failed = page.locator('[data-ip-certificate-failure="expired"]');
  await expect(failed).toHaveCount(1);
  for (const fragment of guidanceFragments("expired", { challengePort, httpsPort })) {
    await expect(failed.getByRole("alert")).toContainText(fragment);
  }
  await expect(failed.getByRole("alert")).not.toContainText(certificate.failure.message);
});
