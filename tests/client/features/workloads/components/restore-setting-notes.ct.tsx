// A settings backup whose file carries a setting the app cannot read restores everything else, and the import report names that
// setting by the label its own settings pane gives it, with what took its place: a value deep inside a setting reads as that
// setting, a path no setting pane owns reads as the path, and a setting two files reject is named once. The archive goes to a
// real server's bundle route and its import workload runs to the end there, so the report is the production answer, not a scripted one.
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
import type { CorpusPlayback } from "@orb/testkit/iso";
import { createServerHarness, exportLibrary, WORKLOAD_DEADLINE_MS } from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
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

/** The label the catalog gives the setting stored at `section.key`. */
function catalogLabel(section: string, key: string): string {
  const tree: Readonly<Record<string, Readonly<Record<string, CatalogSection>>>> = CONFIG_CATALOG;
  const [leaf] = catalogLeavesOf(CONFIG_CATALOG, { section, key });
  const label = leaf === undefined ? undefined : tree[leaf.group]?.[leaf.sub]?.settings?.[leaf.setting]?.label;
  if (label === undefined) {
    throw new Error(`the catalog has no leaf for ${section}.${key}`);
  }
  return label;
}

const settingsFileSchema = z.looseObject({ settings: z.record(z.string(), z.record(z.string(), z.unknown())) });

interface BrokenSetting {
  readonly section: string;
  readonly key: string;
  readonly value: unknown;
}

/** The account's own settings export with one value made one no setting can hold, in `files` copies of the settings file. */
function withBrokenSetting(bundle: Uint8Array, broken: BrokenSetting, files: number): Uint8Array {
  const repacked: Record<string, Uint8Array> = {};
  let found = 0;
  for (const [path, bytes] of Object.entries(unzipSync(bundle))) {
    if (!path.startsWith("user-settings/")) {
      repacked[path] = bytes;
      continue;
    }
    const file = settingsFileSchema.parse(JSON.parse(strFromU8(bytes)));
    const namespace = file.settings[broken.section];
    if (namespace === undefined) {
      throw new Error(`the settings export carries no ${broken.section} namespace`);
    }
    namespace[broken.key] = broken.value;
    const text = strToU8(JSON.stringify(file));
    for (let copy = 0; copy < files; copy += 1) {
      repacked[copy === 0 ? path : path.replace(/\.json$/u, `-${String(copy + 1)}.json`)] = text;
    }
    found += 1;
  }
  // The positive control on the input: exactly one settings file was in the archive, and it carries the broken value.
  expect(found).toBe(1);
  return zipSync(repacked, { mtime: ENTRY_MTIME });
}

interface Fixtures {
  readonly corpus: CorpusPlayback;
  readonly mount: PlaywrightTestArgs["mount"];
  readonly page: Page;
}

/** Restores the account's settings export with one value broken, in `files` copies of the file, and returns the report's list of unrestored settings. */
async function restoreBroken({ corpus, mount, page }: Fixtures, broken: BrokenSetting, files = 1): Promise<Locator> {
  await using root = await createServerHarness(ROOT_OPTIONS);
  const run = root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  // The first request seeds the owner's starter content in the background, so the backup is taken after it lands.
  await exportLibrary(root);
  await root.settleBackground();
  const bundle = withBrokenSetting(await exportLibrary(root, ["user-settings"]), broken, files);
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
  await expect(page.getByRole("heading", { name: IMPORT_SETTING_NOTES_NAME, exact: true })).toBeVisible({ timeout: WORKLOAD_DEADLINE_MS });
  return page.getByRole("list", { name: IMPORT_SETTING_NOTES_NAME });
}

test("a settings backup with an unreadable setting reports it by its label and says what took its place", async ({ corpus, mount, page }) => {
  const notes = await restoreBroken({ corpus, mount, page }, { section: "chat", key: "autoSwipe", value: null });
  await expect(notes.getByRole("listitem")).toHaveCount(1);
  await expect(notes.getByRole("listitem")).toHaveText(`${catalogLabel("chat", "autoSwipe")}: ${IMPORT_SETTING_NOTE_WORDS.kept}`);
});

test("a rejected value deep inside a setting is reported under that setting's label", async ({ corpus, mount, page }) => {
  const notes = await restoreBroken(
    { corpus, mount, page },
    { section: "chat", key: "attachmentQuality", value: { imageDetail: "sharp", videoMaxResolution: "720" } },
  );
  await expect(notes.getByRole("listitem")).toHaveCount(1);
  await expect(notes.getByRole("listitem")).toHaveText(`${catalogLabel("chat", "attachmentQuality")}: ${IMPORT_SETTING_NOTE_WORDS.kept}`);
});

test("a rejected setting no settings pane owns is reported by its path", async ({ corpus, mount, page }) => {
  // The memory switch is in no catalog leaf, so the report has no label to give it.
  const notes = await restoreBroken({ corpus, mount, page }, { section: "memory", key: "enabled", value: "yes" });
  await expect(notes.getByRole("listitem")).toHaveCount(1);
  await expect(notes.getByRole("listitem")).toHaveText(`memory.enabled: ${IMPORT_SETTING_NOTE_WORDS.kept}`);
});

test("a setting two files in one backup both reject is reported once", async ({ corpus, mount, page }) => {
  const notes = await restoreBroken({ corpus, mount, page }, { section: "chat", key: "autoSwipe", value: null }, 2);
  await expect(notes.getByRole("listitem")).toHaveCount(1);
});
