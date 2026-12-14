import type { Principal } from "@orb/contracts/identity";
import type { StartWorkloadInput, WorkloadKind, WorkloadMode, WorkloadRef } from "@orb/contracts/workloads";
import type { UserId, WorkloadId } from "@orb/kit/ids";

/** A row that may still run, of any kind, with its params as stored: a row this build cannot parse still names what it holds. */
export interface ActiveWorkloadRow {
  readonly kind: WorkloadKind;
  readonly params: unknown;
}

interface StartWorkloadBase {
  readonly input: StartWorkloadInput;
  readonly mode: WorkloadMode;
  readonly targetOwnerId?: UserId | null;
  readonly ownerId: UserId | null;
  readonly dependsOn?: readonly WorkloadId[];
  readonly scheduledAt?: number;
  /** "Start this unit, or hand me the run that already holds its slot." A caller whose next act needs an
   *  ACTIVE workload of this unit — a DAG builder that must chain a dependent on it — cannot use the bare
   *  conflict: `DomainConflictError` says the work is in flight but not WHICH row is doing it, so the only
   *  thing it can do is swallow the refusal and lose the edge. With this set, the single-active collision
   *  resolves to the ACTIVE row's id instead of throwing, and the caller's `dependsOn` survives whether this
   *  call created the row or found it. NOT the wire's to send — it is an internal/system-trigger intent, and
   *  the transport `start` proc does not carry it: a person clicking "Run" is told the run is already going,
   *  which is the honest answer for a person. `dependsOn`/`scheduledAt` supplied alongside an ADOPTED row are
   *  necessarily dropped — the adopted row was admitted under its own. Absent ⇒ the conflict throws. */
  readonly adoptActive?: boolean;
}

/** Request funding is derived; trusted producers must state whether they admit model spending. */
export type StartWorkloadParams = StartWorkloadBase &
  ({ readonly caller: Principal; readonly funderUserId?: never } | { readonly caller: null; readonly funderUserId: UserId | null });

export type StartWorkloadOp = (params: StartWorkloadParams) => Promise<WorkloadRef>;

/** Delete every row `ownerId` holds of `kind`, whatever its status, and say how many went. The engine plane: the owner
 *  is the one a domain's own delete names, never a caller's input. */
export type PurgeOwnerWorkloadsOp = (ownerId: UserId, kind: WorkloadKind) => Promise<number>;
