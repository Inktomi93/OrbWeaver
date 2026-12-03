// @subject packages/server/src/domain/automation/verbs/check-rule-update.ts
// @subject packages/server/src/domain/automation/verbs/check-rule-from-preset.ts
// A dry run answers what the write door would refuse and, when it would write, returns the plan without writing:
// a tune is judged against the row's own fingerprint and place, and a preset mint against the preset's scope and
// the room's host gate.

import { automationRuleEditableOf, automationRuleFingerprint } from "@orb/contracts/automation";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, seedCorpusActors } from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";

test("a tune's dry run passes on the row it read and refuses a moved row or a place the row does not watch, writing nothing", async () => {
  await using root = await createServerHarness();
  const { owner } = await seedCorpusActors(root);
  const { chat } = await root.services.chat.startChat({ principal: owner, characterIds: [], opening: "none" });
  const rule = await enabledRule(root, {
    chatId: chat.id,
    name: "Dry-run tune",
    trigger: { bus: "chat", type: "chatOpened" },
    actions: [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }],
  });
  const [created] = await root.services.automation.listRules({ principal: owner, chatId: chat.id });
  const row = present(created);
  const readAt = {
    principal: owner,
    ruleId: rule.id,
    chatId: chat.id,
    fingerprint: automationRuleFingerprint(row),
    ...automationRuleEditableOf(row),
  };

  // The positive control: the row still reads the way the proposal names it, so the update door would write it.
  expect(await root.services.automation.checkRuleUpdate(readAt)).toBeNull();

  // The row moves the way the user's own editor moves it after the proposal was read.
  const edited = { ...automationRuleEditableOf(row), cooldownSeconds: row.cooldownSeconds + 1 };
  await root.services.automation.updateRule({ principal: owner, ruleId: rule.id, ...edited, timeZone: UTC_TIME_ZONE });
  // The fingerprint is now stale while the place still agrees, so this can only be the stale refusal.
  expect(await root.services.automation.checkRuleUpdate(readAt)).not.toBeNull();

  // The same tune against the moved row: a fresh fingerprint still refuses a place the row does not watch, and the
  // same fresh fingerprint with the row's own place passes — the two differ in nothing else.
  const [moved] = await root.services.automation.listRules({ principal: owner, chatId: chat.id });
  const movedRow = present(moved);
  const movedAt = { ...readAt, ...automationRuleEditableOf(movedRow), fingerprint: automationRuleFingerprint(movedRow) };
  expect(await root.services.automation.checkRuleUpdate({ ...movedAt, chatId: null })).not.toBeNull();
  expect(await root.services.automation.checkRuleUpdate(movedAt)).toBeNull();

  // Neither dry run wrote: the row is still the user's own edit.
  const [after] = await root.services.automation.listRules({ principal: owner, chatId: chat.id });
  expect(after).toMatchObject({ cooldownSeconds: edited.cooldownSeconds });
});

test("a preset's dry run plans the set the mint writes, and refuses the other scope or a caller outside the room", async () => {
  await using root = await createServerHarness();
  const { owner, secondUserId } = await seedCorpusActors(root);
  const { chat } = await root.services.chat.startChat({ principal: owner, characterIds: [], opening: "none" });

  const globalCheck = await root.services.automation.checkRuleFromPreset({ principal: owner, presetId: "livingLibrary", chatId: null });
  expect(globalCheck.ok).toBe(true);
  if (!globalCheck.ok) {
    throw new Error(`the global preset's dry run refused: ${globalCheck.refusal}`);
  }
  expect(globalCheck.rules).toHaveLength(1);
  expect(globalCheck.rules[0]).toMatchObject({
    name: "Living library",
    trigger: { bus: "domain", type: "character.updated" },
  });

  // A global preset handed a room, and a chat preset handed no room, are both refused: the scope is the one thing a
  // rule must never be surprised about.
  expect(await root.services.automation.checkRuleFromPreset({ principal: owner, presetId: "livingLibrary", chatId: chat.id })).toMatchObject({ ok: false });
  expect(await root.services.automation.checkRuleFromPreset({ principal: owner, presetId: "pacingNudge", chatId: null })).toMatchObject({ ok: false });

  // The chat preset's dry run runs the mint's own host gate: a caller outside the room is refused, its host is not.
  const outsider = await root.principalFor(secondUserId);
  expect(await root.services.automation.checkRuleFromPreset({ principal: outsider, presetId: "pacingNudge", chatId: chat.id })).toMatchObject({ ok: false });
  const chatCheck = await root.services.automation.checkRuleFromPreset({ principal: owner, presetId: "pacingNudge", chatId: chat.id });
  expect(chatCheck).toMatchObject({ ok: true, rules: [{ name: "Periodic pacing nudge" }] });

  // No dry run minted a row.
  expect(await root.services.automation.listOwnerRules({ principal: owner })).toEqual([]);

  // The plan is the mint's own set, field for field: the preview is the row the approval would write.
  const [minted] = await root.services.automation.createRuleFromPreset({ principal: owner, presetId: "livingLibrary", chatId: null, timeZone: UTC_TIME_ZONE });
  const mintedEditable = automationRuleEditableOf(present(minted));
  expect(globalCheck.rules[0]).toEqual({
    name: mintedEditable.name,
    description: mintedEditable.description,
    trigger: mintedEditable.trigger,
    predicateCel: mintedEditable.predicateCel,
    actions: mintedEditable.actions,
    cooldownSeconds: mintedEditable.cooldownSeconds,
    maxFiresPerHour: mintedEditable.maxFiresPerHour,
  });
});
