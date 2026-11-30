// The admin provider dialog as a reader drives it: open it, fill the id and name, pick a sign-in, press the submit.
// Shared by the section's cases and the dialog's phone and desktop refusal suite.

import type { ProviderAuth } from "@orb/contracts/inference";
import type { Locator, Page } from "@playwright/test";
import {
  ADMIN_ADD_PROVIDER_NAME,
  ADMIN_PROVIDER_AUTH_NAME,
  ADMIN_PROVIDER_ID_NAME,
  ADMIN_PROVIDER_LABEL_NAME,
  adminProviderSubmitLabel,
} from "#client/features/user-admin/lib/user-admin-names.ts";
import { PROVIDER_AUTH_LABELS } from "#client/lib/provider-labels.ts";

/** What the dialog reads on open beyond the section's own rows: the instance's buddy switch, which decides whether the buddy task is offered. */
export const ADMIN_PROVIDER_DIALOG_READS = ["settings.getAppSettingsWithOverrides"] as const;

export async function openAddProviderDialog(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: ADMIN_ADD_PROVIDER_NAME, exact: true }).click();
  return page.getByRole("dialog");
}

export async function fillProviderIdAndName(dialog: Locator, id: string, label: string): Promise<void> {
  await dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true }).fill(id);
  await dialog.getByRole("textbox", { name: ADMIN_PROVIDER_LABEL_NAME, exact: true }).fill(label);
}

export async function chooseSignIn(page: Page, dialog: Locator, auth: ProviderAuth): Promise<void> {
  await dialog.getByRole("combobox", { name: ADMIN_PROVIDER_AUTH_NAME, exact: true }).click();
  await page.getByRole("option", { name: PROVIDER_AUTH_LABELS[auth], exact: true }).click();
}

/** The press that saves a new row. */
export function addSubmit(dialog: Locator): Locator {
  return dialog.getByRole("button", { name: adminProviderSubmitLabel("create", false), exact: true });
}
