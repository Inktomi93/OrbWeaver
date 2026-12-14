// @subject packages/server/src/entry/http/export.ts
// @subject packages/server/src/domain/assets/persistence/asset-refs.ts
// A whole-library export over an unreadable settings blob still delivers the library, and its report names the row it
// left out. The blob's text is not JSON, so the asset reference scan cannot read its pins; the export passes over that
// row because the settings entity leaves it out, while a sweep that deletes bytes keeps refusing on it.
import { PORTABLE_EXPORT_CARRY } from "@orb/contracts/portability";
import { VERSIONED_PARSE_FAILURES } from "@orb/contracts/versioned-config";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { plantForeignSettingsBytes, readLibraryExport, signedInBox } from "@orb/testkit/node/composed";
import { PORTABLE_USER_SETTINGS_ITEM } from "#server/domain/settings/substrate/index.ts";
import { STORED_CONFIG_UNREADABLE } from "#server/primitives/stored-config/index.ts";

const NOT_JSON = '{"profile": {"flankCol';

async function seedSettingsRow(box: ServerTestHarness, userId: Awaited<ReturnType<ServerTestHarness["actor"]>>["id"]): Promise<void> {
  await box.services.settings.updateUserSettingsSection({
    principal: await box.principalFor(userId),
    input: { section: "profile", patch: { flankCollapsed: true } },
  });
}

test("a whole-library export over an unreadable settings blob delivers the library and names the settings it left out", async () => {
  await using box = await signedInBox();
  await seedSettingsRow(box, box.ownerId);
  // Positive control: the intact library exports whole, with no report.
  expect((await readLibraryExport(box)).report).toBeNull();

  await plantForeignSettingsBytes(box, box.ownerId, NOT_JSON);
  const { report } = await readLibraryExport(box);
  expect(report).toEqual({
    notes: [
      {
        kind: "user-settings",
        rowId: null,
        item: PORTABLE_USER_SETTINGS_ITEM,
        code: STORED_CONFIG_UNREADABLE,
        failure: VERSIONED_PARSE_FAILURES.notJson,
        carried: PORTABLE_EXPORT_CARRY.leftOut,
      },
    ],
  });
});

test("another account's unreadable settings blob does not stop or mark the owner's export", async () => {
  await using box = await signedInBox();
  await seedSettingsRow(box, box.ownerId);
  const other = await box.actor();
  await seedSettingsRow(box, other.id);
  await plantForeignSettingsBytes(box, other.id, NOT_JSON);

  expect((await readLibraryExport(box)).report).toBeNull();
});
