// A draft row this build cannot read is reported and never applied. Storage-subject suite: no door writes a draft whose
// stored text is not JSON (the write op stores only what its kind's parse admitted), so the case damages the stored text
// the way another build or a bad disk would, and reads it back through the user's own review and approval doors.
// @subject packages/server/src/domain/buddy/verbs/drafts.ts
// @subject packages/server/src/domain/buddy/persistence/drafts.ts

import { buddyDrafts } from "@orb/db/buddy-schema";
import { UnreadableJsonText } from "@orb/kit/json";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, freshBuddyDb } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";

const SETTINGS_DRAFT = { changes: [{ section: "chat", key: "enterSends", value: false }] };
// Text no JSON parse reads, so the column hands the verb an unreadable value.
const DAMAGED = new UnreadableJsonText("{not json");

test("a draft whose stored text is unreadable is an issue that names it, is never applied, and stays waiting", async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const principal = await root.principalFor(member.id);
  await caller.buddy.hatch({ connectionId: await buddyModel(caller) });
  await caller.buddy.setGrants({ actions: ["settings"] });

  const damaged = await root.services.buddy.writeDraft({ principal, kind: "settings", value: SETTINGS_DRAFT });
  const intact = await root.services.buddy.writeDraft({ principal, kind: "settings", value: SETTINGS_DRAFT });
  if (damaged.kind !== "stored" || intact.kind !== "stored") {
    throw new Error("the drafts were refused");
  }
  await held.db.update(buddyDrafts).set({ value: DAMAGED }).where(eq(buddyDrafts.id, damaged.draftId));

  // The intact draft still reaches a card beside the issue, so the unreadable one costs the review nothing else.
  const review = await caller.buddy.reviewDrafts();
  expect(review.drafts).toMatchObject([{ kind: "settings", path: intact.draftId }]);
  expect(review.issues).toHaveLength(1);
  expect(review.issues[0]).toContain(damaged.draftId);

  await expect(caller.buddy.applyDrafts({ draftIds: [damaged.draftId], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused },
  });
  expect((await caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  expect(await held.db.select({ id: buddyDrafts.id }).from(buddyDrafts).where(eq(buddyDrafts.id, damaged.draftId))).toHaveLength(1);

  // The control: the intact draft applies, so the refusal above was the damaged text's.
  expect((await caller.buddy.applyDrafts({ draftIds: [intact.draftId], timeZone: UTC_TIME_ZONE })).applied).toEqual([intact.draftId]);
  expect((await caller.settings.getUserSettings()).config.chat.enterSends).toBe(false);
});
