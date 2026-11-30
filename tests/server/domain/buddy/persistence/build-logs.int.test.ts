// A buddy session's run logs live exactly as long as the session (D366): deleting the session removes its logs through
// the branch's foreign-key cascade, and another session's logs stay. Storage-subject suite: a deleted session has no
// production read left to show its logs are gone.
// @subject packages/server/src/domain/buddy/persistence/build-logs.ts
// @subject packages/db/src/buddy/schema.ts

import { buddyBuildLogs } from "@orb/db/buddy-schema";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, freshBuddyDb } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { buddyModel } from "../buddy-model.ts";

test("deleting a session removes its run logs and keeps the other session's", { tags: ["slow"], timeout: 60_000 }, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
  const gone = await caller.buddy.startSession({ name: "gone" });
  const kept = await caller.buddy.startSession({ name: "kept" });
  for (const sessionId of [gone.id, gone.id, kept.id]) {
    await root.services.buddy.runWorkbench({ principal, sessionId, script: "echo logged" });
  }
  const logsOf = async (branchId: typeof gone.id): Promise<number> =>
    (await held.db.select({ id: buddyBuildLogs.id }).from(buddyBuildLogs).where(eq(buddyBuildLogs.branchId, branchId))).length;
  expect([await logsOf(gone.id), await logsOf(kept.id)]).toStrictEqual([2, 1]);

  await caller.buddy.deleteSession({ sessionId: gone.id });
  expect([await logsOf(gone.id), await logsOf(kept.id)]).toStrictEqual([0, 1]);
});
