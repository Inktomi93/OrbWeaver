// @subject packages/client/src/features/credentials/components/credential-key-row.tsx
// A saved key's row says when the key was added, and when it was last changed once it has been replaced. Production entry: the Saved keys section over
// a composed server whose keys are added and replaced through the production verbs on a frozen clock. Layer: Playwright CT. Red: a row with no stamp, or
// a replaced key that still reads as when it was added.

import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { createTimeLib, MS_PER_DAY, UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { CREATED_STAMP_LEAD, EDITED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { CredentialActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/CredentialActionGroupsStory";
const UNTOUCHED_LABEL = "Untouched key";
const ROTATED_LABEL = "Rotated key";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
] as const;

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test.use({ viewport: { width: 1280, height: 900 } });

test("a saved key says when it was added, and when it was last replaced once it has been", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const untouched = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: "synthetic-untouched-key", label: UNTOUCHED_LABEL });
  const rotated = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: "synthetic-rotated-key", label: ROTATED_LABEL });
  root.clock.advance(MS_PER_DAY * 3);
  await caller.credentials.replace({ credentialId: rotated.id, key: "synthetic-rotated-key-two" });
  const keys = await caller.credentials.list();
  const replaced = keys.find((key) => key.id === rotated.id);
  const added = keys.find((key) => key.id === untouched.id);
  if (replaced === undefined || added === undefined) {
    throw new Error("The server lists both keys it was given");
  }
  expect(replaced.updatedAt).toBeGreaterThan(replaced.createdAt);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof CredentialActionGroupsStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });

  const rows = page.locator('[data-slot="list-row-root"]');
  await expect(rows.filter({ hasText: UNTOUCHED_LABEL })).toContainText(`${CREATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(added.createdAt)}`);
  await expect(rows.filter({ hasText: ROTATED_LABEL })).toContainText(`${EDITED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(replaced.updatedAt)}`);
  await expect(rows.filter({ hasText: ROTATED_LABEL })).not.toContainText(CREATED_STAMP_LEAD);
});
