// The admin provider dialog edits a row's server quirks and its route's protocol quirks through the schema's own fields: a quirk set in the dialog is
// stored by the admin update verb and seeds the dialog again, and a declared path that names a host is refused on its own
// field before the row changes. The model-info API is offered by the plain name of the server that answers it. In a row
// with several routes each route sits inside its own visible boundary under a plain-words legend, and every control in it
// names its route.
// @subject packages/client/src/features/user-admin/components/admin-provider-dialog.tsx

import type { ModelInfoApi, ProviderDefInput } from "@orb/contracts/inference";
import { DIALECT, PREFILL_MODES, WIRE } from "@orb/contracts/inference";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRowInput, nonEmpty } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { FEATURE_LEAVES } from "#client/features/user-admin/lib/admin-provider-features.ts";
import {
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDER_APIS_NAME,
  ADMIN_PROVIDER_DOCS_URL_NAME,
  ADMIN_PROVIDER_QUIRKS_NAME,
  ADMIN_PROVIDER_ROUTE_QUIRKS_NAME,
  ADMIN_PROVIDER_WIRE_NAME,
  adminProviderActionsName,
  adminProviderRouteControlName,
  adminProviderRouteLegend,
  adminProviderSubmitLabel,
} from "#client/features/user-admin/lib/user-admin-names.ts";
import { MODEL_INFO_API_LABELS, PROVIDER_WIRE_LABELS } from "#client/lib/provider-labels.ts";
import type { AdminProvidersStory } from "./_admin-providers-stories.tsx";
import { ADMIN_PROVIDER_DIALOG_READS } from "./admin-provider-dialog-driver.ts";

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
const RERANK_PATH = "/rerank";
const HOST_PATH = "//evil.test/rerank";
const PREFILL = nonEmpty([...PREFILL_MODES])[0];

type Harness = Awaited<ReturnType<typeof createServerHarness>>;

async function serveAsOwner(page: Page, root: Harness): Promise<void> {
  await routeTrpc(page, serveCorpusProcedures(await root.internalCallerFor(root.ownerId), PROCEDURES));
}

async function openEdit(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: adminProviderActionsName(SEEDED.label), exact: true }).click();
  await page.getByRole("menuitem", { name: ADMIN_EDIT_PROVIDER_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await openQuirks(dialog);
  return dialog;
}

/** Opens the server's quirk panel and the single route's protocol panel, where the api-level quirks sit. */
async function openQuirks(dialog: Locator): Promise<void> {
  await dialog.getByRole("button", { name: ADMIN_PROVIDER_QUIRKS_NAME, exact: true }).click();
  await dialog.getByRole("button", { name: ADMIN_PROVIDER_ROUTE_QUIRKS_NAME, exact: true }).click();
}

const save = (dialog: Locator): Locator => dialog.getByRole("button", { name: adminProviderSubmitLabel("edit", false), exact: true });
/** The label the dialog gives a quirk's field, read off the leaf the dialog renders it from. */
function labelOf(id: string): string {
  const leaf = FEATURE_LEAVES.find((entry) => entry.id === id);
  if (leaf === undefined) {
    throw new Error(`the quirk table has no leaf ${id}`);
  }
  return leaf.label;
}

const rerankField = (dialog: Locator): Locator => dialog.getByRole("textbox", { name: labelOf("rerankPath"), exact: true });
const prefillField = (dialog: Locator): Locator => dialog.getByRole("combobox", { name: labelOf("prefill"), exact: true });

test("a quirk set in the dialog is stored by the update verb and seeds the dialog on the next edit", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: SEEDED });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});

  const dialog = await openEdit(page);
  await rerankField(dialog).fill(RERANK_PATH);
  await prefillField(dialog).click();
  await page.getByRole("option", { name: PREFILL, exact: true }).click();
  await save(dialog).click();
  await expect(dialog).toBeHidden();

  // The server-level quirk lands on the row; the api-level one rides the route.
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider).toMatchObject({
    features: { rerankPath: RERANK_PATH },
    routes: [{ wire: "openai-compat", features: { prefill: PREFILL } }],
    auth: SEEDED.auth,
  });

  await page.getByRole("button", { name: adminProviderActionsName(SEEDED.label), exact: true }).click();
  await page.getByRole("menuitem", { name: ADMIN_EDIT_PROVIDER_NAME, exact: true }).click();
  const reopened = page.getByRole("dialog");
  await openQuirks(reopened);
  await expect(rerankField(reopened)).toHaveValue(RERANK_PATH);
  await expect(prefillField(reopened)).toHaveText(PREFILL);
});

test("a declared path that names a host is refused on its own field and stores nothing, and the plain path is the control", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: SEEDED });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});

  const dialog = await openEdit(page);
  await rerankField(dialog).fill(HOST_PATH);
  await save(dialog).click();

  await expect(rerankField(dialog)).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByRole("alert")).toContainText(labelOf("rerankPath"));
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.features).toBeUndefined();

  await rerankField(dialog).fill(RERANK_PATH);
  await save(dialog).click();
  await expect(dialog).toBeHidden();
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.features).toEqual({ rerankPath: RERANK_PATH });
});

test("the model info API is picked by its plain name and stored as the schema's word", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: SEEDED });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});
  const api: ModelInfoApi = "llama-cpp";

  const dialog = await openEdit(page);
  const field = dialog.getByRole("combobox", { name: labelOf("modelInfoApi"), exact: true });
  await field.click();
  // The schema's own word is never an option's name: the plain name is.
  await expect(page.getByRole("option", { name: api, exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: MODEL_INFO_API_LABELS[api], exact: true }).click();
  await save(dialog).click();
  await expect(dialog).toBeHidden();
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.features).toEqual({ modelInfoApi: api });
});

test("a row with two routes draws each inside its own boundary under a plain-words legend, and names each control with its route", async ({ page, mount }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const anthropicPath = "/anthropic";
  const twoRoutes: ProviderDefInput = {
    id: "acme-twin",
    label: SEEDED.label,
    auth: SEEDED.auth,
    catalog: SEEDED.catalog,
    metered: SEEDED.metered,
    routes: [
      { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
      { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"], path: anthropicPath },
    ],
  };
  await caller.connection.createAdminProvider({ provider: twoRoutes });
  await serveAsOwner(page, root);
  await mount<typeof AdminProvidersStory>(STORY, {});
  await page.getByRole("button", { name: adminProviderActionsName(SEEDED.label), exact: true }).click();
  await page.getByRole("menuitem", { name: ADMIN_EDIT_PROVIDER_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");

  const legends = [
    adminProviderRouteLegend(0, PROVIDER_WIRE_LABELS[WIRE.openaiCompat], ""),
    adminProviderRouteLegend(1, PROVIDER_WIRE_LABELS[WIRE.anthropicMessages], anthropicPath),
  ];
  for (const [at, legend] of legends.entries()) {
    const route = dialog.getByRole("group", { name: legend, exact: true });
    await expect(route.getByRole("combobox", { name: adminProviderRouteControlName(ADMIN_PROVIDER_WIRE_NAME, at), exact: true })).toBeVisible();
    await expect(route.getByRole("group", { name: adminProviderRouteControlName(ADMIN_PROVIDER_APIS_NAME, at), exact: true })).toBeVisible();
    await expect(route.getByRole("button", { name: adminProviderRouteControlName(ADMIN_PROVIDER_ROUTE_QUIRKS_NAME, at), exact: true })).toBeVisible();
  }
  // No control keeps the bare name two routes would share.
  await expect(dialog.getByRole("button", { name: ADMIN_PROVIDER_ROUTE_QUIRKS_NAME, exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("combobox", { name: ADMIN_PROVIDER_WIRE_NAME, exact: true })).toHaveCount(0);

  // Each route's box draws an edge, and the row's own fields after the last route sit outside it.
  const boxes = dialog.locator('[data-slot="admin-provider-route"]');
  await expect(boxes).toHaveCount(legends.length);
  const edge = async (box: Locator): Promise<number> => box.evaluate((node) => Number.parseFloat(getComputedStyle(node).borderInlineStartWidth));
  for (const box of await boxes.all()) {
    expect(await edge(box)).toBeGreaterThan(0);
  }
  await expect(dialog.getByRole("textbox", { name: ADMIN_PROVIDER_DOCS_URL_NAME, exact: true })).toBeVisible();
  await expect(boxes.last().getByRole("textbox", { name: ADMIN_PROVIDER_DOCS_URL_NAME, exact: true })).toHaveCount(0);
});
