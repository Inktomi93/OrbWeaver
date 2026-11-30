// @subject packages/client/src/features/user-admin/components/share-sign-in-switch.tsx
// @subject packages/client/src/features/user-admin/components/share-preconditions.tsx
// On a just-me bare-metal install the Share card's Start sharing opens the sign-in switch (D255): the confirmation says
// other devices on the network reach the server after the restart and names the owner's handle, holds two different
// passwords, and once confirmed the server writes the local mode and asks for its restart while the card says what
// comes next. A container keeps Start held. Production entry: the Multi-user admin section's Share card over a composed
// single-user server under a recording supervisor. Layer: Playwright CT. Red: a Start that stays held on bare metal, a
// confirmation without the reach sentence or the handle, a mismatched pair that reaches the server, or a card that
// never says the server is restarting.

import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { AUTH_MODE_KEY, BARE_METAL_ENV_FILE } from "@orb/contracts/identity";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { SIGN_IN_SWITCH_REACH, SIGN_IN_SWITCH_TITLE, signInSwitchedSentence } from "#client/features/user-admin/lib/user-admin-names.ts";
import type { AdminResetNamesStory } from "./_admin-action-groups-stories.tsx";

const STORY = "tests/client/features/user-admin/components/_admin-action-groups-stories/AdminResetNamesStory";
const OWNER_PASSWORD = "share-sign-in-switch-password";
const START_NAME = "Start sharing";
const PASSWORD_FIELD = "Owner password";
const REPEAT_FIELD = "Repeat the password";
const SUBMIT_NAME = "Set password and restart";
// The card's reads and the one mutation it sends, each served by the real root.
const CARD_PROCEDURES = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "settings.getAppSettingsWithOverrides",
  "settings.listGlobalSettings",
  "admin.listUsers",
  "connection.adminProviders",
  "share.status",
  "share.signInMode",
  "share.enableSignIn",
] as const;

test.use({ viewport: { width: 1280, height: 900 } });

/** A single-user root under a supervisor that records each restart it is asked for, with the card's reads routed to it. */
async function routeJustMe(
  owner: AsyncDisposableStack,
  page: Page,
  options: { readonly containerMarker?: boolean } = {},
): Promise<{ readonly restarts: number[]; readonly envFile: string; readonly handle: string }> {
  const dir = await mkdtemp(join(tmpdir(), "orb-share-switch-ct-"));
  owner.defer(() => rm(dir, { recursive: true, force: true }));
  const envFile = join(dir, BARE_METAL_ENV_FILE);
  await writeFile(envFile, "PORT=8788\n");
  const restarts: number[] = [];
  const harness = owner.use(
    await createServerHarness({ ...options, envFilePath: envFile, serverRestart: { supervised: true, restart: () => restarts.push(restarts.length) } }),
  );
  const caller = await harness.internalCallerFor(harness.ownerId);
  await page.route("**/api/auth/config", async (route) => {
    const response = await harness.http.request("/api/auth/config");
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await routeTrpc(page, serveCorpusProcedures(caller, CARD_PROCEDURES));
  return { restarts, envFile, handle: (await caller.sessions.me()).handle };
}

test("Start sharing on a just-me install confirms in plain words, sets the password and asks for the restart", async ({ page, mount }) => {
  await using owner = new AsyncDisposableStack();
  const { restarts, envFile, handle } = await routeJustMe(owner, page);
  await mount<typeof AdminResetNamesStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });
  const start = page.getByRole("button", { name: START_NAME });
  await expect(start).toBeEnabled();
  await start.click();

  const dialog = page.getByRole("dialog", { name: SIGN_IN_SWITCH_TITLE });
  await expect(dialog.getByText(SIGN_IN_SWITCH_REACH)).toBeVisible();
  await expect(dialog.getByText(handle, { exact: true })).toBeVisible();

  // Two different passwords never reach the server.
  await dialog.getByLabel(PASSWORD_FIELD).fill(OWNER_PASSWORD);
  await dialog.getByLabel(REPEAT_FIELD).fill(`${OWNER_PASSWORD}-other`);
  await dialog.getByRole("button", { name: SUBMIT_NAME }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(restarts).toEqual([]);
  expect(parseEnv(readFileSync(envFile, "utf8"))[AUTH_MODE_KEY]).toBeUndefined();

  await dialog.getByLabel(REPEAT_FIELD).fill(OWNER_PASSWORD);
  await dialog.getByRole("button", { name: SUBMIT_NAME }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: signInSwitchedSentence(handle) })).toBeVisible();
  await expect(start).toBeDisabled();
  expect(restarts).toEqual([0]);
  expect(parseEnv(readFileSync(envFile, "utf8"))[AUTH_MODE_KEY]).toBe("local");
});

test("a container keeps Start sharing held and opens no sign-in switch", async ({ page, mount }) => {
  await using owner = new AsyncDisposableStack();
  const { restarts } = await routeJustMe(owner, page, { containerMarker: true });
  await mount<typeof AdminResetNamesStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });
  const start = page.getByRole("button", { name: START_NAME });
  await expect(start).toBeVisible();
  await expect(start).toBeDisabled();
  await expect(page.getByRole("dialog", { name: SIGN_IN_SWITCH_TITLE })).toHaveCount(0);
  expect(restarts).toEqual([]);
});
