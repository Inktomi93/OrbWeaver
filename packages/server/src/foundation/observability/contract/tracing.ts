import type { RequestTrace } from "@orb/contracts/debug";
import type { OwnSpanAttrs } from "@orb/inference";

type ScalarAttribute = string | number | boolean;

/** Callers supply scalar metadata; native SDK arrays are accepted only by the serialization boundary. */
export interface SpanAttrs {
  [key: string]: ScalarAttribute | undefined;
}

/** One composition root's sealed request traces, newest first; the root's `/api/_debug/traces` reads serve it. */
export interface TraceRing {
  readonly recent: (limit: number) => RequestTrace[];
  readonly get: (requestId: string) => RequestTrace | undefined;
}

/** The two detached-work boundaries one root's logger and trace ring record (`createDetachedSupervision`). */
export interface DetachedSupervision {
  readonly superviseDetached: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(
    requestId: string,
    name: string,
    attrs: Attrs,
    operation: () => unknown,
  ) => void;
  readonly superviseSettled: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(
    requestId: string,
    name: string,
    attrs: Attrs,
    operation: () => unknown,
  ) => Promise<void>;
}
