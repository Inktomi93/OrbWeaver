// The Admin Providers section over a real root: each admin row names the admin who added it and its use, an added row
// names the admin who added it, an edit keeps the endpoint fields fixed and the author unchanged, a refused add is said on
// the id field in the open dialog with the values kept, including an id a removed row's users still hold a key under, and
// the dialog's selects, chat APIs and tasks read in plain words.
// @subject packages/client/src/features/user-admin/components/admin-providers-section.tsx

import { CATALOG_STRATEGIES, DIALECTS, PROVIDER_AUTHS, WIRE, WIRE_DEFS, WIRES } from "@orb/contracts/inference";
import { createTimeLib, UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRowInput } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDER_APIS_NAME,
  ADMIN_PROVIDER_AUTH_NAME,
  ADMIN_PROVIDER_AUTH_NOTE,
  ADMIN_PROVIDER_CATALOG_NAME,
  ADMIN_PROVIDER_DIALECT_NAME,
  ADMIN_PROVIDER_ID_NAME,
  ADMIN_PROVIDER_LABEL_NAME,
  ADMIN_PROVIDER_REFUSAL_TEXT,
  ADMIN_PROVIDER_SERVES_NAME,
  ADMIN_PROVIDER_WIRE_NAME,
  ADMIN_PROVIDERS_EMPTY,
  adminProviderActionsName,
  adminProviderOriginText,
  adminProviderSubmitLabel,
  adminProviderUseText,
} from "#client/features/user-admin/lib/user-admin-names.ts";
import {
  CHAT_API_LABELS,
  PROVIDER_AUTH_LABELS,
  PROVIDER_CATALOG_LABELS,
  PROVIDER_DIALECT_LABELS,
  PROVIDER_TASK_LABELS,
  PROVIDER_WIRE_LABELS,
} from "#client/lib/provider-labels.ts";
import { CREATED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { AdminProvidersStory } from "./_admin-providers-stories.tsx";
import { ADMIN_PROVIDER_DIALOG_READS, addSubmit, chooseSignIn, fillProviderIdAndName, openAddProviderDialog } from "./admin-provider-dialog-driver.ts";

const STORY = "tests/client/features/user-admin/components/_admin-providers-stories/AdminProvidersStory";
const PROCEDURES = [
  "admin.listUsers",
  "connection.adminProviders",
  "connection.createAdminProvider",
  "connection.updateAdminProvider",
  "connection.removeAdminProvider",
  ...ADMIN_PROVIDER_DIALOG_READS,
] as const;
// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });
const SEEDED = makeProviderRowInput("acme-box", { label: "Acme box" });

type Harness = Awaited<ReturnType<typeof createServerHarness>>;

/** Fill the add dialog with an own-server row: no base URL, so no egress dial. */
async function addEndpointProvider(page: Page, id: string, label: string): Promise<void> {
  const dialog = await openAddProviderDialog(page);
  await fillProviderIdAndName(dialog, id, label);
  await chooseSignIn(page, dialog, SEEDED.auth);
  await addSubmit(dialog).click();
}

/** A refusal about the id sits on the id field: the field is invalid, its description carries the refusal and the dialog's one alert is that line. */
async function expectRefusedOnId(dialog: Locator, text: string): Promise<void> {
  const id = dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true });
  await expect(id).toHaveAttribute("aria-invalid", "true");
  await expect(id).toHaveAccessibleDescription(new RegExp(RegExp.escape(text), "u"));
  await expect(dialog.getByRole("alert")).toHaveText(text);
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
  // The row says when it was added, in the one stamp form.
  const [added] = await (await root.internalCallerFor(root.ownerId)).connection.adminProviders();
  if (added === undefined) {
    throw new Error("the added provider is listed");
  }
  await expect(page.getByText(`${CREATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(added.createdAt)}`, { exact: false })).toBeVisible();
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

test("a refused add is said on the id field and keeps what the admin typed", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: SEEDED });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});

  await addEndpointProvider(page, SEEDED.id, "Second box");

  const dialog = page.getByRole("dialog");
  await expectRefusedOnId(dialog, ADMIN_PROVIDER_REFUSAL_TEXT.idTaken);
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_LABEL_NAME, exact: true })).toHaveValue("Second box");

  // Positive control: editing the id takes the refusal off it, so the mark above was the refusal and not a standing state.
  await dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true }).fill("acme-box-two");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true })).not.toHaveAttribute("aria-invalid", "true");
});

test("re-adding a removed id that a member still holds a key under is refused on the id field as in use", async ({ page, mount }) => {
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
  await expectRefusedOnId(dialog, ADMIN_PROVIDER_REFUSAL_TEXT.idInUse);
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true })).toHaveValue(SEEDED.id);
  await expect(page.getByText(ADMIN_PROVIDERS_EMPTY, { exact: true })).toBeVisible();
});

test("the dialog's selects, chat APIs and tasks read in plain words, not the schema's", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});
  const dialog = await openAddProviderDialog(page);

  // Each select lists every member of its schema tuple under the name a person reads.
  const optionNames = async (field: string, names: readonly string[]): Promise<void> => {
    await dialog.getByRole("combobox", { name: field, exact: true }).click();
    for (const name of names) {
      await expect(page.getByRole("option", { name, exact: true })).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toHaveCount(0);
  };
  await optionNames(
    ADMIN_PROVIDER_WIRE_NAME,
    WIRES.map((wire) => PROVIDER_WIRE_LABELS[wire]),
  );
  await optionNames(
    ADMIN_PROVIDER_DIALECT_NAME,
    DIALECTS.map((dialect) => PROVIDER_DIALECT_LABELS[dialect]),
  );
  await optionNames(
    ADMIN_PROVIDER_AUTH_NAME,
    PROVIDER_AUTHS.map((auth) => PROVIDER_AUTH_LABELS[auth]),
  );
  await optionNames(
    ADMIN_PROVIDER_CATALOG_NAME,
    CATALOG_STRATEGIES.map((strategy) => PROVIDER_CATALOG_LABELS[strategy]),
  );
  await expect(dialog.getByRole("combobox", { name: ADMIN_PROVIDER_AUTH_NAME, exact: true })).toHaveAccessibleDescription(ADMIN_PROVIDER_AUTH_NOTE);

  // The default wire's chat APIs and tasks, as toggles.
  const openAi = WIRE_DEFS[WIRE.openaiCompat];
  const apis = dialog.getByRole("group", { name: ADMIN_PROVIDER_APIS_NAME, exact: true });
  for (const api of openAi.apis) {
    await expect(apis.getByRole("button", { name: CHAT_API_LABELS[api], exact: true })).toBeVisible();
  }
  const tasks = dialog.getByRole("group", { name: ADMIN_PROVIDER_SERVES_NAME, exact: true });
  for (const task of openAi.serves) {
    await expect(tasks.getByRole("button", { name: PROVIDER_TASK_LABELS[task], exact: true })).toBeVisible();
  }
});
