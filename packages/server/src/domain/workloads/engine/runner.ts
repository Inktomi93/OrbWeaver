// domain/workloads/engine/runner — `runWorkload`: drive ONE claimed row end-to-end (claim → build the
// per-dispatch runner context → dispatch inside a detached trace span → stamp the terminal → emit the bus
// event). Every terminal stamp is status-guarded — a zombie whose row was already reaped writes nothing. A result
// its kind's schema refuses is never stored: the run fails with `WORKLOAD_RESULT_INVALID`. A transient row that ends
// deletes its owner's earlier finished transient rows of the kind.
//
// PROGRESS has two destinations and ONE write path: every `report()` emits on the bus immediately (the live
// tail is cheap and in-process), while the DURABLE snapshot rides the heartbeat's own UPDATE, throttled to
// the lease cadence — so a run reporting per document costs the same db traffic as one that never reports,
// and a client that reconnects after the 60s replay ring expired still reads the last known progress.

import { userIdSchema } from "@orb/contracts/identity";
import type {
  EveryOwnerRun,
  ReportProgress,
  WorkloadError,
  WorkloadEvent,
  WorkloadProgress,
  WorkloadRunContext,
  WorkloadRunnableRow,
} from "@orb/contracts/workloads";
import { WORKLOAD_RESULT_INVALID } from "@orb/contracts/workloads";
import { toError } from "@orb/kit/error-message";
import { DomainOperationError } from "@orb/kit/errors";
import type { AdmittedFunder, UserId, WorkloadId } from "@orb/kit/ids";
import { getLog, withRequestSpan } from "#foundation/observability";
import type { WorkloadContribution } from "../contract/contribution.ts";
import type { WorkloadRunnerDeps } from "../contract/service.ts";
import type { StoredWorkloadResult, WorkloadClaim } from "../contract/workload-row.ts";
import { deleteTerminalTransientWorkloads, heartbeat, loadWorkloadStatus, markStarted, markTerminal } from "../persistence/queries.ts";
import { WORKLOAD_RESULT_INVALID_REASON } from "../substrate/admission.ts";
import { admitRunFunder, assertRunAuthority, releaseUnrun, resolveTransient, runAccount } from "../substrate/params.ts";
import { workloadResultSchemaOf } from "../substrate/views.ts";

// Synthetic acting user for a scheduler/system-triggered row (`ownerId === null`); not a real `users` row.
const SYSTEM_OWNER_ID = userIdSchema.parse("system");

const DEFAULT_HEARTBEAT_MS = 5000;
const DEFAULT_CANCEL_POLL_MS = 5000;

const WORKLOAD_FAILED = "WORKLOAD_FAILED";

/**
 * The two-cast bridge — the ONE sanctioned escape where the injected `{ [K]: WorkloadContribution<K> }`
 * guarantee meets the runtime row. Indexing the registry by the row's union-typed `kind` yields a union of
 * run bodies TS can't call, and the per-kind params correlation is lost across the union; both casts are
 * contained HERE (do not spread).
 */
function dispatchAndRun(
  deps: WorkloadRunnerDeps,
  args: { ctx: WorkloadRunContext; row: WorkloadRunnableRow; report: ReportProgress; signal: AbortSignal },
): Promise<StoredWorkloadResult> {
  const contribution = deps.contributions[args.row.kind] as WorkloadContribution;
  return contribution.run(args.ctx, args.row.params, args.report, args.signal);
}

/** Build the per-dispatch run context — identity ONLY. Anything else a job needs is a dep of its
 *  owning domain's contribution factory, closed over at compose (never a shared per-dispatch bundle). */
function buildRunContext(workloadId: WorkloadId, row: WorkloadClaim, funderUserId: AdmittedFunder | null): WorkloadRunContext {
  const userId: UserId = row.ownerId ?? SYSTEM_OWNER_ID;
  return row.ownerId === null
    ? { workloadId, userId, funderUserId, ownerId: null, everyOwnerRun: Object.freeze({}) as EveryOwnerRun }
    : { workloadId, userId, funderUserId, ownerId: row.ownerId, everyOwnerRun: null };
}

/**
 * The lease WRITE: one throttled UPDATE carrying both the heartbeat instant and the latest reported progress.
 * Every progress destination funnels through here — `report()` calls it at most once per heartbeat cadence,
 * and the heartbeat timer calls it on the same cadence with whatever the run last reported.
 */
interface LeaseWriter {
  /** Record a snapshot + write it if the cadence has elapsed (a cadence of `<= 0` writes every time — the
   *  deterministic test seam, matching the disabled-timer convention). */
  readonly report: (progress: WorkloadProgress, at: number) => void;
  /** The timer arm: write the lease unconditionally, carrying the latest snapshot (if any). */
  readonly tick: (at: number) => void;
  /** Queue another DB-backed monitor read on the same owned chain (the cancellation poll). */
  readonly monitor: (operation: () => Promise<void>) => void;
  /** Rejects on the first monitor/write failure and aborts the contribution through the caller's race. */
  readonly failure: Promise<never>;
  /** Own every queued operation before the row receives a terminal state. */
  readonly drain: () => Promise<void>;
}

/** Distinguish a lease-monitor failure from a cooperative abort. The monitor aborts the contribution to
 * stop more work, but that must terminalize as `failed`, not masquerade as a user cancellation. */
class LeaseFailure extends Error {
  readonly reason: unknown;

  constructor(reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
    this.name = "LeaseFailure";
    this.reason = reason;
  }
}

function createLeaseWriter(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow, controller: AbortController): LeaseWriter {
  const cadenceMs = deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  let latest: WorkloadProgress | undefined;
  let lastWriteAt: number | null = null;
  let tail = Promise.resolve();
  let idle = true;
  let failed = false;
  const { promise: failure, reject } = Promise.withResolvers<never>();
  const monitor = (operation: () => Promise<void>): void => {
    if (failed) {
      return;
    }
    let next: Promise<void>;
    // owned by the reject handler on the next.then chain below, which rejects lease.failure with a LeaseFailure that runWorkload races against the contribution. Ends if that handler stops rejecting lease.failure.
    try {
      // Preserve report()'s existing contract: the first durable write starts synchronously. Later monitor
      // work chains behind it so heartbeat/cancel reads cannot reorder or escape the runner lifecycle.
      next = idle ? operation() : tail.then(operation);
    } catch (err) {
      next = Promise.reject(toError(err));
    }
    idle = false;
    tail = next;
    // owned by this reject handler, which sets failed, aborts the controller and rejects lease.failure with a LeaseFailure that runWorkload's Promise.race records as a failed row. Ends if the handler stops rejecting lease.failure.
    next.then(
      () => {
        if (tail === next) {
          idle = true;
        }
      },
      (err: unknown) => {
        if (!failed) {
          failed = true;
          controller.abort();
          reject(new LeaseFailure(err));
        }
      },
    );
  };
  const write = (at: number): void => {
    lastWriteAt = at;
    monitor(() => heartbeat(deps.db, row.id, at, latest));
  };
  return {
    report: (progress, at): void => {
      latest = progress;
      if (lastWriteAt === null || at - lastWriteAt >= cadenceMs) {
        write(at);
      }
    },
    tick: write,
    monitor,
    failure,
    drain: () => tail,
  };
}

/** Start the single-replica lease timers (heartbeat + DB cancel-poll); `<= 0` cadence DISABLES a timer (the
 *  deterministic test seam). Returns each timer's CANCEL for the `finally` cleanup. */
function startLeaseTimers(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow, controller: AbortController, lease: LeaseWriter): (() => void)[] {
  const cancels: (() => void)[] = [];
  const { scheduleInterval } = deps;
  const heartbeatMs = deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const cancelPollMs = deps.cancelPollMs ?? DEFAULT_CANCEL_POLL_MS;
  if (heartbeatMs > 0) {
    cancels.push(
      scheduleInterval(() => {
        lease.tick(deps.now());
      }, heartbeatMs),
    );
  }
  if (cancelPollMs > 0) {
    cancels.push(
      scheduleInterval(() => {
        lease.monitor(async () => {
          const status = await loadWorkloadStatus(deps.db, row.id);
          if (status === "cancelling") {
            controller.abort();
          }
        });
      }, cancelPollMs),
    );
  }
  return cancels;
}

/** Pin a (running|cancelling) row to `cancelled` + emit. Returns whether it actually moved (false ⇒ already
 *  terminal — a zombie; the caller writes nothing more). */
async function finishCancelled(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow, at: number): Promise<boolean> {
  const moved = await markTerminal(deps.db, { id: row.id, status: "cancelled", now: at });
  if (moved) {
    deps.emitEvent({ type: "cancelled", workloadId: row.id, at });
  }
  return moved;
}

/** Stamp the SUCCESS outcome: cancelled if aborted mid-run (the pin); else succeeded; else cancelling-pin;
 *  else a zombie (row already reaped) → nothing. */
async function finalizeSuccess(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow, args: { aborted: boolean; result: StoredWorkloadResult }): Promise<void> {
  if (args.aborted) {
    await finishCancelled(deps, row, deps.now());
    return;
  }
  // A result the kind's own schema refuses would be stored and then hidden by every read, so it fails the run instead.
  const stored = workloadResultSchemaOf(row.kind).safeParse(args.result);
  if (!stored.success) {
    // Field paths only: a result can carry the owner's file names.
    getLog(deps.logger).warn(
      { workloadId: row.id, kind: row.kind, paths: stored.error.issues.map((issue) => issue.path.join(".")) },
      "workloads: a run's result does not match its kind's schema and is not stored",
    );
    const invalid = new DomainOperationError(WORKLOAD_RESULT_INVALID, WORKLOAD_RESULT_INVALID_REASON);
    invalid.cause = stored.error;
    throw invalid;
  }
  const moved = await markTerminal(deps.db, {
    id: row.id,
    status: "succeeded",
    result: args.result,
    now: deps.now(),
  });
  if (moved) {
    // THE THIRD CAST OF THE DISPATCH BRIDGE (see `dispatchAndRun` — contained here too, do not spread).
    // `row.kind` and the value its contribution returned ARE correlated at runtime: the registry dispatched
    // exactly that kind's `run`, whose declared return is `WorkloadResultByKind[kind]`. The correlation is
    // simply not expressible once `kind` is the union — the succeeded arm is per-kind, and a
    // (union kind × union result) cross product satisfies none of its arms. The event's own type is what
    // holds every READER to the pairing; this is the one writer that stands where the union was erased.
    deps.emitEvent({
      type: "succeeded",
      workloadId: row.id,
      kind: row.kind,
      at: deps.now(),
      result: args.result,
    } as WorkloadEvent);
    return;
  }
  // succeeded didn't move (row not `running`): pin cancelling→cancelled, or it was already reaped (zombie).
  if (!(await finishCancelled(deps, row, deps.now()))) {
    getLog(deps.logger).warn({ workloadId: row.id }, "workloads: run finished but row already terminal (reaped)");
  }
}

/** Stamp the FAILURE outcome: cancelled if the throw was the abort firing; else failed (runtime). */
async function finalizeFailure(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow, args: { aborted: boolean; err: unknown }): Promise<void> {
  if (args.aborted) {
    await finishCancelled(deps, row, deps.now());
    return;
  }
  const message = args.err instanceof Error ? args.err.message : String(args.err);
  const error: WorkloadError = { message };
  const moved = await markTerminal(deps.db, {
    id: row.id,
    status: "failed",
    error: message,
    now: deps.now(),
  });
  if (moved) {
    deps.emitEvent({
      type: "failed",
      workloadId: row.id,
      at: deps.now(),
      error,
    });
    // A terminal runtime failure leaves an audit row, not just pino + the failed row (D1 audit-surface
    // condition). Best-effort (logAudit suppress-and-drop); `ownerId` null = system-triggered.
    await deps.audit(
      {
        actorUserId: row.ownerId,
        action: WORKLOAD_FAILED,
        entityType: "workload",
        entityId: row.id,
        metadata: { kind: row.kind, error: message },
      },
      deps.now(),
    );
  }
}

/**
 * Claim + run one row to a terminal state. Returns when the row is terminal (or the claim was lost). The
 * worker calls this per dispatched row; it never throws (every outcome is recorded on the row + the bus).
 */
export async function runWorkload(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow, signal: AbortSignal): Promise<void> {
  // Idempotent claim: the loser of a two-worker race, or a row whose excluded kind is in flight, updates 0 rows → bail.
  const claim = await markStarted(deps.db, deps.contributions, row, deps.now());
  if (claim === null) {
    return;
  }
  deps.emitEvent({ type: "started", workloadId: row.id, at: deps.now() });

  // NOT `AbortSignal.any([signal, …])` (Node-26 program §4.12, deliberate KEEP): `signal` is the WORKER's
  // long-lived shutdown signal and this function runs once per dispatched ROW, so the link's lifetime is the
  // point — the `finally` below removes the listener when the row settles. A composite signal cannot be
  // un-linked, which would accumulate per-row dependents on a process-lifetime signal.
  const controller = new AbortController();
  const onIncomingAbort = (): void => controller.abort();
  if (signal.aborted) {
    controller.abort();
  } else {
    signal.addEventListener("abort", onIncomingAbort, { once: true });
  }

  const untrackRun = deps.trackRun(row.id, () => controller.abort());

  const lease = createLeaseWriter(deps, row, controller);
  const report: ReportProgress = (progress): void => {
    const at = deps.now();
    // The durable half — throttled to the lease cadence, piggybacked on the heartbeat's own UPDATE.
    lease.report(progress, at);
    deps.emitEvent({
      type: "progress",
      workloadId: row.id,
      at,
      progress,
    });
  };

  const cancelTimers = startLeaseTimers(deps, row, controller, lease);
  const contribution = withRequestSpan({ traces: deps.traces, requestId: `workload:${row.id}` }, "workload.run", { kind: row.kind }, async () => {
    // The one point every run passes, so a row no door judged, whatever build stored it, still fails here. It judges the claim, the identity the run executes as.
    let funder: AdmittedFunder | null;
    try {
      await assertRunAuthority(
        deps,
        { caller: null, account: runAccount({ mode: row.mode, ownerId: claim.ownerId, funderUserId: claim.funderUserId }) },
        row.kind,
        row.params,
      );
      funder = await admitRunFunder(deps, claim.funderUserId);
    } catch (refusal) {
      // The body never starts, so its own cleanup never runs: the owning domain frees what the row held.
      await releaseUnrun(deps.contributions, row.kind, row.params, claim.ownerId);
      throw refusal;
    }
    return await dispatchAndRun(deps, { ctx: buildRunContext(row.id, claim, funder), row, report, signal: controller.signal });
  });
  let leaseFailed = false;
  let outcome:
    | { readonly kind: "success"; readonly result: StoredWorkloadResult }
    | { readonly kind: "failure"; readonly err: unknown; readonly aborted: boolean };
  // owned by outcome: the catch classifies the throw into outcome.kind "failure", and finalizeFailure marks the row failed and audits it. Ends if outcome stops reaching finalizeFailure.
  try {
    const result = await Promise.race([contribution, lease.failure]);
    outcome = { kind: "success", result };
  } catch (err) {
    const leaseFailure = err instanceof LeaseFailure;
    leaseFailed = leaseFailure;
    outcome = {
      kind: "failure",
      err: leaseFailure ? err.reason : err,
      aborted: !leaseFailure && controller.signal.aborted,
    };
  } finally {
    for (const cancel of cancelTimers) {
      cancel();
    }
    signal.removeEventListener("abort", onIncomingAbort);
    untrackRun();
  }
  if (leaseFailed) {
    // A lease failure aborts the contribution, but abort is cooperative. Do not stamp a terminal row while
    // the contribution is still unwinding (or still able to write); the runner owns that Promise to settlement.
    // owned by withRequestSpan, which sets the span ERROR status with the message before it rethrows (foundation/observability/tracing.ts); the row's recorded cause is the LeaseFailure in outcome. Ends if the contribution's own rejection must reach the row or the log.
    await contribution.catch(() => undefined);
  }
  // owned by outcome: a drain failure becomes outcome.kind "failure", which the finalizeFailure branch right below marks failed on the row and audits. Ends if outcome stops reaching finalizeFailure.
  try {
    await lease.drain();
  } catch (err) {
    outcome = { kind: "failure", err, aborted: false };
  }
  if (outcome.kind === "failure") {
    await finalizeFailure(deps, row, { aborted: outcome.aborted, err: outcome.err });
  } else {
    await finalizeOutcome(deps, row, { aborted: controller.signal.aborted, result: outcome.result });
  }
  await sweepSupersededTransient(deps, row);
}

async function finalizeOutcome(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow, args: { aborted: boolean; result: StoredWorkloadResult }): Promise<void> {
  // owned by finalizeFailure, called from this catch: it marks the row failed, emits the failed event and audits it. Ends if the catch stops calling finalizeFailure.
  try {
    await finalizeSuccess(deps, row, args);
  } catch (err) {
    await finalizeFailure(deps, row, { aborted: args.aborted, err });
  }
}

// A transient row that has ended replaces its owner's earlier finished ones of the kind. Deleting at the end and not at
// the next start keeps the earlier row readable until this one has a result, so a client still reading it never meets
// a missing row.
async function sweepSupersededTransient(deps: WorkloadRunnerDeps, row: WorkloadRunnableRow): Promise<void> {
  if (!resolveTransient(deps.contributions, row.kind, row.params)) {
    return;
  }
  // owned by the log line: the boot sweep deletes what this misses, and the run itself has already ended. Ends if a missed sweep starts to cost more than one stale row until the next boot.
  try {
    await deleteTerminalTransientWorkloads(deps.db, { kind: row.kind, ownerId: row.ownerId, exceptId: row.id });
  } catch (err) {
    getLog(deps.logger).warn({ err, workloadId: row.id, kind: row.kind }, "workloads: superseded transient rows were not deleted");
  }
}
