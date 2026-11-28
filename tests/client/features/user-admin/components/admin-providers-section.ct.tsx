// The Admin Providers section over a real root: each admin row names the admin who added it and its use, an added row
// names the admin who added it, an edit keeps the endpoint fields fixed and the author unchanged, and a refused add is
// said inline in the open dialog with the values kept, including an id a removed row's users still hold a key under.
// @subject packages/client/src/features/user-admin/components/admin-providers-section.tsx

import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRow } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import {
  ADMIN_ADD_PROVIDER_NAME,
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDER_AUTH_NAME,
  ADMIN_PROVIDER_ID_NAME,
  ADMIN_PROVIDER_LABEL_NAME,
  ADMIN_PROVIDER_REFUSAL_TEXT,
  ADMIN_PROVIDERS_EMPTY,
  adminProviderActionsName,
  adminProviderOriginText,
  adminProviderSubmitLabel,
  adminProviderUseText,
} from "#client/features/user-admin/lib/user-admin-names.ts";
import type { AdminProvidersStory } from "./_admin-providers-stories.tsx";

const STORY = "tests/client/features/user-admin/components/_admin-providers-stories/AdminProvidersStory";
const PROCEDURES = [
  "admin.listUsers",
  "connection.adminProviders",
  "connection.createAdminProvider",
  "connection.updateAdminProvider",
  "connection.removeAdminProvider",
] as const;
const SEEDED = makeProviderRow("acme-box", { label: "Acme box" });

type Harness = Awaited<ReturnType<typeof createServerHarness>>;

/** Fill the add dialog with an own-server row: no base URL, so no egress dial. */
async function addEndpointProvider(page: Page, id: string, label: string): Promise<void> {
  await page.getByRole("button", { name: ADMIN_ADD_PROVIDER_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true }).fill(id);
  await dialog.getByRole("textbox", { name: ADMIN_PROVIDER_LABEL_NAME, exact: true }).fill(label);
  await dialog.getByRole("combobox", { name: ADMIN_PROVIDER_AUTH_NAME, exact: true }).click();
  await page.getByRole("option", { name: SEEDED.auth, exact: true }).click();
  await dialog.getByRole("button", { name: adminProviderSubmitLabel("create", false), exact: true }).click();
}

async function serveAsOwner(page: Page, root: Harness): Promise<void> {
  await routeTrpc(page, serveCorpusProcedures(await root.internalCallerFor(root.ownerId), PROCEDURES));
}

test("an empty list says so, and an added row names the admin who added it", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const owner = (await (await root.internalCallerFor(root.ownerId)).admin.listUsers()).find((user) => user.id === root.ownerId);
  if (owner === undefined) {
    throw new Error("the owner lists itself among the accounts");
  }
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});

  await expect(page.getByText(ADMIN_PROVIDERS_EMPTY, { exact: true })).toBeVisible();
  await addEndpointProvider(page, SEEDED.id, SEEDED.label);

  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText(SEEDED.label, { exact: true })).toBeVisible();
  await expect(page.getByText(adminProviderOriginText(owner.handle), { exact: false })).toBeVisible();
  await expect(page.getByText(ADMIN_PROVIDERS_EMPTY, { exact: true })).toBeHidden();
});

test("an edit keeps the endpoint fields fixed and the row's author, and saves the new name", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const delegate = await root.actor({ role: "admin" });
  await (await root.internalCallerFor(delegate.id)).connection.createAdminProvider({ provider: SEEDED });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});

  const origin = page.getByText(adminProviderOriginText(delegate.handle), { exact: false });
  await expect(origin).toBeVisible();
  await expect(page.getByText(adminProviderUseText(0), { exact: false })).toBeVisible();

  await page.getByRole("button", { name: adminProviderActionsName(SEEDED.label), exact: true }).click();
  await page.getByRole("menuitem", { name: ADMIN_EDIT_PROVIDER_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true })).toBeDisabled();
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true })).toHaveValue(SEEDED.id);
  const label = dialog.getByRole("textbox", { name: ADMIN_PROVIDER_LABEL_NAME, exact: true });
  await expect(label).toBeEnabled();
  await label.fill("Acme rack");
  await dialog.getByRole("button", { name: adminProviderSubmitLabel("edit", false), exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText("Acme rack", { exact: true })).toBeVisible();
  await expect(origin).toBeVisible();
});

test("a refused add is said inline and keeps what the admin typed", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: SEEDED });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});

  await addEndpointProvider(page, SEEDED.id, "Second box");

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toHaveText(ADMIN_PROVIDER_REFUSAL_TEXT.idTaken);
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_LABEL_NAME, exact: true })).toHaveValue("Second box");
});

test("re-adding a removed id that a member still holds a key under is refused inline as in use", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  await ownerCaller.connection.createAdminProvider({ provider: SEEDED });
  const member = await root.actor();
  await (await root.internalCallerFor(member.id)).credentials.add({ provider: SEEDED.id, key: "member-box-key" });
  await ownerCaller.connection.removeAdminProvider({ providerId: SEEDED.id });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});

  await expect(page.getByText(ADMIN_PROVIDERS_EMPTY, { exact: true })).toBeVisible();
  await addEndpointProvider(page, SEEDED.id, SEEDED.label);

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toHaveText(ADMIN_PROVIDER_REFUSAL_TEXT.idInUse);
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true })).toHaveValue(SEEDED.id);
  await expect(page.getByText(ADMIN_PROVIDERS_EMPTY, { exact: true })).toBeVisible();
});
