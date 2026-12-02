// @subject packages/server/src/domain/settings/verbs/update-user-settings-section.ts
// @subject packages/server/src/domain/settings/substrate/merge.ts
// A role-preset save is a sequence, not a fresh document: once a named preset is stored, a later Same as chat
// must land as the stored value. The merge used to keep the old arm's `presetId`, the strict union rejected the
// mixed object, and its catch read the choice back as the role defaults (4529).
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

test("Same as chat after a named preset is stored as Same as chat in both role fields", async ({ ids }) => {
  await using root = await createServerHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const choice = { kind: "preset", presetId: ids.typeId(ID_PREFIX.preset) } as const;

  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { preset: choice } });
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { preset: { kind: "same-as-chat" } } });
  expect((await caller.settings.getUserSettings()).config.buddy.preset).toStrictEqual({ kind: "same-as-chat" });

  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { summarizePreset: choice } });
  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { summarizePreset: { kind: "same-as-chat" } } });
  expect((await caller.settings.getUserSettings()).config.seeds.summarizePreset).toStrictEqual({ kind: "same-as-chat" });
});
