// A section patch whose merge the settings schema rejects is refused, and the stored settings stay as they were: no
// leaf falls back to its default.
// @subject packages/server/src/domain/settings/verbs/update-user-settings-section.ts
// @subject packages/server/src/domain/settings/substrate/merge.ts
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

test.for([
  { leaf: "chat.autoSwipe", section: "chat", patch: { autoSwipe: null } },
  { leaf: "chat.attachmentQuality", section: "chat", patch: { attachmentQuality: "sharp" } },
  { leaf: "databank.retrieval", section: "databank", patch: { retrieval: 7 } },
] as const)("a patch the schema rejects at $leaf is refused and every stored leaf is kept", async ({ section, patch }) => {
  await using root = await createServerHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "profile", patch: { flankCollapsed: true } });
  const before = await caller.settings.getUserSettings();

  await expect(caller.settings.updateUserSettingsSection({ section, patch })).rejects.toMatchObject({ code: "BAD_REQUEST" });

  const after = await caller.settings.getUserSettings();
  expect(after.configUnreadable).toBeNull();
  expect(after.config.profile.flankCollapsed).toBe(true);
  expect(after).toStrictEqual(before);
});

test("a patch the schema accepts still writes beside the refusal", async () => {
  await using root = await createServerHarness();
  const caller = await root.internalCallerFor(root.ownerId);

  await caller.settings.updateUserSettingsSection({ section: "profile", patch: { flankCollapsed: true } });

  const after = await caller.settings.getUserSettings();
  expect(after.configUnreadable).toBeNull();
  expect(after.config.profile.flankCollapsed).toBe(true);
});
