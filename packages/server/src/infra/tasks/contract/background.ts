import type { ScheduleOp } from "@orb/kit/time";
import type { DetachedSupervision } from "#foundation/observability";

/** Execution lifetime for detached work whose own boundary has already reported its failures. */
export interface BackgroundWork extends AsyncDisposable {
  readonly signal: AbortSignal;
  readonly cancel: () => void;
  readonly track: (settled: Promise<void>) => void;
  readonly settle: () => Promise<void>;
  /** Settles like {@link BackgroundWork.settle} until `ms` passes, then stops waiting on what is still pending and
   *  returns its names: that work ignored cancellation, so the lifetime no longer waits on it. The lifetime refuses
   *  new work once this returns. */
  readonly settleWithin: (schedule: ScheduleOp, ms: number) => Promise<readonly string[]>;
  readonly supervise: DetachedSupervision["superviseDetached"];
}
