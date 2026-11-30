// domain/buddy/persistence/build-logs — the full output of each finished workbench run (D366), one row per run, scoped
// to its session. Every read names the owner and the session, so a log id from another user or another session reads
// as absent. A log goes with its session's branch through the foreign-key cascade, and with its owner through the
// purge; one run's output is bounded by the workbench's output cap.

import type { BuddyDb } from "@orb/db";
import { buddyBuildLogs } from "@orb/db/buddy-schema";
import type { BuddyBranchId, BuddyBuildLogId, UserId } from "@orb/kit/ids";
import type { CommandOutput } from "@orb/kit/output-compression";
import { and, desc, eq } from "drizzle-orm";
import type { WorkspaceOwner } from "./workspace.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface BuildLogScope {
  readonly ownerUserId: UserId;
  readonly branchId: BuddyBranchId;
}

const OUTPUT_COLUMNS = { stdout: buddyBuildLogs.stdout, stderr: buddyBuildLogs.stderr, exitCode: buddyBuildLogs.exitCode };

function outputOf(row: { readonly stdout: Uint8Array; readonly stderr: Uint8Array; readonly exitCode: number }): CommandOutput {
  return { stdout: decoder.decode(row.stdout), stderr: decoder.decode(row.stderr), exitCode: row.exitCode };
}

export async function insertBuildLog(
  db: BuddyDb,
  owner: WorkspaceOwner,
  log: { readonly id: BuddyBuildLogId; readonly branchId: BuddyBranchId; readonly command: string; readonly output: CommandOutput; readonly at: number },
): Promise<void> {
  await db.insert(buddyBuildLogs).values({
    id: log.id,
    ...owner,
    branchId: log.branchId,
    command: log.command,
    stdout: encoder.encode(log.output.stdout),
    stderr: encoder.encode(log.output.stderr),
    exitCode: log.output.exitCode,
    createdAt: log.at,
  });
}

/** The session's latest run of `command`. Ids are minted in order, so they break a tie between equal stamps. */
export async function selectLatestBuildLog(db: BuddyDb, scope: BuildLogScope, command: string): Promise<CommandOutput | undefined> {
  const rows = await db
    .select(OUTPUT_COLUMNS)
    .from(buddyBuildLogs)
    .where(and(eq(buddyBuildLogs.ownerUserId, scope.ownerUserId), eq(buddyBuildLogs.branchId, scope.branchId), eq(buddyBuildLogs.command, command)))
    .orderBy(desc(buddyBuildLogs.createdAt), desc(buddyBuildLogs.id))
    .limit(1);
  const row = rows.at(0);
  return row === undefined ? undefined : outputOf(row);
}

/** The session's latest run of any script: its log id and exit code, for the open state a compaction records. */
export async function selectLatestSessionRun(
  db: BuddyDb,
  scope: BuildLogScope,
): Promise<{ readonly id: BuddyBuildLogId; readonly exitCode: number } | undefined> {
  const rows = await db
    .select({ id: buddyBuildLogs.id, exitCode: buddyBuildLogs.exitCode })
    .from(buddyBuildLogs)
    .where(and(eq(buddyBuildLogs.ownerUserId, scope.ownerUserId), eq(buddyBuildLogs.branchId, scope.branchId)))
    .orderBy(desc(buddyBuildLogs.createdAt), desc(buddyBuildLogs.id))
    .limit(1);
  return rows.at(0);
}

export async function selectBuildLog(db: BuddyDb, scope: BuildLogScope, id: BuddyBuildLogId): Promise<CommandOutput | undefined> {
  const rows = await db
    .select(OUTPUT_COLUMNS)
    .from(buddyBuildLogs)
    .where(and(eq(buddyBuildLogs.id, id), eq(buddyBuildLogs.ownerUserId, scope.ownerUserId), eq(buddyBuildLogs.branchId, scope.branchId)));
  const row = rows.at(0);
  return row === undefined ? undefined : outputOf(row);
}
