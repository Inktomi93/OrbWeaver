// A settings backup whose file carries a setting the app cannot read restores everything else, and the import report names that
// setting by the label its own settings pane gives it, with what took its place. The archive goes to a real server's bundle route
// and its import workload runs to the end there, so the report is the production answer, not a scripted one.
// @subject packages/client/src/features/workloads/components/import-report-summary.tsx
// @subject packages/client/src/features/workloads/lib/import-setting-notes.ts
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { importStartedSchema } from "@orb/contracts/import";
import { PORTABILITY_ROUTES } from "@orb/contracts/portability";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { CatalogSection } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG, catalogLeavesOf } from "@orb/contracts/settings-catalog";
import { routeAuthConfig, routeOrbSocket, routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness, exportLibrary, WORKLOAD_DEADLINE_MS } from "@orb/testkit/node/composed";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";
import { IMPORT_SETTING_NOTE_WORDS, IMPORT_SETTING_NOTES_NAME } from "#client/features/workloads/lib/import-library-names.ts";
import { IMPORT_CONFIRM_NAMES } from "#client/features/workloads/lib/portability-model.ts";
import type { ImportPreviewStory } from "./_import-preview-stories.tsx";

const STORY = "tests/client/features/workloads/components/_import-preview-stories/ImportPreviewStory";
const ROOT_OPTIONS = {
  env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
  physicalPeer: () => "127.0.0.1",
  startJobs: false,
} as const;
// fflate's DOS date reads local time and refuses the epoch, so every entry carries a mid-year stamp.
const ENTRY_MTIME = Date.UTC(2024, 5, 15);

/** The label the catalog gives the setting stored at `chat.autoSwipe`. */
function autoSwipeLabel(): string {
  const tree: Readonly<Record<string, Readonly<Record<string, CatalogSection>>>> = CONFIG_CATALOG;
  const [leaf] = catalogLeavesOf(CONFIG_CATALOG, { section: "chat", key: "autoSwipe" });
  const label = leaf === undefined ? undefined : tree[leaf.group]?.[leaf.sub]?.settings?.[leaf.setting]?.label;
  if (label === undefined) {
    throw new Error("the catalog has no leaf for chat.autoSwipe");
  }
  return label;
}

const settingsFileSchema = z.looseObject({ settings: z.looseObject({ chat: z.record(z.string(), z.unknown()) }) });

/** The account's own settings export with `chat.autoSwipe` made a value no setting can hold. */
function withBrokenAutoSwipe(bundle: Uint8Array): Uint8Array {
  const repacked: Record<string, Uint8Array> = {};
  let broken = 0;
  for (const [path, bytes] of Object.entries(unzipSync(bundle))) {
    if (!path.startsWith("user-settings/")) {
      repacked[path] = bytes;
      continue;
    }
    const file = settingsFileSchema.parse(JSON.parse(strFromU8(bytes)));
    file.settings.chat["autoSwipe"] = null;
    repacked[path] = strToU8(JSON.stringify(file));
    broken += 1;
  }
  // The positive control on the input: exactly one settings file was in the archive and carries the broken value.
  expect(broken).toBe(1);
  return zipSync(repacked, { mtime: ENTRY_MTIME });
}

test("a settings backup with an unreadable setting reports it by its label and says what took its place", async ({ corpus, mount, page }) => {
  await using root = await createServerHarness(ROOT_OPTIONS);
  const run = root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  // The first request seeds the owner's starter content in the background, so the backup is taken after it lands.
  await exportLibrary(root);
  await root.settleBackground();
  const bundle = withBrokenAutoSwipe(await exportLibrary(root, ["user-settings"]));
  await routeAuthConfig(page, corpus.auth.signedInConfig);
  await routeTrpc(page, {
    ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), [
      "settings.getUserSettings",
      ...SETTINGS_VIEWER_PROCEDURES,
      "workloads.list",
      "workloads.get",
    ]),
    "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "workloads" ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "workloads" ? null : trpcError({ code: "NOT_FOUND" })),
  });
  await routeOrbSocket(page, { dropConnectionCount: Number.MAX_SAFE_INTEGER, frames: () => Promise.resolve([]) });
  await page.route(`**${PORTABILITY_ROUTES.importBundle}`, async (route) => {
    const incoming = route.request();
    const upload = incoming.postDataBuffer();
    const answer = await root.http.request(
      new Request(`http://127.0.0.1${PORTABILITY_ROUTES.importBundle}`, {
        method: "POST",
        headers: incoming.headers(),
        body: upload === null ? null : new Uint8Array(upload),
      }),
    );
    const body = Buffer.from(await answer.arrayBuffer());
    await run(importStartedSchema.parse(JSON.parse(body.toString("utf8"))).workloadId, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
    await route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body });
  });
  await mount<typeof ImportPreviewStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}), namedFrom: "chat" });

  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "backup.zip", mimeType: "application/zip", buffer: Buffer.from(bundle) });
  const answered = page.waitForResponse((response) => response.url().endsWith(PORTABILITY_ROUTES.importBundle), { timeout: WORKLOAD_DEADLINE_MS });
  await page.getByRole("button", { name: IMPORT_CONFIRM_NAMES.file, exact: true }).click();
  await answered;

  // The list's name is a visible heading, so a sighted reader sees what the lines are before reading them.
  await expect(page.getByRole("heading", { name: IMPORT_SETTING_NOTES_NAME, exact: true })).toBeVisible();
  const notes = page.getByRole("list", { name: IMPORT_SETTING_NOTES_NAME });
  await expect(notes.getByRole("listitem")).toHaveCount(1);
  await expect(notes.getByRole("listitem")).toHaveText(`${autoSwipeLabel()}: ${IMPORT_SETTING_NOTE_WORDS.kept}`);
});
