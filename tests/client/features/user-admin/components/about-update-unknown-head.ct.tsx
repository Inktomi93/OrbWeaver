// @subject packages/client/src/features/user-admin/components/about-section.tsx
// The About update check, when it cannot compare this build to upstream: the verdict says why and also says what the upstream holds, when
// the probe read it. A check that read nothing says only why.

import { createTimeLib, UTC_TIME_ZONE } from "@orb/kit/time";
import type { UpdateCheck, Upstream } from "@orb/kit/version-identity";
import type { SettingsCompositionStory } from "@orb/testkit/browser";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { upstreamHeadLabel } from "#client/features/user-admin/lib/user-admin-names.ts";

const STORY = "tests/support/browser/ct-settings-composition-stories/SettingsCompositionStory";
// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });
const NO_LOCAL_COMMIT = "this build carries no commit, so it cannot be compared to upstream";

const MAIN_HEAD: Upstream = { channel: "main", commit: "0123456789abcdef", short: "0123456", committedAt: "2026-01-02T03:04:05Z" };
const LATEST_RELEASE: Upstream = { channel: "stable", version: "0.9.2", publishedAt: "2026-02-03T04:05:06Z" };

for (const [name, head] of [
  ["a main head", MAIN_HEAD],
  ["the latest release", LATEST_RELEASE],
] as const) {
  test(`an unknown verdict that read ${name} says what upstream holds`, async ({ mount, page }) => {
    const check: UpdateCheck = { status: "unknown", reason: NO_LOCAL_COMMIT, remote: head };
    await using root = await createCorpusHarness();
    const caller = await root.internalCallerFor(root.ownerId);
    await routeTrpc(page, { ...serveCorpusProcedures(caller, [...SETTINGS_VIEWER_PROCEDURES, "settings.getUserSettings"]), "settings.checkForUpdate": check });
    await mount<typeof SettingsCompositionStory>(STORY, { sectionId: "about-updates", width: 1024 });
    await page.getByRole("button", { name: /^check for updates$/iu }).click();
    await expect(page.getByText(NO_LOCAL_COMMIT, { exact: true })).toBeVisible();
    await expect(page.getByText(upstreamHeadLabel(head, VIEWER_TIME.formatDate), { exact: true })).toBeVisible();
  });
}

test("an unknown verdict that read no upstream says only why", async ({ mount, page }) => {
  const reason = "GitHub did not answer";
  const check: UpdateCheck = { status: "unknown", reason, remote: null };
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  await routeTrpc(page, { ...serveCorpusProcedures(caller, [...SETTINGS_VIEWER_PROCEDURES, "settings.getUserSettings"]), "settings.checkForUpdate": check });
  await mount<typeof SettingsCompositionStory>(STORY, { sectionId: "about-updates", width: 1024 });
  await page.getByRole("button", { name: /^check for updates$/iu }).click();
  await expect(page.getByText(reason, { exact: true })).toBeVisible();
  await expect(page.getByText(upstreamHeadLabel(MAIN_HEAD, VIEWER_TIME.formatDate), { exact: true })).toHaveCount(0);
  await expect(page.getByText(upstreamHeadLabel(LATEST_RELEASE, VIEWER_TIME.formatDate), { exact: true })).toHaveCount(0);
});
