// Buddy seeds plant the one build state no verb can write: a build row whose end never landed. A build that runs
// in-process always stamps its row when it ends (`persistence/builds.ts:132-143`), so only a crash between the run and
// that write leaves it open. The seed is named for the state rather than for the table: the memory timer must refuse to
// draw a session whose latest build never ended, and no production door leaves that row behind on purpose.
//
// One statement, not a read and a write: the seed tier may not read a row and hand it on (Spine-Testing §9), so the
// latest build's identity is copied inside the insert itself.

import type { BuddyDb } from "@orb/db";
import { buddyBuilds } from "@orb/db/buddy-schema";
import type { BuddyBranchId, WorkloadId } from "@orb/kit/ids";
import { sql } from "drizzle-orm";

/** Leave the branch a build row with no outcome and no end, as a crash before the end write does. It copies the
 *  session's latest build and takes the next ordinal, so the row is the session's newest. */
export async function seedOpenBuddyBuild(
  db: BuddyDb,
  params: { readonly branchId: BuddyBranchId; readonly workloadId: WorkloadId; readonly at: number },
): Promise<void> {
  await db.run(sql`
    INSERT INTO ${buddyBuilds} (workload_id, owner_user_id, agent_user_id, branch_id, start_seq, ordinal, preamble, outcome, ended_at, created_at)
    SELECT ${params.workloadId}, owner_user_id, agent_user_id, branch_id, start_seq, ordinal + 1, preamble, NULL, NULL, ${params.at}
    FROM ${buddyBuilds}
    WHERE branch_id = ${params.branchId}
    ORDER BY ordinal DESC
    LIMIT 1
  `);
}
