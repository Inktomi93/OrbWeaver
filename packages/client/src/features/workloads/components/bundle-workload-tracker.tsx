// bundle-workload-tracker — a render-nothing tail on ONE `import-bundle` workload's live room (the SAME seam
// the Workloads pane's rows use) that lifts progress + the terminal outcome to the caller. Mounted by the
// import section ONLY while an import runs (the "mounted per active row" shape of use-workload-stream); its
// unmount detaches the room. The bundle runner reports a message (no pct), so progress is typically
// indeterminate — the section shows an indeterminate bar + label.
//
// THE RECONNECT GAP IS RE-DERIVED, NOT WAITED OUT (#248). A socket drop is recoverable and tab-wide, so
// #222 correctly stopped answering it with a per-run terminal state — but that left this tracker with no
// answer at all: a run that SUCCEEDED inside the gap emitted its terminal event to nobody, and the import
// section sat on an indeterminate bar for as long as the user left it open. The healthy consumers
// (`use-workload-stream`, `use-inbox-stream`) answer `onSocketLive` by re-reading the authoritative state;
// this one does the same with the read that fits its shape — the row itself, because unlike the pane it is
// not driven by a list query and has exactly one run to resolve. The durable `status`/`error`/`result`
// columns ARE the truth the stream was only reporting (`workload-row.ts`: the last progress snapshot is
// "the reconnect truth — no subscription needed").

import type { ImportPreview } from "@orb/contracts/import";
import type { WorkloadId } from "@orb/kit/ids";
import { useEffect, useRef } from "react";
import { RECOVERY_RETRY_BACKOFF_MS, useTRPCClient } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import type { WorkloadSubscriptionHandlers } from "../hooks/use-workload-subscription.ts";
import { useWorkloadSubscription } from "../hooks/use-workload-subscription.ts";
import type { BundleCounts } from "../lib/portability-model.ts";
import { asBundleCounts, asImportPreview } from "../lib/portability-model.ts";
import { friendlyWorkloadError } from "../lib/workloads-failure-copy.ts";
import { toProgressView } from "../lib/workloads-model.ts";

export interface BundleWorkloadTrackerProps {
  readonly workloadId: WorkloadId;
  readonly onProgress: WorkloadSubscriptionHandlers["onProgress"];
  /** `preview` is what a dry run reported, null for a real run. */
  readonly onSucceeded: (counts: BundleCounts, preview: ImportPreview | null) => void;
  readonly onFailed: (message: string) => void;
}

/** The message a failed row shows when the server stored no reason. */
const UNEXPLAINED_FAILURE = "The import failed. Check the Jobs pane for its status.";
const CANCELLED_MESSAGE = "The import was cancelled.";

/** What a failed run says: the words for a failure the client knows, else the stored reason, else the fallback. */
function failureLine(error: string | null): string {
  return error === null ? UNEXPLAINED_FAILURE : (friendlyWorkloadError(error) ?? error);
}

/** Tail the import workload; forward progress, and resolve on the terminal event. Renders nothing. */
export function BundleWorkloadTracker({ workloadId, onProgress, onSucceeded, onFailed }: BundleWorkloadTrackerProps): null {
  const trpcClient = useTRPCClient();
  const id = workloadId;
  // NOTHING THIS TRACKER STARTED MAY SPEAK AFTER IT IS GONE. Two halves, and the timer was only one
  // of them:
  //   · the retry `setTimeout` had no cancel, so a tracker torn down mid-ladder still fired up to ~1s later;
  //   · the `workloads.get` REQUEST itself has no cancel either — an unmount while it is in flight still ran
  //     the `.then` and called `onSucceeded`/`onFailed`/`onProgress` on a caller that is gone, bounded by
  //     network latency rather than by the ladder's ~1s.
  // The timers are a SET, not one handle: `onSocketLive` can fire again while a ladder is pending, so two can
  // legitimately overlap and both owe a cancel. `alive` covers the request half, and both flip in the SAME
  // cleanup so there is one teardown to reason about. Read and written only in callbacks and that cleanup,
  // never during render.
  //
  // Two arms to hold: both are red against this file's pre-fix shape (8efdc3f533^): an unmount
  // while the read is in flight reported `onSucceeded` on a gone caller, and a read that failed after teardown
  // scheduled another attempt. Reaching `reconcile` needs a socket DROP AND RE-ATTACH (`onSocketLive` is
  // deliberately not fired on a room's first live edge — `use-workload-subscription.ts` / BOOT-4X), which the
  // CT drives with `routeOrbSocket`'s `dropFirstConnection`, and the teardown is sequenced against a HELD
  // request rather than a sleep. STILL UNPINNED, stated where the fix is: the `clearTimeout` sweep of an
  // ALREADY-TICKING timer — reaching that state means beating the 250ms first backoff with a click, and the
  // page-clock fake that would make it deterministic freezes the reconnect the scenario is built on.
  const retryTimersRef = useRef<Set<ReturnType<typeof setTimeout>> | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return (): void => {
      aliveRef.current = false;
      for (const handle of retryTimersRef.current ?? []) {
        clearTimeout(handle);
      }
      retryTimersRef.current?.clear();
    };
  }, []);

  /**
   * RE-DERIVE THE RUN AFTER A GAP — AND DO NOT GO PERMANENTLY SILENT IF THAT READ FAILS.
   *
   * The #222/#248 ruling stands and is preserved: a failed READ is not a failed IMPORT, so nothing here may
   * turn a transient read error into a terminal claim about the run. What the ruling did NOT cover is that
   * this read is the ONLY channel for a terminal event emitted while the socket was down — so an empty
   * rejection handler meant one unlucky request left the import bar spinning for as long as the pane stayed
   * open, with the run long since finished. Retrying is the answer that satisfies both: still no terminal
   * claim, but the gap actually gets closed. The ladder is short and bounded — the next reconnect brings
   * another `onSocketLive` anyway, so this only has to survive a flap that outlives the reconnect by a beat.
   */
  /** Report the durable row the gap-heal read back. Split out from the `.then` so the alive guard and the
   *  status dispatch are one decision each rather than one nested chain. */
  const report = (row: Awaited<ReturnType<typeof trpcClient.workloads.get.query>>): void => {
    if (row.status === "succeeded") {
      onSucceeded(asBundleCounts(row.result), asImportPreview(row.result));
      return;
    }
    if (row.status === "failed" || row.status === "worker_died") {
      onFailed(failureLine(row.error));
      return;
    }
    if (row.status === "cancelled") {
      onFailed(CANCELLED_MESSAGE);
      return;
    }
    if (row.progress !== null) {
      // Still running: the durable snapshot replaces whatever the bar was showing when the gap opened.
      onProgress(toProgressView(row.progress));
    }
  };

  const reconcile = (attempt: number): void => {
    // The rejection arm owns a failed read (a tRPC failure): it schedules the next `reconcile(attempt + 1)` from
    // RECOVERY_RETRY_BACKOFF_MS, and the stream's `onSocketLive` re-arms `reconcile(0)`. A failed read is never turned
    // into a terminal claim about the run. A throw from `report` is a fault and is not caught here.
    void trpcClient.workloads.get.query({ id }).then(
      (row): void => {
        if (aliveRef.current) {
          report(row); // …and if it is NOT alive: torn down mid-read, so the caller and its callbacks are gone
        }
      },
      (error: unknown): void => {
        rethrowUnlessTrpcFailure(error);
        if (!aliveRef.current) {
          return; // …and a failed read after teardown schedules nothing either
        }
        const backoff = RECOVERY_RETRY_BACKOFF_MS[attempt];
        if (backoff === undefined) {
          return; // out of attempts — the stream is still attached and remains the authority
        }
        retryTimersRef.current ??= new Set();
        const timers = retryTimersRef.current;
        const handle = setTimeout((): void => {
          timers.delete(handle);
          reconcile(attempt + 1);
        }, backoff);
        timers.add(handle);
      },
    );
  };

  useWorkloadSubscription({
    workloadId: id,
    onProgress,
    onEvent: (event) => {
      if (event.type === "succeeded") {
        onSucceeded(asBundleCounts(event.result), asImportPreview(event.result));
      } else if (event.type === "failed") {
        onFailed(failureLine(event.error.message));
      } else if (event.type === "cancelled") {
        onFailed(CANCELLED_MESSAGE);
      }
      // started/status: no terminal outcome for the import tracker
    },
    onError: () => onFailed("The import stream ended. Check the Jobs pane for its status."),
    onSocketLive: (): void => reconcile(0),
  });
  return null;
}
