// The library export's preflight over the real composed server: the download button reads the export door's own dry run for
// the picked kinds, says what the zip's report will name, and downloads the zip the preview described; a dry run that does
// not read offers a retry and no download.
// @subject packages/client/src/features/workloads/components/export-library-section.tsx

import { RETRY_NAME } from "@orb/client/lib";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { ST_EXPORT_DRY_RUN_QUERY } from "@orb/contracts/import";
import { PORTABILITY_ROUTES, PORTABLE_EXPORT_REPORT_FILE, portableExportReportSchema } from "@orb/contracts/portability";
import { DEFAULT_APPEARANCE_SETTINGS } from "@orb/contracts/settings";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { SettingsCompositionStory } from "@orb/testkit/browser";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import {
  EXPORT_DOWNLOAD_NAME,
  EXPORT_NOTES_LIST_NAME,
  EXPORT_PREFLIGHT_TITLE,
  EXPORT_PREVIEW_FAILED,
  exportNotesCountLine,
} from "#client/features/workloads/lib/workloads-names.ts";

const STORY = "tests/support/browser/ct-settings-composition-stories/SettingsCompositionStory";
const DRY_RUN = `${PORTABILITY_ROUTES.exportLibrary}?${ST_EXPORT_DRY_RUN_QUERY}=1`;
// The export door serves the signed-in owner; single-user mode signs every request in as the owner.
const ROOT_OPTIONS = {
  env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
  physicalPeer: () => "127.0.0.1",
  startJobs: false,
} as const;

/** The export door through the composed server, the first `refuse` reads answered as a server fault. Returns the
 *  addresses the page asked for. */
async function routeExport(page: Page, root: ServerTestHarness, refuse = 0): Promise<string[]> {
  const asked: string[] = [];
  await page.route(
    (url) => url.pathname === PORTABILITY_ROUTES.exportLibrary,
    async (route) => {
      const url = new URL(route.request().url());
      asked.push(`${url.pathname}${url.search}`);
      if (asked.length <= refuse) {
        await route.fulfill({ status: HTTP_STATUS.internalServerError, body: '{"error":"the library could not be read"}' });
        return;
      }
      const response = await root.http.request(`${url.pathname}${url.search}`);
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
    },
  );
  return asked;
}

async function openSection(page: Page, root: ServerTestHarness): Promise<void> {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: DEFAULT_APPEARANCE_SETTINGS });
  await routeTrpc(page, serveCorpusProcedures(caller, [...SETTINGS_VIEWER_PROCEDURES, "settings.getUserSettings"]));
}

test("the download reads the dry run first, says what the zip's report will name, then downloads the zip it described", async ({ mount, page }) => {
  await using root = await createServerHarness(ROOT_OPTIONS);
  await openSection(page, root);
  const asked = await routeExport(page, root);
  await mount<typeof SettingsCompositionStory>(STORY, { sectionId: "backup-export", width: 960, paneInset: true });

  await page.getByRole("button", { name: EXPORT_DOWNLOAD_NAME, exact: true }).click();
  const preflight = page.getByRole("group", { name: EXPORT_PREFLIGHT_TITLE, exact: true });
  // A fresh library carries every row as stored, so its report names nothing.
  expect(portableExportReportSchema.parse(await (await root.http.request(DRY_RUN)).json())).toEqual({ notes: [] });
  await expect(preflight.getByText(exportNotesCountLine(0, PORTABLE_EXPORT_REPORT_FILE), { exact: true })).toBeVisible();
  await expect(preflight.getByRole("list", { name: EXPORT_NOTES_LIST_NAME, exact: true })).toHaveCount(0);
  expect(asked).toEqual([DRY_RUN]);

  const zip = page.waitForRequest((request) => request.url().endsWith(PORTABILITY_ROUTES.exportLibrary));
  await preflight.getByRole("button", { name: EXPORT_DOWNLOAD_NAME, exact: true }).click();
  await zip;
  await expect(preflight).toHaveCount(0);
});

test("a dry run that does not read offers a retry and no download, and the retry reads it again", async ({ mount, page }) => {
  await using root = await createServerHarness(ROOT_OPTIONS);
  await openSection(page, root);
  const asked = await routeExport(page, root, 1);
  await mount<typeof SettingsCompositionStory>(STORY, { sectionId: "backup-export", width: 342, paneInset: true });

  await page.getByRole("button", { name: EXPORT_DOWNLOAD_NAME, exact: true }).click();
  const preflight = page.getByRole("group", { name: EXPORT_PREFLIGHT_TITLE, exact: true });
  await expect(preflight.getByRole("status")).toHaveText(EXPORT_PREVIEW_FAILED);
  await expect(preflight.getByRole("button", { name: EXPORT_DOWNLOAD_NAME, exact: true })).toHaveCount(0);

  await preflight.getByRole("button", { name: RETRY_NAME, exact: true }).click();
  await expect(preflight.getByRole("button", { name: EXPORT_DOWNLOAD_NAME, exact: true })).toBeVisible();
  expect(asked).toEqual([DRY_RUN, DRY_RUN]);
});
