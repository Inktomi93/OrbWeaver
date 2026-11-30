// @subject packages/client/src/features/user-admin/components/admin-user-sessions-dialog.tsx
// @subject packages/client/src/features/user-admin/components/share-card.tsx
// An admin's revoke of live sessions says how many it ended: the sessions dialog's Revoke all for one account, and the Share card's
// Sign everyone out across every other account. Entry: the Users list's sessions dialog and the Multi-user Share card over a composed
// server holding real sessions. Layer: Playwright CT. Red: the revoke mutation discarding its result, so the dialog and the card
// confirm nothing or the wrong number.
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { brandedId } from "@orb/kit/ids";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { claimShareOwner, createServerHarness } from "@orb/testkit/node/composed";
import { userActionsName } from "#client/features/user-admin/lib/admin-model.ts";
import { ADMIN_SESSIONS_NAME, SESSIONS_REVOKE_ALL_VERB, SIGN_EVERYONE_OUT_NAME, sessionsEndedText } from "#client/features/user-admin/lib/user-admin-names.ts";
import type { AdminResetNamesStory } from "./_admin-action-groups-stories.tsx";
import type { AdminUsersStory } from "./_admin-users-stories.tsx";

const USERS_STORY = "tests/client/features/user-admin/components/_admin-users-stories/AdminUsersStory";
const SHARE_STORY = "tests/client/features/user-admin/components/_admin-action-groups-stories/AdminResetNamesStory";
const SESSIONS_PER_MEMBER = 2;

test("Revoke all in an account's sessions dialog says how many sessions it signed out", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const handle = brandedId("Handle").parse("count-member");
  const member = await caller.admin.createUser({ handle, password: "count-member-password" });
  for (let device = 0; device < SESSIONS_PER_MEMBER; device += 1) {
    await root.app.sessions.create({ userId: member.id, userAgent: `ct-device-${String(device)}` });
  }
  await routeTrpc(
    page,
    serveCorpusProcedures(caller, [
      ...SETTINGS_VIEWER_PROCEDURES,
      "settings.getUserSettings",
      "admin.listUsers",
      "admin.listSessions",
      "admin.revokeUserSessions",
    ]),
  );
  await mount<typeof AdminUsersStory>(USERS_STORY, {});

  await page.getByRole("button", { name: userActionsName(handle), exact: true }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: ADMIN_SESSIONS_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: SESSIONS_REVOKE_ALL_VERB, exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: SESSIONS_REVOKE_ALL_VERB, exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText(sessionsEndedText(SESSIONS_PER_MEMBER));
});

test.describe("the Share card", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("Sign everyone out says how many sessions it signed out across every other account", async ({ mount, page }) => {
    await using root = await createServerHarness({
      env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
      bindHost: "0.0.0.0",
      allowPublicBind: true,
      startJobs: false,
    });
    await claimShareOwner(root);
    const caller = await root.internalCallerFor(root.ownerId);
    const members = ["count-one", "count-two"];
    for (const name of members) {
      const member = await caller.admin.createUser({ handle: brandedId("Handle").parse(name), password: `${name}-password` });
      for (let device = 0; device < SESSIONS_PER_MEMBER; device += 1) {
        await root.app.sessions.create({ userId: member.id, userAgent: `${name}-device-${String(device)}` });
      }
    }
    await page.route("**/api/auth/config", async (route) => {
      const response = await root.http.request("/api/auth/config");
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    });
    await routeTrpc(
      page,
      serveCorpusProcedures(caller, [
        ...SETTINGS_VIEWER_PROCEDURES,
        "settings.getUserSettings",
        "settings.getAppSettingsWithOverrides",
        "settings.listGlobalSettings",
        "admin.listUsers",
        "connection.adminProviders",
        "share.status",
        "share.signInMode",
        "admin.revokeUserSessions",
      ]),
    );
    await mount<typeof AdminResetNamesStory>(SHARE_STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });

    await page.getByRole("button", { name: SIGN_EVERYONE_OUT_NAME, exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: SIGN_EVERYONE_OUT_NAME, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: sessionsEndedText(members.length * SESSIONS_PER_MEMBER) })).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });
});
