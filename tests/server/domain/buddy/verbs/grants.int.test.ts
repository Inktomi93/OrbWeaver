// `familiar.grants` reads the actions the caller approved for their own familiar (D60), through the composed root and the tRPC
// door. A hatch seeds none, `setGrants` replaces the whole set, and the read answers in the tuple's order. Each user
// reads their own familiar's set; before the hatch and while the instance switch is off the read refuses by name.
// @subject packages/server/src/domain/buddy/verbs/set-grants.ts

import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";

test("grants reads back what the caller approved, and each user reads only their own familiar's set", async () => {
  await using root = await createServerHarness();
  const mine = await root.internalCallerFor((await root.actor()).id);
  const theirs = await root.internalCallerFor((await root.actor()).id);
  await expect(mine.buddy.grants()).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });

  await mine.buddy.hatch({ grants: [], connectionId: await buddyModel(mine) });
  await theirs.buddy.hatch({ grants: [], connectionId: await buddyModel(theirs) });
  expect(await mine.buddy.grants()).toStrictEqual([]);

  // Asked out of order, answered in the tuple's order.
  await mine.buddy.setGrants({ actions: ["test-run", "workspace-write"] });
  await theirs.buddy.setGrants({ actions: ["settings"] });
  expect(await mine.buddy.grants()).toStrictEqual(["workspace-write", "test-run"]);
  expect(await theirs.buddy.grants()).toStrictEqual(["settings"]);

  // The whole set is replaced: an action left out is revoked.
  await mine.buddy.setGrants({ actions: [] });
  expect(await mine.buddy.grants()).toStrictEqual([]);
  expect(await theirs.buddy.grants()).toStrictEqual(["settings"]);
});

test("grants refuses while the instance switch is off", async () => {
  await using root = await createServerHarness();
  const admin = await root.internalCallerFor(root.ownerId);
  const caller = await root.internalCallerFor((await root.actor()).id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  expect(await caller.buddy.grants()).toStrictEqual([]);
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await expect(caller.buddy.grants()).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
});
