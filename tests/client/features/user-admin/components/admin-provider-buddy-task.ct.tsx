// The admin provider dialog offers the buddy task only while the instance's buddy switch is on. A row that already serves
// the buddy keeps it on show with the switch off, and saving that row stores the task unchanged.
// @subject packages/client/src/features/user-admin/components/admin-provider-dialog.tsx

import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRowInput, nonEmpty } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDER_SERVES_NAME,
  adminProviderActionsName,
  adminProviderSubmitLabel,
} from "#client/features/user-admin/lib/user-admin-names.ts";
import { PROVIDER_TASK_LABELS } from "#client/lib/provider-labels.ts";
import type { AdminProvidersStory } from "./_admin-providers-stories.tsx";
import { ADMIN_PROVIDER_DIALOG_READS } from "./admin-provider-dialog-driver.ts";

const STORY = "tests/client/features/user-admin/components/_admin-providers-stories/AdminProvidersStory";
const PROCEDURES = ["admin.listUsers", "connection.adminProviders", "connection.updateAdminProvider", ...ADMIN_PROVIDER_DIALOG_READS] as const;
const PLAIN = makeProviderRowInput("acme-box", { label: "Acme box" });
const SERVING = makeProviderRowInput("acme-box", { label: "Acme box", serves: ["chat", "buddy"] });

type Harness = Awaited<ReturnType<typeof createServerHarness>>;

async function serveAsOwner(page: Page, root: Harness): Promise<void> {
  await routeTrpc(page, serveCorpusProcedures(await root.internalCallerFor(root.ownerId), PROCEDURES));
}

async function openEdit(page: Page, label: string): Promise<Locator> {
  await page.getByRole("button", { name: adminProviderActionsName(label), exact: true }).click();
  await page.getByRole("menuitem", { name: ADMIN_EDIT_PROVIDER_NAME, exact: true }).click();
  return page.getByRole("dialog");
}

const tasks = (dialog: Locator): Locator => dialog.getByRole("group", { name: ADMIN_PROVIDER_SERVES_NAME, exact: true });
const task = (dialog: Locator, label: string): Locator => tasks(dialog).getByRole("button", { name: label, exact: true });

test("with the buddy switch off the dialog offers every task the wire serves except the buddy", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: PLAIN });
  await caller.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});
  const dialog = await openEdit(page, PLAIN.label);

  await expect(task(dialog, PROVIDER_TASK_LABELS.chat)).toBeVisible();
  await expect(task(dialog, PROVIDER_TASK_LABELS.buddy)).toHaveCount(0);
});

test("with the buddy switch on the dialog offers the buddy task", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: PLAIN });
  await caller.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});
  const dialog = await openEdit(page, PLAIN.label);

  await expect(task(dialog, PROVIDER_TASK_LABELS.buddy)).toBeVisible();
});

test("a row that serves the buddy keeps the task on show with the switch off, and saving it stores the task", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: SERVING });
  await caller.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});
  const dialog = await openEdit(page, SERVING.label);

  await expect(task(dialog, PROVIDER_TASK_LABELS.buddy)).toHaveAttribute("aria-pressed", "true");
  await task(dialog, PROVIDER_TASK_LABELS.chat).click();
  await dialog.getByRole("button", { name: adminProviderSubmitLabel("edit", false), exact: true }).click();
  await expect(dialog).toBeHidden();

  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.routes[0]?.serves).toEqual(["buddy"]);
});
