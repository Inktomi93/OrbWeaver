import type { OwnSpanAttrs } from "@orb/inference";
import type { Logger, SpanAttrs, TraceRing } from "#foundation/observability";
import { createDetachedSupervision } from "#foundation/observability";
import type { BackgroundWork } from "./contract/background.ts";

/** Own the cancellation and settlement of work that outlives its initiating request; each task's tree seals into the
 *  root's `traces`, and a failure outside a request reports through the root's `log`. */
export function createBackgroundWork(log: Logger, traces: TraceRing | null): BackgroundWork {
  const { superviseSettled: settled } = createDetachedSupervision(log, traces);
  const controller = new AbortController();
  const pending = new Set<Promise<void>>();
  let closed = false;
  const track: BackgroundWork["track"] = (task) => {
    const completion = task.then(() => {
      pending.delete(completion);
    });
    pending.add(completion);
  };
  const settle = async (): Promise<void> => {
    while (pending.size > 0) {
      await Promise.all([...pending]);
    }
  };
  return {
    signal: controller.signal,
    cancel: () => controller.abort(),
    track,
    settle,
    supervise: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(requestId: string, name: string, attrs: Attrs, operation: () => unknown): void => {
      if (closed) {
        throw new Error("cannot start work on a closed background-work lifetime");
      }
      track(settled<Attrs>(requestId, name, attrs, operation));
    },
    async [Symbol.asyncDispose](): Promise<void> {
      controller.abort();
      await settle();
      closed = true;
    },
  };
}
