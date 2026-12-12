import { DIALOG_VERBS } from "@orb/client/lib";
import type { ProviderDef } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, providerDisplayLabel } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { actionGroupGeometry } from "@orb/testkit/browser/spec";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { ENLARGED_APPEARANCE_SETTINGS } from "@orb/testkit/iso";
import { createServerHarness, makeKeyedEvidence } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  CLEAR_REVOKED_NAME,
  CONNECTION_EDITOR_TIER_TITLES,
  FACT_NAMES,
  FACT_RESET_VERB,
  factOverrideName,
  factSaveName,
  factYourValueName,
  KEY_REVOKE_VERB,
  removeKeyName,
  removeKeyTitle,
  replaceKeyName,
  revokeKeyName,
  revokeKeyTitle,
} from "#client/features/credentials/lib/credentials-names.ts";
import { REVOKED_KEY_COPY } from "#client/lib/revoked-key-copy.ts";
import type { ConnectionActionGroupsStory, CredentialActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const KEYS_STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/CredentialActionGroupsStory";
const CONNECTION_STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const KEY_LABEL = "The shared key for the long-running collaborative story and its alternate model";
const CONNECTION_LABEL = "The connection whose declared facts are being edited";
const SECRET = "synthetic-layout-key-never-returned";
const MODEL = "gpt-6.2-sol";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
] as const;
const REGIMES = [
  { name: "wide desktop", width: 960, viewport: { width: 1280, height: 900 }, coarse: false, appearance: appearanceSettingsSchema.parse({}) },
  { name: "narrow desktop enlarged", width: 300, viewport: { width: 1280, height: 900 }, coarse: false, appearance: ENLARGED_APPEARANCE_SETTINGS },
  { name: "phone portrait enlarged", width: 390, viewport: { width: 390, height: 844 }, coarse: true, appearance: ENLARGED_APPEARANCE_SETTINGS },
  { name: "phone landscape enlarged", width: 844, viewport: { width: 844, height: 390 }, coarse: true, appearance: ENLARGED_APPEARANCE_SETTINGS },
] as const;

/**
 * The saved key's subject as its row names it, spelled here rather than through `keySubjectName` so the quoting is pinned;
 * the provider label comes from the registry the Saved keys section reads.
 */
async function savedKeySubject(
  caller: {
    readonly connection: { readonly providersAvailable: () => Promise<readonly { readonly provider: Pick<ProviderDef, "id" | "label" | "baseUrl"> }[]> };
  },
  label: string,
): Promise<string> {
  const row = (await caller.connection.providersAvailable()).find((candidate) => candidate.provider.id === OPENAI_PROVIDER_ID);
  if (row === undefined) {
    throw new Error("The provider registry has no openai row");
  }
  return `${providerDisplayLabel(row.provider)} "${label}"`;
}

/** Clear revoked asks first: Cancel keeps the flag, and only the confirm clears it. */
async function clearRevokedThroughConfirm(page: Page, clear: Locator): Promise<void> {
  await clear.click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(clear).toBeVisible();
  await clear.click();
  await confirm.getByRole("button", { name: CLEAR_REVOKED_NAME, exact: true }).click();
}

for (const regime of REGIMES) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport, isMobile: regime.coarse, hasTouch: regime.coarse });
    test("saved-key actions remain state-exclusive and canceled secret/destructive prompts do not write", async ({ mount, page }, testInfo) => {
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark", forcedColors: "none" });
      await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
      const caller = await root.internalCallerFor(root.ownerId);
      await caller.settings.updateUserSettingsSection({ section: "appearance", patch: regime.appearance });
      const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: SECRET, label: KEY_LABEL });
      await caller.connection.create({ providerId: OPENAI_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model: MODEL, label: CONNECTION_LABEL });
      const routes = await routeTrpc(page, {
        ...serveCorpusProcedures(caller, READS),
        ...serveCorpusProcedures(caller, ["credentials.replace", "credentials.markRevokedByUser", "credentials.clearRevoked", "credentials.remove"]),
      });
      const subject = await savedKeySubject(caller, KEY_LABEL);
      await mount<typeof CredentialActionGroupsStory>(KEYS_STORY, { width: regime.width, appearance: regime.appearance });
      const row = page.locator('[data-slot="list-row-root"]').filter({ hasText: KEY_LABEL });
      const replace = row.getByRole("button", { name: replaceKeyName(subject), exact: true });
      const revoke = row.getByRole("button", { name: revokeKeyName(subject), exact: true });
      await expect(replace).toHaveAccessibleName(`Replace the ${subject} key`);
      await expect(revoke).toHaveAccessibleName(`Revoke the ${subject} key`);
      await expect(row.getByRole("button")).toHaveCount(2);
      await expect(page.getByText(SECRET, { exact: false })).toHaveCount(0);
      let geometry = await actionGroupGeometry(page.locator('[data-slot="credential-action-host"]'), [replace, revoke]);
      expect(geometry.inlineOverflow).toBeLessThanOrEqual(1);
      await replace.focus();
      await page.keyboard.press("Tab");
      await expect(revoke).toBeFocused();
      await replace.click();
      const replacement = page.getByRole("dialog", { name: replaceKeyName(subject), exact: true });
      await expect(replacement).toContainText("the old key is overwritten");
      await replacement.getByLabel(/^New /u).fill("synthetic-unsaved-replacement-key");
      await replacement.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
      await expect(replacement).toHaveCount(0);
      await expect(replace).toBeFocused();
      expect(routes.count("credentials.replace")).toBe(0);
      await revoke.click();
      const revocation = page.getByRole("alertdialog", { name: revokeKeyTitle(subject), exact: true });
      await expect(revocation).toHaveAccessibleName(`Revoke the ${subject} key?`);
      await expect(revocation).toContainText("so no turn uses it");
      await revocation.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
      await expect(revoke).toBeFocused();
      expect(routes.count("credentials.markRevokedByUser")).toBe(0);
      await revoke.click();
      await page.getByRole("alertdialog").getByRole("button", { name: KEY_REVOKE_VERB, exact: true }).click();
      const clear = row.getByRole("button", { name: CLEAR_REVOKED_NAME, exact: true });
      const remove = row.getByRole("button", { name: removeKeyName(subject), exact: true });
      // A revoked key keeps Replace: a new key clears the revocation in one step.
      await expect(replace).toBeVisible();
      await expect(clear).toBeVisible();
      await expect(remove).toHaveAccessibleName(`Remove the ${subject} key`);
      await expect(row.getByText(REVOKED_KEY_COPY.user.savedKey, { exact: false })).toBeVisible();
      await expect(row.getByRole("button")).toHaveCount(3);
      geometry = await actionGroupGeometry(page.locator('[data-slot="credential-action-host"]'), [replace, clear, remove]);
      await testInfo.attach("revoked-key-action-boxes", { body: JSON.stringify(geometry), contentType: "application/json" });
      expect(geometry.inlineOverflow).toBeLessThanOrEqual(1);
      await clear.focus();
      await page.keyboard.press("Tab");
      await expect(remove).toBeFocused();
      await remove.press("Enter");
      const removal = page.getByRole("alertdialog", { name: removeKeyTitle(subject), exact: true });
      await expect(removal).toHaveAccessibleName(`Remove the ${subject} key?`);
      await expect(removal).toContainText("This can't be undone");
      await removal.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
      await expect(remove).toBeFocused();
      expect(routes.count("credentials.remove")).toBe(0);
      expect((await caller.credentials.list()).find((key) => key.id === credential.id)).toMatchObject({ revokedReason: "user" });
      await clearRevokedThroughConfirm(page, clear);
      await expect(replace).toBeVisible();
      expect((await caller.credentials.list()).find((key) => key.id === credential.id)?.revokedAt).toBeNull();
    });
    test("the real Advanced fact editor keeps Override, Cancel/Save and Reset contained and cancellation preserves the server value", async ({
      mount,
      page,
    }, testInfo) => {
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark", forcedColors: "none" });
      const providerFetch: typeof fetch = (input, init) => {
        const request = new Request(input, init);
        if (request.method !== "GET" || new URL(request.url).pathname !== "/v1/models") {
          throw new Error(`Unexpected fact editor request: ${request.method} ${request.url}`);
        }
        return Promise.resolve(Response.json({ data: [{ id: MODEL }] }));
      };
      await using root = await createServerHarness({ startJobs: false, providerFetch, secretBoxKey: Buffer.alloc(32, 17) });
      const caller = await root.internalCallerFor(root.ownerId);
      await caller.settings.updateUserSettingsSection({ section: "appearance", patch: regime.appearance });
      const key = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: SECRET });
      const connection = await caller.connection.create({
        providerId: OPENAI_PROVIDER_ID,
        credentialId: key.id,
        baseUrl: null,
        model: MODEL,
        label: CONNECTION_LABEL,
      });
      const routes = await routeTrpc(page, {
        ...serveCorpusProcedures(caller, READS),
        ...serveCorpusProcedures(caller, ["connection.update", "connection.embedSpaceChangePreview"]),
      });
      await mount<typeof ConnectionActionGroupsStory>(CONNECTION_STORY, { width: regime.width, appearance: regime.appearance });
      await page.locator('[data-slot="list-row-body"]').filter({ hasText: CONNECTION_LABEL }).click();
      await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
      const row = page
        .locator('[data-slot="connection-fact-row"]')
        .filter({ has: page.getByRole("button", { name: factOverrideName(FACT_NAMES.maxOutput), exact: true }) });
      const override = row.getByRole("button", { name: factOverrideName(FACT_NAMES.maxOutput), exact: true });
      await expect(override).toBeVisible();
      expect((await actionGroupGeometry(row, [override])).inlineOverflow).toBeLessThanOrEqual(1);
      await override.click();
      const field = row.getByRole("textbox", { name: factYourValueName(FACT_NAMES.maxOutput), exact: true });
      const before = await field.inputValue();
      const save = row.getByRole("button", { name: factSaveName(FACT_NAMES.maxOutput), exact: true });
      const cancel = row.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true });
      const geometry = await actionGroupGeometry(row, [cancel, save]);
      await testInfo.attach("actual-fact-editor-action-boxes", { body: JSON.stringify(geometry), contentType: "application/json" });
      expect(geometry.inlineOverflow).toBeLessThanOrEqual(1);
      await field.fill(String(Number(before) + 1));
      await cancel.focus();
      await page.keyboard.press("Tab");
      await expect(save).toBeFocused();
      await cancel.click();
      await expect(field).toHaveCount(0);
      expect(routes.count("connection.update")).toBe(0);
      expect((await caller.connection.get({ connectionId: connection.id })).declared).toBeNull();
      await override.click();
      await expect(field).toHaveValue(before);
      await field.fill(String(Number(before) + 1));
      await save.click();
      const reset = page.getByRole("button", { name: "Reset max output", exact: true });
      await expect(reset).toBeVisible();
      const resetRow = page.locator('[data-slot="connection-fact-row"]').filter({ has: reset });
      await expect(resetRow).toBeFocused();
      expect((await actionGroupGeometry(resetRow, [reset])).inlineOverflow).toBeLessThanOrEqual(1);
      await reset.click();
      const confirm = page.getByRole("alertdialog");
      await expect(confirm).toBeVisible();
      await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
      await expect(confirm).toHaveCount(0);
      // The editor autosaves its facts, so the saved override reaches the row once its save window closes.
      await expect.poll(async () => (await caller.connection.get({ connectionId: connection.id })).declared).not.toBeNull();
      await reset.click();
      await confirm.getByRole("button", { name: FACT_RESET_VERB, exact: true }).click();
      await expect(page.getByRole("button", { name: factOverrideName(FACT_NAMES.maxOutput), exact: true })).toBeVisible();
      await expect.poll(async () => (await caller.connection.get({ connectionId: connection.id })).declared).toBeNull();
    });
  });
}

test("a key the provider revoked keeps its own reason until the confirm clears it", async ({ mount, page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark", forcedColors: "none" });
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const appearance = appearanceSettingsSchema.parse({});
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: SECRET, label: KEY_LABEL });
  await root.services.credentials.recordProbeOutcome({
    principal: await root.principalFor(root.ownerId),
    credential: await makeKeyedEvidence(root, { ownerId: root.ownerId, credentialId: credential.id, providerId: credential.provider }),
    localEndpoint: () => Promise.resolve(false),
    result: { status: "revoked", checkedAt: 0, reason: "scripted provider rejection" },
  });
  const revokedAt = (await caller.credentials.list()).find((key) => key.id === credential.id)?.revokedAt;
  expect(revokedAt).not.toBeNull();
  const routes = await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["credentials.clearRevoked", "credentials.markRevokedByUser"]),
  });
  const subject = await savedKeySubject(caller, KEY_LABEL);
  // The narrowest regime width fits every project viewport, the iPhone one included.
  await mount<typeof CredentialActionGroupsStory>(KEYS_STORY, { width: 300, appearance });
  const row = page.locator('[data-slot="list-row-root"]').filter({ hasText: KEY_LABEL });
  const clear = row.getByRole("button", { name: CLEAR_REVOKED_NAME, exact: true });
  await clear.click();
  await page.getByRole("alertdialog").getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  expect(routes.count("credentials.clearRevoked")).toBe(0);
  expect((await caller.credentials.list()).find((key) => key.id === credential.id)).toMatchObject({ revokedReason: "auth_failed", revokedAt });
  await clearRevokedThroughConfirm(page, clear);
  await expect(row.getByRole("button", { name: replaceKeyName(subject), exact: true })).toBeVisible();
  expect((await caller.credentials.list()).find((key) => key.id === credential.id)?.revokedAt).toBeNull();
  expect(routes.count("credentials.markRevokedByUser")).toBe(0);
});
