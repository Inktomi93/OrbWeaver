// @subject packages/server/src/foundation/observability/tracing.ts
import type { ScrubbedText } from "@orb/inference";
import type { addSpanEvent, DetachedSupervision, setSpanAttrs, span, withRequestSpan } from "@orb/server/foundation/observability";
import { expectTypeOf, test } from "vitest";

interface Held {
  readonly openSpan: typeof span;
  readonly addEvent: typeof addSpanEvent;
  readonly setAttrs: typeof setSpanAttrs;
  readonly openRoot: typeof withRequestSpan;
  readonly supervision: DetachedSupervision;
  readonly widened: string;
  readonly minted: ScrubbedText;
  readonly counts: Readonly<Record<string, number>>;
}

test("a server span, its events and its attributes take own values or scrubbed text, never a widened string", () => {
  const traced = async ({ openSpan, addEvent, setAttrs, widened, minted, counts }: Held): Promise<void> => {
    await openSpan("trpc.chat.send", () => undefined, { "trpc.type": "mutation", "trpc.path": minted, depth: 2, ok: true, absent: undefined });
    await openSpan("plain", () => undefined);
    addEvent("plane.degraded", { error: minted });
    addEvent("bare");
    setAttrs({ "trpc.ok": false, "trpc.errorCode": minted });
    // @ts-expect-error a request path can carry a credential in a query string
    await openSpan("trpc.chat.send", () => undefined, { "trpc.path": widened });
    // @ts-expect-error an error's message is a runtime word
    addEvent("plane.degraded", { error: widened });
    // @ts-expect-error a plugin's own name
    setAttrs({ transform: widened });
    // @ts-expect-error each key is a runtime word
    addEvent("usage", counts);
  };
  expectTypeOf(traced).returns.toEqualTypeOf<Promise<void>>();
});

test("a request root and detached work take own values or scrubbed text, never a widened string", () => {
  const detached = async ({ openRoot, supervision, widened, minted }: Held): Promise<void> => {
    await openRoot({ traces: null, requestId: "r" }, "http GET", { "http.method": minted }, () => undefined);
    supervision.superviseDetached("d", "plugin.event.deliver", { pluginSlug: minted }, () => undefined);
    await supervision.superviseSettled("s", "egress.cleanup", { reason: "agent-close" }, () => undefined);
    // @ts-expect-error a request path is the caller's word
    await openRoot({ traces: null, requestId: "r" }, "http GET", { "http.path": widened }, () => undefined);
    // @ts-expect-error a plugin's slug is the author's word
    supervision.superviseDetached("d", "plugin.event.deliver", { pluginSlug: widened }, () => undefined);
    // @ts-expect-error a reason a caller widened
    await supervision.superviseSettled("s", "egress.cleanup", { reason: widened }, () => undefined);
  };
  expectTypeOf(detached).returns.toEqualTypeOf<Promise<void>>();
});
