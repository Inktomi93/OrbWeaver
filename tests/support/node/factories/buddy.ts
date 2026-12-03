// Buddy seeds plant state a verb cannot produce on demand: a build row whose end never landed, and one record entry
// of a kind the build path writes only after real work. A build that runs in-process always stamps its row when it
// ends (`persistence/builds.ts:132-143`), so only a crash between the run and that write leaves it open. The build seed
// is named for the state rather than for the table: the memory timer must refuse to draw a session whose latest build
// never ended, and no production door leaves that row behind on purpose.
//
// One statement, not a read and a write: the seed tier may not read a row and hand it on (Spine-Testing §9), so the
// row's owner columns are copied inside the insert itself.

import type { BuddyDb, Db } from "@orb/db";
import { buddies } from "@orb/db";
import { buddyBranches, buddyBuilds, buddyLoopEntries, buddySnapshots } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId, WorkloadId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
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

/** Append one record entry to the session, as a step writes it. A compaction inside a build needs a small window, a
 *  full fill and a summary reply to stage for real, so the pane read's count of a compaction among a build's turns is
 *  proven from the row shape the build path writes. The body is validated by the domain's own reader on the way out. */
export async function seedBuddyLoopEntry(
  db: BuddyDb,
  params: { readonly branchId: BuddyBranchId; readonly seq: number; readonly body: JsonValue; readonly at: number },
): Promise<void> {
  await db.run(sql`
    INSERT INTO ${buddyLoopEntries} (owner_user_id, agent_user_id, branch_id, seq, body, created_at)
    SELECT owner_user_id, agent_user_id, id, ${params.seq}, ${JSON.stringify(params.body)}, ${params.at}
    FROM ${buddyBranches}
    WHERE id = ${params.branchId}
  `);
}

/** Remove the companion row a hatch minted, as a restore that drops it or a fault between the mint and its companion
 *  write does: the agent principal survives with no row, which the companion verbs call a broken store. A later hatch
 *  would write one, so no production verb leaves the state on purpose. The companion lives in the main database, not
 *  the buddy one. */
export async function seedMissingBuddyCompanion(db: Db, agentUserId: UserId): Promise<void> {
  await db.run(sql`DELETE FROM ${buddies} WHERE agent_user_id = ${agentUserId}`);
}

/** Fill a workspace to `cap` snapshot rows, as years of builds leave it, so the next commit is the one past the cap.
 *  The count, the branch's owner columns and the rows are one statement; no build writes 20,000 snapshots in a test,
 *  and the cap reader only counts them. */
export async function seedSnapshotsToCap(db: BuddyDb, params: { readonly branchId: BuddyBranchId; readonly cap: number }): Promise<void> {
  await db.run(sql`
    INSERT INTO ${buddySnapshots} (id, owner_user_id, agent_user_id, message, kind, author_user_id, created_at)
    WITH branch AS (SELECT owner_user_id, agent_user_id FROM ${buddyBranches} WHERE id = ${params.branchId}),
      held AS (SELECT count(*) AS n FROM ${buddySnapshots} WHERE owner_user_id = (SELECT owner_user_id FROM branch)),
      fill(i) AS (SELECT 1 WHERE (SELECT n FROM held) < ${params.cap} UNION ALL SELECT i + 1 FROM fill WHERE i < ${params.cap} - (SELECT n FROM held))
    SELECT 'cap-snapshot-' || i, branch.owner_user_id, branch.agent_user_id, 'seed', 'build', branch.agent_user_id, 0 FROM fill, branch
  `);
}
