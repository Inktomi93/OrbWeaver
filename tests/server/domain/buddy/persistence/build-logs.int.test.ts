// A buddy session's run logs live exactly as long as the session (D366): deleting the session removes its logs through
// the branch's foreign-key cascade, and another session's logs stay. Storage-subject suite: a deleted session has no
// production read left to show its logs are gone.
// @subject packages/server/src/domain/buddy/persistence/build-logs.ts
// @subject packages/db/src/buddy/schema.ts
// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts

import { buddyBuildLogs } from "@orb/db/buddy-schema";
import { expect, test } from "@orb/testkit/node";
import type { DbFault, ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshBuddyDb, refuseWrites, withheldTable } from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { eq } from "drizzle-orm";
import { RUN_CHANGES } from "#workbench/commands.ts";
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

type BuddyDb = Awaited<ReturnType<typeof freshBuddyDb>>["db"];
type Finished = Extract<WorkbenchRunResult, { readonly kind: "finished" }>;

// A member's buddy on its first session, holding the grant a finished run's own work needs, and the verb that runs one
// script there.
async function buddyOn(root: ServerTestHarness): Promise<{ readonly run: (script: string) => Promise<Finished> }> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  // `workspace-write` is what the closing commit needs, as a script's own `git commit` does.
  await caller.buddy.hatch({ grants: [RUN_CHANGES.action], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
  const { id } = await caller.buddy.startSession({ name: "logged" });
  return {
    run: async (script): Promise<Finished> => {
      const result = await root.services.buddy.runWorkbench({ principal, sessionId: id, script });
      if (result.kind !== "finished") {
        throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
      }
      return result;
    },
  };
}

// The output log is observability: a fault in it costs the log, never a finished run's work. Each port the run reaches
// gets its own case, so a fix that contains only one of them fails here.
const LOG_FAULTS = {
  "a log write the store refuses": (db: BuddyDb): Promise<DbFault> =>
    refuseWrites(db, { table: buddyBuildLogs, event: "INSERT", message: "the build-log store is unavailable" }),
  "a log store whose table is missing": (db: BuddyDb): Promise<DbFault> => withheldTable(db, buddyBuildLogs),
} satisfies Record<string, (db: BuddyDb) => Promise<DbFault>>;

test.for(Object.entries(LOG_FAULTS))(
  "%s costs the log and never the run: its work commits and the fault is reported",
  {
    tags: ["slow"],
    timeout: 60_000,
  },
  async ([, arm]) => {
    using held = await freshBuddyDb();
    // The runner's floor is silent (`env.ts`), so the root the fault line is read from must be raised to hear it.
    await using root = await createServerHarness({ buddyDb: held.db, logLevel: "warn" });
    const buddy = await buddyOn(root);
    await using fault = await arm(held.db);

    const logged = await buddy.run("echo kept > kept.txt");
    expect(logged.logId).toBeUndefined();
    expect(logged.changes.written.has("kept.txt")).toBe(true);
    // The fault is the run's record, not a silent drop: the host log names the fault it contained.
    expect(root.observability.logLines().some((line) => line.includes("a workbench host fault"))).toBe(true);

    await fault.lift();
    // The closing commit ran on the faulting run: the next run is seeded from the snapshot it made.
    expect((await buddy.run("cat kept.txt")).stdout).toBe("kept\n");
  },
);
