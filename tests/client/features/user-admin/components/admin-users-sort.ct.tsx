// @subject packages/client/src/features/user-admin/components/admin-users-section.tsx
// The Users list orders its accounts by the Sort by pick: handle, role rank (owner, then admins, then users), disabled accounts
// first, or creation. The production section runs over a server root, so the rows are the ones admin.listUsers returns.
import { brandedId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import type { AdminUserSort } from "#client/features/user-admin/lib/user-admin-names.ts";
import { ADMIN_USER_SORT_LABELS, ADMIN_USERS_SORT_NAME } from "#client/features/user-admin/lib/user-admin-names.ts";
import type { AdminUsersStory } from "./_admin-users-stories.tsx";

const STORY = "tests/client/features/user-admin/components/_admin-users-stories/AdminUsersStory";
const ROW_TITLE = '[data-slot="list-row-root"] [data-slot="list-row-title"]';
const handleSchema = brandedId("Handle");

async function pickSort(page: Page, sort: AdminUserSort): Promise<void> {
  const field = page.getByRole("combobox", { name: ADMIN_USERS_SORT_NAME, exact: true });
  await field.click();
  await page.getByRole("option", { name: ADMIN_USER_SORT_LABELS[sort], exact: true }).click();
  await expect(field).toContainText(ADMIN_USER_SORT_LABELS[sort]);
}

test("the Sort by pick orders the accounts by handle, by role rank and with disabled accounts first", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const owner = (await caller.sessions.me()).handle;
  // Created out of handle order and out of role order, so each pick moves rows the others leave alone.
  const mid = handleSchema.parse("mid-member");
  const zed = handleSchema.parse("zed-member");
  const ann = handleSchema.parse("ann-member");
  await caller.admin.createUser({ handle: mid, password: "mid-member-password" });
  const zedRow = await caller.admin.createUser({ handle: zed, password: "zed-member-password", role: "admin" });
  const annRow = await caller.admin.createUser({ handle: ann, password: "ann-member-password" });
  await caller.admin.setEnabled({ userId: annRow.id, enabled: false });
  await routeTrpc(page, serveCorpusProcedures(caller, ["sessions.me", "settings.getUserSettings", "admin.listUsers"]));
  await mount<typeof AdminUsersStory>(STORY, {});

  const titles = page.locator(ROW_TITLE);
  // The owner's handle is the harness's own, so the handle-order picks are read over the members alone.
  const members = titles.filter({ hasText: "-member" });
  await expect(titles).toHaveText([owner, mid, zed, ann]);

  await pickSort(page, "account");
  await expect(members).toHaveText([ann, mid, zed]);

  await pickSort(page, "role");
  // The owner outranks the admin, who outranks the two users; the users keep handle order between them.
  expect(zedRow.role).toBe("admin");
  await expect(titles).toHaveText([owner, zed, ann, mid]);

  await pickSort(page, "disabled");
  await expect(titles.first()).toHaveText(ann);
  await expect(members).toHaveText([ann, mid, zed]);

  await pickSort(page, "created");
  await expect(titles).toHaveText([owner, mid, zed, ann]);
});
