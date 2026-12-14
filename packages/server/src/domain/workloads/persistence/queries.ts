// domain/workloads/persistence/queries — all `workloads`-table access. Claim is idempotent (status-guarded
// UPDATE; a race loser updates 0 rows). The state machine is linear (terminal transitions are status-guarded
// and report whether they moved the row — no terminal→terminal). `nextRunnableWorkload` is LANE-SCOPED (one
// poll loop per execution lane, so a long sweep never head-blocks an interactive row), enforces the
// `scheduledAt` DEFERRAL gate (a future-dated "Run at" row is not even in the head window until its instant),
// tolerates poison rows (unrecognized kind OR unparseable params → failed in place, never starves the queue)
// and enforces DAG dependsOn ordering (a dep still active → skip; any non-success terminal or absent dep →
// fail with `dependency_failed`) and the cross-kind exclusion (a kind it excludes in flight → skip; the claim
// re-judges it in the same UPDATE, so two replicas cannot both start). Its scan is cursor-paged through the
// complete due queue — the page size bounds each read, never admission — and reports each successful fail-in-place through an injected sink
// after the UPDATE settles. The engine owns the canonical bus emission; persistence remains bus-free.
//
// The READ path is poison-VISIBLE where the dispatch path is poison-refusing: `readRow` surfaces an
// unparseable-params row as `{params: null, poison: true}` (a visibly-broken, cancel/retry-able row) instead
// of silently dropping it, while `nextRunnableWorkload` returns only `WorkloadRunnableRow`s. A stored result that no
// longer parses makes its row poison too, is left out of the view and is logged once with its row id, never its
// content. The runner refuses to store such a result, so a row read this way was written by another build.
//
// A TRANSIENT row (`workloads.transient`, stamped at enqueue from the contribution's `transientFor`) is never listed,
// only read by id, and is deleted once terminal: when the owner's next row of the kind ends, and at boot.

import type {
  CancelWorkloadResult,
  WorkloadError,
  WorkloadKind,
  WorkloadLane,
  WorkloadProgress,
  WorkloadRowAnyKind,
  WorkloadRunnableRow,
  WorkloadStatus,
} from "@orb/contracts/workloads";
import { ACTIVE_WORKLOAD_STATUSES, WORKLOAD_KINDS, WORKLOAD_LIST_MAX_LIMIT, workloadRowBaseSchema } from "@orb/contracts/workloads";
import type { Db } from "@orb/db";
import { workloads } from "@orb/db";
import type { UserId, WorkloadId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, exists, getTableColumns, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import type { ActiveWorkloadRow } from "#src/ports/workloads.ts";
import type { WorkloadContributions } from "../contract/contribution.ts";
import type { ListWorkloadsParams } from "../contract/params.ts";
import type {
  AuthorizeWorkloadRead,
  WorkloadBootOrphanRow,
  WorkloadClaim,
  WorkloadDecodedRow,
  WorkloadInFlightRow,
  WorkloadQueueFailureSink,
  WorkloadReads,
  WorkloadTerminalWrite,
  WorkloadTextRow,
} from "../contract/workload-row.ts";
import { releaseUnrun } from "../substrate/params.ts";
import { workloadResultSchemaOf } from "../substrate/views.ts";

// The terminal states `markTerminal` may stamp (an in-flight → terminal flip).
const TERMINAL_STATUSES = ["succeeded", "failed", "cancelled", "worker_died"] as const satisfies readonly WorkloadStatus[];
type TerminalStatus = (typeof TERMINAL_STATUSES)[number];

const isTerminalStatus = (status: WorkloadStatus): status is TerminalStatus => (TERMINAL_STATUSES as readonly WorkloadStatus[]).includes(status);

// The only terminal a dependency may reach for the dependent to run; any other terminal is a dependency failure.
const TERMINAL_SUCCESS_STATUS = "succeeded" as const satisfies WorkloadStatus;

const DEPENDENCY_FAILED_MESSAGE = "a dependency did not succeed (a non-success terminal, or an absent dependency) — the dependent cannot run";

/** The verdict for a dependent's `dependsOn` set: `ready` (all deps succeeded), `waiting` (at least one dep
 *  still active), `failed` (fail-fast — a single failed/absent dep short-circuits even if others are active). */
const DEPENDENCY_GATES = ["ready", "waiting", "failed"] as const;
type DependencyGate = (typeof DEPENDENCY_GATES)[number];

/** The dependency rows visible to one workload owner. This predicate is the shared authority rung for both
 *  admission and scheduling: a persisted edge is admitted only through this scope, and the later gate reads
 *  through the same scope instead of trusting the caller-authored id as a capability. */
async function loadScopedDependencyStatuses(
  db: Db,
  dependsOn: readonly WorkloadId[],
  ownerId: UserId | null,
): Promise<readonly { readonly id: WorkloadId; readonly status: WorkloadStatus }[]> {
  // every arm is scoped — the dependent row's owner by `eq(workloads.ownerId, ownerId)`, or a system workload's ownerless dependencies by `isNull(workloads.ownerId)` when that resolved owner is null. Ends if the null arm admits owned rows.
  return await db
    .select({ id: workloads.id, status: workloads.status })
    .from(workloads)
    .where(and(inArray(workloads.id, [...dependsOn]), ownerId === null ? isNull(workloads.ownerId) : eq(workloads.ownerId, ownerId)));
}

/** The first absent-or-foreign dependency, collapsed to one answer so the enqueue door cannot become an
 *  existence oracle. `undefined` means every id exists inside the dependent row's resolved owner scope. */
export async function findUnavailableWorkloadDependency(db: Db, dependsOn: readonly WorkloadId[], ownerId: UserId | null): Promise<WorkloadId | undefined> {
  if (dependsOn.length === 0) {
    return;
  }
  const rows = await loadScopedDependencyStatuses(db, dependsOn, ownerId);
  return dependsOn.find((id) => !rows.some((row) => row.id === id));
}

async function resolveDependencyGate(db: Db, dependsOn: readonly WorkloadId[], ownerId: UserId | null): Promise<DependencyGate> {
  const rows = await loadScopedDependencyStatuses(db, dependsOn, ownerId);
  let anyActive = false;
  for (const depId of dependsOn) {
    const status = rows.find((row) => row.id === depId)?.status;
    if (status === TERMINAL_SUCCESS_STATUS) {
      continue;
    }
    if (status === undefined || isTerminalStatus(status)) {
      return "failed";
    }
    anyActive = true;
  }
  return anyActive ? "waiting" : "ready";
}

// The in-flight states a heartbeat/terminal/reap UPDATE is guarded on (a queued row has no worker/heartbeat).
const IN_FLIGHT_STATUSES = ["running", "cancelling"] as const satisfies readonly WorkloadStatus[];

const QUEUE_SCAN_PAGE_SIZE = 10;

type WorkloadInsert = Readonly<
  Pick<WorkloadSelectRow, "id" | "kind" | "mode" | "admissionKey" | "lane" | "transient" | "params" | "ownerId" | "funderUserId" | "scheduledAt" | "createdAt">
> & {
  readonly dependsOn: readonly NonNullable<WorkloadSelectRow["dependsOn"]>[number][] | null;
};

type WorkloadSelectRow = typeof workloads.$inferSelect;

interface QueueScanInput {
  readonly logger: Logger;
  readonly db: Db;
  readonly contributions: WorkloadContributions;
  readonly now: number;
  readonly lane: WorkloadLane;
  readonly onFailure: WorkloadQueueFailureSink;
}

type QueueCursor = Pick<WorkloadSelectRow, "scheduledAt" | "createdAt" | "id">;

/** `ownerId: null` filters to system/scheduler rows; `undefined` = no owner filter. */
type WorkloadListFilter = Pick<ListWorkloadsParams, "kind" | "status" | "ownerId" | "since" | "limit"> & {
  /** Owner-private kinds and the one viewer who sees their rows: another owner's row of those kinds is left out. */
  readonly privateTo?: { readonly kinds: readonly WorkloadKind[]; readonly viewer: UserId };
};

const isKnownKind = (kind: string): kind is WorkloadKind => (WORKLOAD_KINDS as readonly string[]).includes(kind);

/** The lifecycle/queue fields shared by both arms of the view — kind-independent, so they are projected once. */
function toRowBase(row: WorkloadDecodedRow): Omit<WorkloadRowAnyKind, "kind" | "params" | "result" | "poison"> {
  return workloadRowBaseSchema.parse({
    id: row.id,
    status: row.status,
    mode: row.mode,
    lane: row.lane,
    ownerId: row.ownerId,
    funderUserId: row.funderUserId,
    dependsOn: row.dependsOn ?? null,
    error: row.error,
    progress: row.progress,
    scheduledAt: row.scheduledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

/** A row as a read surface shows it, and whether its stored result had to be left out. */
interface RowRead {
  readonly view: WorkloadRowAnyKind;
  readonly resultUnreadable: boolean;
}

// Narrow a raw row to the typed `WorkloadRowAnyKind`, or `null` when the KIND itself isn't in this build (a
//  deploy-skew row that cannot be spelled at all). A known kind whose params blob fails its schema is NOT
//  dropped — it surfaces as a POISON row (`params: null, poison: true`) so a broken row is visible and
//  actionable instead of vanishing from `list`/`get`. A stored result that no longer parses (one an older build
//  wrote) makes the row poison too, with `result: null`: the result is never published, the owner sees the row as
//  unreadable rather than as a run that succeeded with nothing to show, and one stale row never rejects the whole
//  list. Retry clones the raw params blob (`loadRawWorkloadParams`), so a poison row loses no settings. The one place
//  the JSON columns are narrowed; the per-kind validator is the OWNING domain's contribution schema — the queue
//  spells no domain's vocabulary.
function readRow(contributions: WorkloadContributions, row: WorkloadDecodedRow): RowRead | null {
  if (!isKnownKind(row.kind)) {
    return null;
  }
  const base = toRowBase(row);
  const parsedResult = workloadResultSchemaOf(row.kind).nullable().safeParse(row.result);
  const result = parsedResult.success ? parsedResult.data : null;
  const resultUnreadable = !parsedResult.success;
  let params: Record<string, unknown>;
  // owned by the poison flag: the catch returns the row with poison true, and the Jobs list reads it (workload-row.tsx renders the Unreadable badge). Ends if no consumer reads poison.
  try {
    params = contributions[row.kind].params.parse(row.params);
  } catch {
    return { view: { ...base, kind: row.kind, params: null, result, poison: true }, resultUnreadable };
  }
  if (resultUnreadable) {
    return { view: { ...base, kind: row.kind, params: null, result: null, poison: true }, resultUnreadable };
  }
  // TS can't correlate the widened `row.kind` union with the per-kind params/result — sanctioned cast.
  return {
    view: { ...base, kind: row.kind, params, result, poison: false } as WorkloadRunnableRow,
    resultUnreadable,
  };
}

/** {@link readRow} for a list or a get, which says once per row per composed root that a row's result was left out,
 *  so a polled list does not repeat it. The line names the row and its kind and never the result: a result can carry
 *  the owner's file names. */
function viewOf(reads: WorkloadReads, row: WorkloadDecodedRow): WorkloadRowAnyKind | null {
  const read = readRow(reads.contributions, row);
  if (read?.resultUnreadable === true && !reads.reportedUnreadable.has(row.id)) {
    reads.reportedUnreadable.add(row.id);
    getLog(reads.logger).warn({ workloadId: row.id, kind: row.kind }, "workloads: a stored result no longer parses and is not shown");
  }
  return read?.view ?? null;
}

// SQL expressions bypass Drizzle's JSON decoder so a foreign row is never privately parsed before its owner check.
const WORKLOAD_READ_COLUMNS = {
  ...getTableColumns(workloads),
  params: sql<string>`${workloads.params}`,
  result: sql<string | null>`${workloads.result}`,
  progress: sql<string | null>`${workloads.progress}`,
  dependsOn: sql<string | null>`${workloads.dependsOn}`,
};

function decodeWorkloadRow(row: WorkloadTextRow): WorkloadDecodedRow {
  return {
    ...row,
    params: row.params === null ? null : JSON.parse(row.params),
    result: row.result === null ? null : JSON.parse(row.result),
    progress: row.progress === null ? null : JSON.parse(row.progress),
    dependsOn: row.dependsOn === null ? null : JSON.parse(row.dependsOn),
  };
}

/** Insert a fresh `queued` row. The single-active partial unique index may reject it — the caller
 *  (`start`/`retry`) catches the violation via `isActiveKindUniqueViolation` → `DomainConflictError`. */
export async function insertWorkload(db: Db, row: WorkloadInsert): Promise<void> {
  await db.insert(workloads).values({
    id: row.id,
    kind: row.kind,
    mode: row.mode,
    admissionKey: row.admissionKey,
    lane: row.lane,
    transient: row.transient,
    params: row.params,
    ownerId: row.ownerId,
    funderUserId: row.funderUserId,
    admissionSystem: row.ownerId === null,
    dependsOn: row.dependsOn,
    scheduledAt: row.scheduledAt,
    createdAt: row.createdAt,
    updatedAt: row.createdAt,
  });
}

/** The id of the ACTIVE row that holds a given admission slot, or `undefined` when the slot is free.
 *
 *  It exists because `DomainConflictError` says the work is in flight without saying WHICH row is doing it,
 *  and a caller building a DAG needs the id: it has to chain a dependent on the run that is already going,
 *  not on one it failed to create. The `adoptActive` arm of `start` is its one caller.
 *
 *  THE PREDICATE MIRRORS THE PARTIAL UNIQUE INDEXES EXACTLY (`workloads_mode_active_singular_owned` /
 *  `_system` / `_bulk`), because "which row holds the slot" is by definition "the row the index would have
 *  collided with" — a looser predicate here (per-kind, say) would hand back a DIFFERENT unit's run and the
 *  dependent would wait on the wrong thing. `admission_system` is the discriminator the owned/system pair
 *  splits on, and it is derived the same way the insert derives it (`ownerId === null`).
 */
export async function findActiveAdmittedWorkloadId(
  db: Db,
  slot: Readonly<Pick<WorkloadSelectRow, "kind" | "mode" | "ownerId" | "admissionKey">>,
): Promise<WorkloadId | undefined> {
  const admissionSystem = slot.ownerId === null;
  const partition =
    slot.mode === "bulk"
      ? eq(workloads.mode, "bulk")
      : and(
          eq(workloads.mode, "singular"),
          eq(workloads.admissionSystem, admissionSystem),
          // The OWNED arm keys on owner_id; the SYSTEM arm omits it (SQLite unique indexes do not collide
          // NULLs, so the system index cannot carry it) — mirrored here rather than approximated.
          admissionSystem ? undefined : eq(workloads.ownerId, slot.ownerId),
        );
  const rows = await db
    .select({ id: workloads.id })
    .from(workloads)
    .where(
      and(eq(workloads.kind, slot.kind), eq(workloads.admissionKey, slot.admissionKey), inArray(workloads.status, [...ACTIVE_WORKLOAD_STATUSES]), partition),
    )
    .limit(1);
  return rows[0]?.id;
}

// A second handle on `workloads`, so the claim's own UPDATE can ask about the OTHER rows in flight.
const peerWorkloads = alias(workloads, "peer_workloads");

/** The kinds that may not be in flight while `kind` runs: those it excludes and those that exclude it
 *  (`WorkloadContribution.excludes` binds both ways). */
function exclusionPeers(contributions: WorkloadContributions, kind: WorkloadKind): WorkloadKind[] {
  const own: readonly WorkloadKind[] = contributions[kind].excludes ?? [];
  return WORKLOAD_KINDS.filter((other) => own.includes(other) || (contributions[other].excludes ?? []).includes(kind));
}

/** The one exclusion predicate the scan and the claim share: a row of a peer kind is in flight, for any owner. */
function peerInFlight(peers: readonly WorkloadKind[]): SQL | undefined {
  return and(inArray(peerWorkloads.kind, [...peers]), inArray(peerWorkloads.status, [...IN_FLIGHT_STATUSES]));
}

/** Whether a row of `kind` must wait for an excluded kind's in-flight row before it may run. */
async function excludedPeerInFlight(db: Db, contributions: WorkloadContributions, kind: WorkloadKind): Promise<boolean> {
  const peers = exclusionPeers(contributions, kind);
  if (peers.length === 0) {
    return false;
  }
  // THE ENGINE PLANE (D20 un-principal) — the exclusion probe reads only whether a peer kind is in flight on the box, never a row's content, and must see every owner's rows because the kinds it guards are whole-corpus. Ends if a Principal-bearing caller reaches it.
  const rows = await db.select({ id: peerWorkloads.id }).from(peerWorkloads).where(peerInFlight(peers)).limit(1);
  return rows.length > 0;
}

/** Claim `queued → running` with persisted ownership; a lost race, a deleted original owner, or an excluded
 *  kind in flight (`WorkloadContribution.excludes`, judged in the same statement) returns null. */
// THE ENGINE PLANE (D20 un-principal) — the idempotent queued→running claim. The id is one the engine itself polled/enumerated (`scanRunnableWorkloads`), never caller input, and these writes must move ADMIN and system rows too, so an ownerId in the WHERE would make that unrepresentable. The user-facing rung is F3-AUTHZ at the verb (`isVisibleToCaller(isAdmin, caller, row.ownerId)`), the POST-FETCH arm the read half recognizes. Ends if a door writes a workload row without that check.
export async function markStarted(
  db: Db,
  contributions: WorkloadContributions,
  row: Pick<WorkloadRunnableRow, "id" | "kind">,
  now: number,
): Promise<WorkloadClaim | null> {
  const peers = exclusionPeers(contributions, row.kind);
  const unexcluded = peers.length === 0 ? undefined : notExists(db.select({ one: sql`1` }).from(peerWorkloads).where(peerInFlight(peers)));
  const moved = await db
    .update(workloads)
    .set({ status: "running", updatedAt: now })
    .where(and(eq(workloads.id, row.id), eq(workloads.status, "queued"), or(isNotNull(workloads.ownerId), eq(workloads.admissionSystem, true)), unexcluded))
    .returning({ ownerId: workloads.ownerId, funderUserId: workloads.funderUserId });
  const claimed = moved[0];
  if (claimed === undefined) {
    return null;
  }
  // The claim predicate establishes that a null owner originated in an ownerless admission, never FK deletion.
  return { ownerId: claimed.ownerId, funderUserId: claimed.funderUserId };
}

/** The lease tick: bump `updatedAt` for the in-flight statuses (the reaper's stale key), and — when the run
 *  has reported one — persist the latest progress snapshot in the SAME UPDATE. One write path: the engine
 *  throttles both to the lease cadence, so a chatty `report()` never turns into a second write stream. */
// THE ENGINE PLANE (D20 un-principal) — the lease tick + progress snapshot. The id is one the engine itself polled/enumerated (the row the runner is executing), never caller input, and these writes must move ADMIN and system rows too, so an ownerId in the WHERE would make that unrepresentable. The user-facing rung is F3-AUTHZ at the verb (`isVisibleToCaller(isAdmin, caller, row.ownerId)`), the POST-FETCH arm the read half recognizes. Ends if a door writes a workload row without that check.
export async function heartbeat(db: Db, id: WorkloadId, now: number, progress?: WorkloadProgress): Promise<void> {
  await db
    .update(workloads)
    // A snapshot-carrying tick ALSO zeroes `respawns`: the boot-respawn bound counts respawns that
    // produced NOTHING, so evidence of forward motion resets it. A bare lease tick must not — a run that
    // reports no progress at all can still crash-loop, which is exactly what the bound is for.
    .set(progress === undefined ? { updatedAt: now } : { updatedAt: now, progress, respawns: 0 })
    .where(and(eq(workloads.id, id), inArray(workloads.status, [...IN_FLIGHT_STATUSES])));
}

/** Stamp a terminal state — status-guarded, returns whether it actually moved the row (a zombie runner whose
 *  row was already reaped writes nothing). `succeeded` is allowed only from `running`; failure terminals move
 *  from either in-flight state. */
// THE ENGINE PLANE (D20 un-principal) — the status-guarded terminal stamp. The id is one the engine itself polled/enumerated (the runner's own row, or `findStaleInFlight` in the reaper), never caller input, and these writes must move ADMIN and system rows too, so an ownerId in the WHERE would make that unrepresentable. The user-facing rung is F3-AUTHZ at the verb (`isVisibleToCaller(isAdmin, caller, row.ownerId)`), the POST-FETCH arm the read half recognizes. Ends if a door writes a workload row without that check.
export async function markTerminal(db: Db, args: WorkloadTerminalWrite): Promise<boolean> {
  const guard: WorkloadStatus[] = args.status === "succeeded" ? ["running"] : [...IN_FLIGHT_STATUSES];
  const moved = await db
    .update(workloads)
    .set({
      status: args.status,
      result: args.result ?? null,
      error: args.error ?? null,
      updatedAt: args.now,
    })
    .where(and(eq(workloads.id, args.id), inArray(workloads.status, guard)))
    .returning({ id: workloads.id });
  return moved.length > 0;
}

/** The raw status of one row (`undefined` when absent). */
// the engine's own status probe (cancel/worker plane). The user-facing authorization is F3-AUTHZ at the verb — `isVisibleToCaller(isAdmin, caller, row.ownerId)` in `verbs/get.ts` — which is the POST-FETCH arm this gate recognizes; the engine reads have no caller at all. Ends if a door calls this.
export async function loadWorkloadStatus(db: Db, id: WorkloadId): Promise<WorkloadStatus | undefined> {
  const rows = await db.select({ status: workloads.status }).from(workloads).where(eq(workloads.id, id)).limit(1);
  return rows[0]?.status;
}

/** Race-safe, idempotent cancel: tries `queued → cancelled`, then `running → cancelling` on 0 rows. No
 *  SELECT-then-act gap — each arm is a status-guarded UPDATE. */
export async function markCancelling(db: Db, id: WorkloadId, now: number): Promise<CancelWorkloadResult> {
  // the two status-guarded UPDATEs are the write half of the read marker below — `verbs/cancel.ts` loads the row and runs the F3-AUTHZ `isVisibleToCaller` check before calling this, so the owner predicate lives one frame up (and must, for the admin arm). Ends if cancel stops loading-and-checking.
  const cancelledQueued = await db
    .update(workloads)
    .set({ status: "cancelled", updatedAt: now })
    .where(and(eq(workloads.id, id), eq(workloads.status, "queued")))
    .returning({ id: workloads.id });
  if (cancelledQueued.length > 0) {
    return { status: "cancelled" };
  }
  // the two status-guarded UPDATEs are the write half of the read marker below — `verbs/cancel.ts` loads the row and runs the F3-AUTHZ `isVisibleToCaller` check before calling this, so the owner predicate lives one frame up (and must, for the admin arm). Ends if cancel stops loading-and-checking.
  const cancellingRunning = await db
    .update(workloads)
    .set({ status: "cancelling", updatedAt: now })
    .where(and(eq(workloads.id, id), eq(workloads.status, "running")))
    .returning({ id: workloads.id });
  if (cancellingRunning.length > 0) {
    return { status: "cancelling" };
  }
  // the tail SELECT reports which terminal the two status-guarded UPDATEs landed on; the caller (`verbs/cancel.ts`) has already run the F3-AUTHZ visibility check on the loaded row, so the owner predicate lives one frame up. Ends if cancel stops loading-and-checking before it calls this.
  const current = await db.select({ status: workloads.status }).from(workloads).where(eq(workloads.id, id)).limit(1);
  return { status: current[0]?.status === "cancelling" ? "cancelling" : null };
}

// Fail a queued row in place (poison-row + dependency-failed paths) — `markTerminal` only transitions
//  from in-flight states. Returns whether it moved.
// THE ENGINE PLANE (D20 un-principal) — the poison-row / dependency-failed fail-in-place. The id is one the engine itself polled/enumerated (`nextRunnableWorkload`), never caller input, and these writes must move ADMIN and system rows too, so an ownerId in the WHERE would make that unrepresentable. The user-facing rung is F3-AUTHZ at the verb (`isVisibleToCaller(isAdmin, caller, row.ownerId)`), the POST-FETCH arm the read half recognizes. Ends if a door writes a workload row without that check.

async function failQueuedRow(db: Db, id: WorkloadId, error: string, now: number): Promise<boolean> {
  const moved = await db
    .update(workloads)
    .set({ status: "failed", error, updatedAt: now })
    .where(and(eq(workloads.id, id), eq(workloads.status, "queued")))
    .returning({ id: workloads.id });
  return moved.length > 0;
}

/** Load one typed row by id, or `null` (absent, or a kind this build doesn't ship). A row with unparseable
 *  params comes back POISON — visible, not vanished. */
// THE F3-AUTHZ POST-FETCH ARM. The owner predicate deliberately lives at the verb (`verbs/get.ts`/`cancel.ts`/`retry.ts`: `isVisibleToCaller(isAdmin, caller, row.ownerId)` collapsing a foreign row to the SAME leak-free NOT_FOUND as an absent one) because the ADMIN and system-caller arms must see any row — an ownerId in this WHERE would make them unrepresentable. Ends if the admin arm goes.
export async function loadWorkload(db: Db, reads: WorkloadReads, id: WorkloadId, authorize?: AuthorizeWorkloadRead): Promise<WorkloadRowAnyKind | null> {
  const rows = await db.select(WORKLOAD_READ_COLUMNS).from(workloads).where(eq(workloads.id, id)).limit(1);
  const row = rows[0];
  if (
    row === undefined ||
    !isKnownKind(row.kind) ||
    (authorize !== undefined && !authorize({ kind: row.kind, ownerId: row.ownerId, mode: row.mode, admissionSystem: row.admissionSystem }))
  ) {
    return null;
  }
  return viewOf(reads, decodeWorkloadRow(row));
}

/** The RAW (unparsed) params blob of one row — what `retry` clones for a POISON row, whose typed view carries
 *  `params: null`. Cloning the blob verbatim is what makes a poison row honestly retryable: the operator's
 *  original input survives, and a build that fixed the schema re-runs it unchanged. */
// `verbs/retry.ts` calls this only AFTER `loadWorkload` + the F3-AUTHZ visibility check on the same id — the blob clone rides an already-authorized row. Ends if a caller reaches it without that.
export async function loadRawWorkloadParams(db: Db, id: WorkloadId): Promise<Record<string, unknown> | null> {
  const rows = await db.select({ params: workloads.params }).from(workloads).where(eq(workloads.id, id)).limit(1);
  return rows[0]?.params ?? null;
}

/** Filtered list (kind/status/owner/since), newest-first, hard-capped 500. Rows of an unknown kind are
 *  filtered out (deploy skew); a params-poison row is INCLUDED as a visibly-broken row.
 *
 *  `createdAt DESC, id DESC` is a TOTAL order. `created_at` is not unique — one fan-out enqueues a whole
 *  batch inside a millisecond — and this read is LIMITed, so an unstable sort does not merely shuffle the
 *  page: it decides which rows the operator sees at all, differently on each poll. The id tiebreak is the
 *  same one the queue scan below already carries (TypeIDs are uuidv7-backed, so it stays newest-first). */
export async function listWorkloads(db: Db, reads: WorkloadReads, params: WorkloadListFilter): Promise<WorkloadRowAnyKind[]> {
  // A transient row is its owner's to `get` by id, never to list; filtered in SQL so the LIMIT counts listed rows.
  const filters: SQL[] = [eq(workloads.transient, false)];
  if (params.kind !== undefined) {
    filters.push(eq(workloads.kind, params.kind));
  }
  if (params.status !== undefined) {
    filters.push(eq(workloads.status, params.status));
  }
  if (params.ownerId === null) {
    filters.push(isNull(workloads.ownerId));
  } else if (params.ownerId !== undefined) {
    filters.push(eq(workloads.ownerId, params.ownerId));
  }

  if (params.since !== undefined) {
    filters.push(gte(workloads.createdAt, params.since));
  }
  const hidden = params.privateTo;
  if (hidden !== undefined && hidden.kinds.length > 0) {
    // In SQL, so the LIMIT counts only rows the viewer may see. A null owner compares unknown and is left out.
    const visible = or(notInArray(workloads.kind, [...hidden.kinds]), eq(workloads.ownerId, hidden.viewer));
    if (visible !== undefined) {
      filters.push(visible);
    }
  }
  // The internal-caller backstop: the router takes no limit, so this ceiling bounds only a service caller's own `limit`.
  const limit = Math.min(params.limit ?? WORKLOAD_LIST_MAX_LIMIT, WORKLOAD_LIST_MAX_LIMIT);
  const rows = await db
    .select(WORKLOAD_READ_COLUMNS)
    .from(workloads)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(workloads.createdAt), desc(workloads.id))
    .limit(limit);
  return rows.flatMap((row) => {
    const view = isKnownKind(row.kind) ? viewOf(reads, decodeWorkloadRow(row)) : null;
    return view === null ? [] : [view];
  });
}

// A queued row's params as stored, for the owning domain's release: text that is not JSON reads as nothing held.
function storedParamsOf(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text);
  } catch (parseError) {
    if (!(parseError instanceof SyntaxError)) {
      throw parseError;
    }
    return null;
  }
}

/** The params one row stores, undecoded by its kind: what a row whose params no longer parse still names. */
export async function loadStoredParams(db: Db, id: WorkloadId): Promise<unknown> {
  const [row] = await db
    .select({ params: sql<string | null>`${workloads.params}` })
    .from(workloads)
    .where(eq(workloads.id, id));
  return storedParamsOf(row?.params ?? null);
}

// A row failed in the queue never reaches a run body, so what it holds outside the database is released here.
async function failAndRelease(
  input: QueueScanInput,
  row: Pick<WorkloadTextRow, "id" | "kind" | "ownerId">,
  params: unknown,
  error: WorkloadError,
): Promise<void> {
  if (await failQueuedRow(input.db, row.id, error.message, input.now)) {
    input.onFailure({ workloadId: row.id, kind: row.kind, error });
    await releaseUnrun(input.contributions, row.kind, params, row.ownerId);
  }
}

async function failOrphanedQueuedRow(input: QueueScanInput, row: WorkloadTextRow): Promise<boolean> {
  if (row.ownerId !== null || row.admissionSystem) {
    return false;
  }
  await failAndRelease(input, row, storedParamsOf(row.params), { message: "the workload's owner no longer exists" });
  return true;
}

/** The next runnable row IN ONE LANE, or `null`. Cursor-pages through that lane's complete DUE queue and returns the first
 *  dispatchable row: a poison row (unknown kind, or params that no longer parse — it has nothing runnable to
 *  run) is failed in place (never thrown, to avoid starving the queue on the same head row); a row whose
 *  `dependsOn` gate is `waiting` is skipped, `failed` is failed in place. The lane predicate is what keeps a
 *  20-minute sweep from head-blocking an interactive row — each lane's loop sees only its own queue.
 *
 *  `scheduledAt <= now` is the DEFERRAL gate — the "Run at" affordance the client ships, enforced at the one
 *  dispatch door. It is a WHERE, not a skip, so a deferred row never enters the due scan:
 *  a row scheduled for tomorrow cannot starve a row queued (and due) a minute from now. The column is NOT
 *  NULL (it defaults to the enqueue instant), so "no deferral" is `scheduledAt === createdAt`, never null. */
async function evaluateQueuedRow(input: QueueScanInput, row: WorkloadTextRow): Promise<WorkloadRunnableRow | null> {
  if (await failOrphanedQueuedRow(input, row)) {
    return null;
  }
  let read: RowRead | null;
  try {
    read = readRow(input.contributions, decodeWorkloadRow(row));
  } catch (parseError) {
    if (!(parseError instanceof z.ZodError || parseError instanceof SyntaxError)) {
      throw parseError;
    }
    read = null;
  }
  // A queued row holds no result, so one that does is not a row any build wrote: it fails here like malformed params.
  if (read === null || read.resultUnreadable || read.view.poison) {
    await failAndRelease(input, row, storedParamsOf(row.params), { message: `unrecognized or malformed workload data: ${row.kind}` });
    getLog(input.logger).warn({ workloadId: row.id, kind: row.kind }, "workloads: failed poison queue row");
    return null;
  }
  const view = read.view;
  // Skipped, not dispatched, so a held row never head-blocks the rows queued behind it in its lane.
  if (await excludedPeerInFlight(input.db, input.contributions, view.kind)) {
    return null;
  }
  if (view.dependsOn === null || view.dependsOn.length === 0) {
    return view;
  }
  const gate = await resolveDependencyGate(input.db, view.dependsOn, view.ownerId);
  if (gate === "waiting") {
    return null;
  }
  if (gate === "ready") {
    return view;
  }
  await failAndRelease(input, view, view.params, { message: DEPENDENCY_FAILED_MESSAGE });
  getLog(input.logger).warn(
    { workloadId: view.id, dependsOn: view.dependsOn },
    "workloads: failed dependent — a dependency did not succeed (dependency_failed)",
  );
  return null;
}

async function scanRunnablePage(input: QueueScanInput, cursor: QueueCursor | null): Promise<WorkloadRunnableRow | null> {
  const afterCursor =
    cursor === null
      ? undefined
      : or(
          gt(workloads.scheduledAt, cursor.scheduledAt),
          and(eq(workloads.scheduledAt, cursor.scheduledAt), gt(workloads.createdAt, cursor.createdAt)),
          and(eq(workloads.scheduledAt, cursor.scheduledAt), eq(workloads.createdAt, cursor.createdAt), gt(workloads.id, cursor.id)),
        );
  // the queue runner's lane scan over every owner's queued rows — a trusted system read with no Principal (D20), whose rows feed only the engine's dispatch. The `workloads.id` term is the keyset cursor's tie-break, not a selection by a caller's id. Ends if a Principal-bearing caller reaches this scan.
  const page = await input.db
    .select(WORKLOAD_READ_COLUMNS)
    .from(workloads)
    .where(
      and(
        eq(workloads.status, "queued"),
        eq(workloads.lane, input.lane),
        lte(workloads.scheduledAt, input.now),
        ...(afterCursor === undefined ? [] : [afterCursor]),
      ),
    )
    .orderBy(asc(workloads.scheduledAt), asc(workloads.createdAt), asc(workloads.id))
    .limit(QUEUE_SCAN_PAGE_SIZE);
  for (const row of page) {
    const runnable = await evaluateQueuedRow(input, row);
    if (runnable !== null) {
      return runnable;
    }
  }
  const tail = page.at(-1);
  return tail === undefined || page.length < QUEUE_SCAN_PAGE_SIZE ? null : scanRunnablePage(input, tail);
}

export function scanRunnableWorkloads(input: QueueScanInput): Promise<WorkloadRunnableRow | null> {
  return scanRunnablePage(input, null);
}

/** EVERY in-flight row, projected for the BOOT reclaim: id + kind + the respawn count + the lease
 *  column as it stands before the disposition (the reap sentence's observed lease age — `markTerminal`
 *  overwrites it) + the status, which tells a row its owner was cancelling from one still running.
 *
 *  NO LEASE PREDICATE, deliberately — this is the one query where the heartbeat is not evidence. At boot,
 *  single replica means no worker survived, so an in-flight row is orphaned regardless of how fresh its
 *  lease looks; a `updatedAt < now` filter (which is what the reaper's threshold-0 call degenerated to) let
 *  a row whose last heartbeat landed in the same millisecond as boot survive as a zombie holding its kind's
 *  active slot forever. Unlike `findStaleInFlight` it does NOT build views either: the boot reclaim must
 *  also dispose of poison rows and rows of a kind this build no longer ships, and it needs no params to
 *  decide their disposition. */
export async function findInFlightForBootReclaim(db: Db): Promise<WorkloadBootOrphanRow[]> {
  return await db
    .select({ id: workloads.id, kind: workloads.kind, status: workloads.status, respawns: workloads.respawns, updatedAt: workloads.updatedAt })
    .from(workloads)
    .where(inArray(workloads.status, [...IN_FLIGHT_STATUSES]));
}

/** Every row that may still run, for the boot sweep. A row whose stored JSON will not decode throws here, and that
 *  sweep then frees nothing: a row nothing can read may still own what the sweep would remove. */
// THE ENGINE PLANE (D20 un-principal) — boot's enumeration of every owner's live rows, feeding only the owning domains' sweeps. Ends if a Principal-bearing caller reaches this read.
export async function findActiveForBootSweep(db: Db): Promise<ActiveWorkloadRow[]> {
  const rows = await db
    .select({ kind: workloads.kind, params: WORKLOAD_READ_COLUMNS.params })
    .from(workloads)
    .where(inArray(workloads.status, [...ACTIVE_WORKLOAD_STATUSES]));
  return rows.map((row) => ({ kind: row.kind, params: JSON.parse(row.params) }));
}

/** Delete every row one owner holds of one kind, whatever its status; returns how many went. The engine plane (D20): the
 *  owner is the one a domain's own delete names, never a caller's input. */
export async function deleteOwnerWorkloads(db: Db, ownerId: UserId, kind: WorkloadKind): Promise<number> {
  const deleted = await db
    .delete(workloads)
    .where(and(eq(workloads.ownerId, ownerId), eq(workloads.kind, kind)))
    .returning({ id: workloads.id });
  return deleted.length;
}

/** Delete the TERMINAL transient rows: when `scope` names them, one owner's of one kind other than the row that just
 *  ended; else (the boot sweep) every one but each owner's newest of each kind, which an open review may not have read
 *  yet and the owner's next transient row of the kind deletes when it ends. A transient row still queued or running is
 *  never deleted: its run owns it, and it ends through its own verbs. Returns how many went. */
// THE ENGINE PLANE (D20 un-principal) — the scope is the owner of a row the runner itself claimed, or none at boot. Ends if a door passes a caller-authored owner here.
export async function deleteTerminalTransientWorkloads(
  db: Db,
  scope?: { readonly kind: WorkloadKind; readonly ownerId: UserId | null; readonly exceptId: WorkloadId },
): Promise<number> {
  const filters: SQL[] = [eq(workloads.transient, true), inArray(workloads.status, [...TERMINAL_STATUSES])];
  if (scope === undefined) {
    const later = alias(workloads, "later_transient");
    filters.push(
      exists(
        db
          .select({ id: later.id })
          .from(later)
          .where(
            and(
              eq(later.transient, true),
              inArray(later.status, [...TERMINAL_STATUSES]),
              eq(later.kind, workloads.kind),
              // SQLite's IS is equality that holds for two nulls, so a system row's newest is kept too.
              sql`${later.ownerId} IS ${workloads.ownerId}`,
              or(gt(later.createdAt, workloads.createdAt), and(eq(later.createdAt, workloads.createdAt), gt(later.id, workloads.id))),
            ),
          ),
      ),
    );
  } else {
    filters.push(
      eq(workloads.kind, scope.kind),
      scope.ownerId === null ? isNull(workloads.ownerId) : eq(workloads.ownerId, scope.ownerId),
      ne(workloads.id, scope.exceptId),
    );
  }
  const deleted = await db
    .delete(workloads)
    .where(and(...filters))
    .returning({ id: workloads.id });
  return deleted.length;
}

/** Put an orphaned RUNNING row BACK IN THE QUEUE — the resumable disposition of the boot reclaim.
 *  Status-guarded on `running` alone, so a returning zombie is never re-queued out from under its own runner
 *  and a `cancelling` row is never re-queued at all: its owner asked for it to stop, and running it again
 *  would undo that cancel. `respawns` increments (the loop bound's counter); `error` is CLEARED because the row is no
 *  longer in a failure state, and `progress` is KEPT (a re-run's UI should not lose the last known position).
 *  No unique-index risk: `queued` and `running` are both in `ACTIVE_WORKLOAD_STATUSES`, so the row never
 *  leaves and never re-enters its single-active slot. */
// THE ENGINE PLANE (D20 un-principal) — the boot reclaim's status-guarded re-queue. The id is one the engine itself enumerated (`findInFlightForBootReclaim`), never caller input, and this write must move ADMIN and system rows too, so an ownerId in the WHERE would make that unrepresentable. The user-facing rung is F3-AUTHZ at the verb (`isVisibleToCaller(isAdmin, caller, row.ownerId)`), the POST-FETCH arm the read half recognizes. Ends if a door writes a workload row without that check.
export async function requeueInFlight(db: Db, args: { id: WorkloadId; now: number }): Promise<boolean> {
  const moved = await db
    .update(workloads)
    .set({ status: "queued", error: null, respawns: sql`${workloads.respawns} + 1`, updatedAt: args.now })
    .where(and(eq(workloads.id, args.id), eq(workloads.status, "running")))
    .returning({ id: workloads.id });
  return moved.length > 0;
}

/** In-flight rows whose lease went stale (`updatedAt < staleBefore`) — the reaper's sweep input.
 *
 *  RAW COLUMNS, NO VIEW — the same reason `findInFlightForBootReclaim` reads raw, now applied to the
 *  steady-state half. This projected through `readRow`, which returns `null` for a kind this build does not
 *  ship, and the sweep dropped those nulls: an unknown-kind in-flight row could never reach `markTerminal`
 *  and stayed `running`/`cancelling` forever, holding its kind's single-active slot. Only a restart cleared
 *  it (the boot reclaim already read raw), so the LIVE system never healed. A disposition needs no params —
 *  it needs the id, the kind and the pre-overwrite lease — so narrowing was never buying anything here. */
export async function findStaleInFlight(db: Db, staleBefore: number): Promise<WorkloadInFlightRow[]> {
  return await db
    .select({ id: workloads.id, kind: workloads.kind, respawns: workloads.respawns, updatedAt: workloads.updatedAt })
    .from(workloads)
    .where(and(inArray(workloads.status, [...IN_FLIGHT_STATUSES]), lt(workloads.updatedAt, staleBefore)));
}
