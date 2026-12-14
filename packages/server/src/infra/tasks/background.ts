import type { OwnSpanAttrs } from "@orb/inference";
import type { Logger, SpanAttrs, TraceRing } from "#foundation/observability";
import { createDetachedSupervision } from "#foundation/observability";
import type { BackgroundWork } from "./contract/background.ts";

// The name a shutdown logs for work handed in through `track`, which carries none of its own.
const UNNAMED_TASK = "tracked";

/** Own the cancellation and settlement of work that outlives its initiating request; each task's tree seals into the
 *  root's `traces`, and a failure outside a request reports through the root's `log`. */
export function createBackgroundWork(log: Logger, traces: TraceRing | null): BackgroundWork {
  const { superviseSettled: settled } = createDetachedSupervision(log, traces);
  const controller = new AbortController();
  // Each pending completion with the name a shutdown that abandons it logs.
  const pending = new Map<Promise<void>, string>();
  let closed = false;
  const trackNamed = (task: Promise<void>, name: string): void => {
    const completion = task.then(() => {
      pending.delete(completion);
    });
    pending.set(completion, name);
  };
  const track: BackgroundWork["track"] = (task) => trackNamed(task, UNNAMED_TASK);
  const settle = async (): Promise<void> => {
    while (pending.size > 0) {
      await Promise.all([...pending.keys()]);
    }
  };
  const settleWithin: BackgroundWork["settleWithin"] = async (schedule, ms) => {
    const expired = Promise.withResolvers<void>();
    const stop = schedule(expired.resolve, ms);
    try {
      await Promise.race([settle(), expired.promise]);
    } finally {
      stop();
    }
    // The shutdown's wait is over: work supervised from here on is refused, so nothing can hold the final settle.
    closed = true;
    const abandoned = [...pending.values()];
    pending.clear();
    return abandoned;
  };
  return {
    signal: controller.signal,
    cancel: () => controller.abort(),
    track,
    settle,
    settleWithin,
    supervise: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(requestId: string, name: string, attrs: Attrs, operation: () => unknown): void => {
      if (closed) {
        throw new Error("cannot start work on a closed background-work lifetime");
      }
      trackNamed(settled<Attrs>(requestId, name, attrs, operation), name);
    },
    async [Symbol.asyncDispose](): Promise<void> {
      controller.abort();
      await settle();
      closed = true;
    },
  };
}
