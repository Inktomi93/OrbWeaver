// A refused save in the admin provider dialog is seen on a desktop and on a phone: the refusal sits in view and above the
// sticky footer, and a refusal about a field marks that field. The dialog's body scrolls under its footer at both sizes,
// so a line mounted at the end of it is hidden unless it brings itself into view.
// @subject packages/client/src/components/dialog-failure.tsx

import { builtinProvider, CONNECTION_LABEL_SEPARATOR } from "@orb/contracts/inference";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRowInput } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDER_BASE_URL_NAME,
  ADMIN_PROVIDER_ID_NAME,
  ADMIN_PROVIDER_LABEL_NAME,
  ADMIN_PROVIDER_REFUSAL_TEXT,
  adminProviderActionsName,
  adminProviderSubmitLabel,
} from "#client/features/user-admin/lib/user-admin-names.ts";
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
const SEEDED = makeProviderRowInput("acme-box", { label: "Acme box" });
const REGIMES = [
  { name: "desktop", viewport: { width: 1280, height: 800 }, coarse: false },
  { name: "phone", viewport: { width: 390, height: 740 }, coarse: true },
] as const;

type Harness = Awaited<ReturnType<typeof createServerHarness>>;

async function serveAsOwner(page: Page, root: Harness): Promise<void> {
  await routeTrpc(page, serveCorpusProcedures(await root.internalCallerFor(root.ownerId), PROCEDURES));
}

/** The line is inside the screen and ends above the footer's press, so neither the footer nor the screen's edge hides it. */
async function expectSeenAboveFooter(line: Locator, submit: Locator): Promise<void> {
  await expect(line).toBeInViewport();
  await expect
    .poll(async () => {
      const lineBox = await line.boundingBox();
      const submitBox = await submit.boundingBox();
      return lineBox !== null && submitBox !== null && lineBox.y + lineBox.height <= submitBox.y;
    })
    .toBe(true);
}

for (const regime of REGIMES) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport, isMobile: regime.coarse, hasTouch: regime.coarse });

    test("a hosted row with no base URL is refused on the Base URL field, in view above the footer", async ({ page, mount }) => {
      await using root = await createServerHarness({ startJobs: false });
      await serveAsOwner(page, root);
      await mount<typeof AdminProvidersStory>(STORY, {});

      const dialog = await openAddProviderDialog(page);
      await fillProviderIdAndName(dialog, SEEDED.id, SEEDED.label);
      await addSubmit(dialog).click();

      const baseUrl = dialog.getByRole("textbox", { name: ADMIN_PROVIDER_BASE_URL_NAME, exact: true });
      await expect(baseUrl).toHaveAttribute("aria-invalid", "true");
      await expect(baseUrl).toHaveAccessibleDescription(new RegExp(RegExp.escape(ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlMissing), "u"));
      await expectSeenAboveFooter(dialog.getByRole("alert"), addSubmit(dialog));
      await expect(dialog.getByRole("alert")).toHaveText(ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlMissing);
    });

    test("a reserved id is refused on the id field, in view above the footer", async ({ page, mount }) => {
      await using root = await createServerHarness({ startJobs: false });
      const builtin = builtinProvider("anthropic");
      if (builtin === undefined) {
        throw new Error("the built-in rows carry anthropic");
      }
      await serveAsOwner(page, root);
      await mount<typeof AdminProvidersStory>(STORY, {});

      const dialog = await openAddProviderDialog(page);
      await fillProviderIdAndName(dialog, builtin.id, SEEDED.label);
      await chooseSignIn(page, dialog, SEEDED.auth);
      await addSubmit(dialog).click();

      const id = dialog.getByRole("textbox", { name: ADMIN_PROVIDER_ID_NAME, exact: true });
      await expect(id).toHaveAttribute("aria-invalid", "true");
      await expect(id).toHaveAccessibleDescription(new RegExp(RegExp.escape(ADMIN_PROVIDER_REFUSAL_TEXT.idReserved), "u"));
      await expectSeenAboveFooter(dialog.getByRole("alert"), addSubmit(dialog));
      await expect(dialog.getByRole("alert")).toHaveText(ADMIN_PROVIDER_REFUSAL_TEXT.idReserved);
    });

    test("a label that carries the connection label separator is refused on the Name field, and a clean label saves the row", async ({ page, mount }) => {
      await using root = await createServerHarness({ startJobs: false });
      await serveAsOwner(page, root);
      await mount<typeof AdminProvidersStory>(STORY, {});

      const dialog = await openAddProviderDialog(page);
      await fillProviderIdAndName(dialog, SEEDED.id, `${SEEDED.label}${CONNECTION_LABEL_SEPARATOR}intranet.acme.test`);
      await chooseSignIn(page, dialog, SEEDED.auth);
      await addSubmit(dialog).click();

      const name = dialog.getByRole("textbox", { name: ADMIN_PROVIDER_LABEL_NAME, exact: true });
      await expect(name).toHaveAttribute("aria-invalid", "true");
      await expect(name).toHaveAccessibleDescription(new RegExp(RegExp.escape(ADMIN_PROVIDER_REFUSAL_TEXT.labelSeparator), "u"));
      await expectSeenAboveFooter(dialog.getByRole("alert"), addSubmit(dialog));
      await expect(dialog.getByRole("alert")).toHaveText(ADMIN_PROVIDER_REFUSAL_TEXT.labelSeparator);

      // The control: the same row under a clean name is saved, so the refusal above was the name's and nothing else's.
      await name.fill(SEEDED.label);
      await addSubmit(dialog).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("button", { name: adminProviderActionsName(SEEDED.label), exact: true })).toBeVisible();
    });

    test("a refusal about the whole row, a provider removed under an open edit, is in view above the footer and marks no field", async ({ page, mount }) => {
      await using root = await createServerHarness({ startJobs: false });
      const caller = await root.internalCallerFor(root.ownerId);
      await caller.connection.createAdminProvider({ provider: SEEDED });
      await serveAsOwner(page, root);
      await mount<typeof AdminProvidersStory>(STORY, {});

      await page.getByRole("button", { name: adminProviderActionsName(SEEDED.label), exact: true }).click();
      await page.getByRole("menuitem", { name: ADMIN_EDIT_PROVIDER_NAME, exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox", { name: ADMIN_PROVIDER_LABEL_NAME, exact: true }).fill("Acme rack");
      await caller.connection.removeAdminProvider({ providerId: SEEDED.id });
      await dialog.getByRole("button", { name: adminProviderSubmitLabel("edit", false), exact: true }).click();

      await expectSeenAboveFooter(dialog.getByRole("alert"), dialog.getByRole("button", { name: adminProviderSubmitLabel("edit", false), exact: true }));
      await expect(dialog.getByRole("alert")).toHaveText(ADMIN_PROVIDER_REFUSAL_TEXT.gone);
      await expect(dialog.locator('[aria-invalid="true"]')).toHaveCount(0);
    });
  });
}
