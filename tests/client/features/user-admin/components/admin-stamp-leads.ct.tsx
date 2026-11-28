// @subject packages/client/src/features/user-admin/components/admin-user-row.tsx
// @subject packages/client/src/features/user-admin/components/admin-global-settings-section.tsx
// The Admin pane's rows open their stamps with a lower-case lead, as every other lead-word stamp does: an account row says when the
// account was created, a global setting row when it was last updated. Both sections are the production ones over a server root.

import { testId } from "@orb/client/lib";
import { brandedId } from "@orb/kit/ids";
import { createTimeLib, UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { CREATED_STAMP_LEAD, UPDATED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { AdminGlobalSettingsStory } from "./_admin-global-settings-stories.tsx";
import type { AdminUsersStory } from "./_admin-users-stories.tsx";

const USERS_STORY = "tests/client/features/user-admin/components/_admin-users-stories/AdminUsersStory";
const SETTINGS_STORY = "tests/client/features/user-admin/components/_admin-global-settings-stories/AdminGlobalSettingsStory";
const MEMBER = brandedId("Handle").parse("stamped-member");
const SETTING_KEY = "application:ct-stamped";

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test("an account row says when the account was created, led by the lower-case stamp lead", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const member = await caller.admin.createUser({ handle: MEMBER, password: "stamped-member-password" });
  await routeTrpc(page, serveCorpusProcedures(caller, ["sessions.me", "settings.getUserSettings", "admin.listUsers", "admin.listSessions"]));
  await mount<typeof AdminUsersStory>(USERS_STORY, {});

  const row = page.locator('[data-slot="list-row-root"]').filter({ hasText: MEMBER });
  await expect(row.locator('[data-slot="list-row-subtitle"]')).toHaveText(`${CREATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(member.createdAt)}`);
});

test("a global setting row says when it was last updated, led by the lower-case stamp lead", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  await root.services.settings.setGlobalSetting(SETTING_KEY, { marker: "kept" });
  const caller = await root.internalCallerFor(root.ownerId);
  await routeTrpc(page, serveCorpusProcedures(caller, ["sessions.me", "settings.listGlobalSettings"]));
  await mount<typeof AdminGlobalSettingsStory>(SETTINGS_STORY, {});

  const stored = (await caller.settings.listGlobalSettings()).rows.find((row) => row.key === SETTING_KEY);
  if (stored === undefined) {
    throw new Error("The stored setting is not listed");
  }
  const section = page.getByTestId(testId("adminGlobalSettingsSection"));
  await expect(section.getByText(`${UPDATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(stored.updatedAt)}`, { exact: false })).toBeVisible();
});
