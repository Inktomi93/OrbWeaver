// @subject packages/inference/src/backends/dispatch.ts
// @subject packages/inference/src/backends/http/abort-flatten.ts

import { WIRE } from "@orb/contracts/inference";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CONFORMANCE_CHAT_ROUTES,
  CONFORMANCE_WIRES,
  cancellationTaskFor,
  driveCancellable,
  driveInFlightAbort,
  settledProviderError,
} from "./runtime.fixtures.ts";

const POISONED_REASON = new DOMException("connection timeout: the network overload handler cancelled", "TimeoutError");

// A plain error carries no abort name, so only the reason-flattening keeps its words from reading as a transport fault.
const POISONED_PLAIN_REASON = new Error("connection timeout: the network overload handler cancelled");

const POISON_WORDS = ["connection", "timeout", "overload", "network"] as const;

for (const wire of CONFORMANCE_WIRES) {
  const task = cancellationTaskFor(wire);
  // Not a `cellTest`: cancellation binds every wire, and `cancellationTaskFor` throws rather than skips if a
  // wire has no drivable task at all — an unprobeable wire must be a failure, never an absent row.
  test(`${wire} — an abort is the flattened abort outcome on its ${task} task, and the caller's reason never leaks`, async () => {
    const controller = new AbortController();
    controller.abort(POISONED_REASON);
    const { error, value } = await settledProviderError(() => driveCancellable(wire, controller.signal));

    expect(value, "a cancelled call resolved instead of aborting").toBeUndefined();
    expect(error?.kind, "cancellation kind").toBe("aborted");
    expect(error?.retryable, "an abort is never retryable — a retry re-buys the cancelled work").toBe(false);
    const message = error?.message ?? "";
    for (const word of POISON_WORDS) {
      expect(message.toLowerCase(), `the caller's abort reason leaked "${word}" into the provider error`).not.toContain(word);
    }
  });
}

// The abort that lands after the request left is the other half of the law: the caller's reason reaches the transport as
// the fetch's rejection, which the classifier would read as a retryable fault if the abort were not flattened. The retry
// backoff's own abort check is a second layer, so this case goes red only when both give way.
forEachNonEmpty(
  CONFORMANCE_CHAT_ROUTES.filter(({ wire }) => wire !== WIRE.agentSdk),
  "hosted chat routes",
  (route) => {
    test(`${route.wire}/${route.api} — an abort while the request is in flight is the flattened abort outcome, sent once`, async () => {
      const { error, value, requests } = await driveInFlightAbort(route, POISONED_PLAIN_REASON);

      expect(requests, "the turn put its request on the wire before the abort").toBe(1);
      expect(value, "a cancelled call resolved instead of aborting").toBeUndefined();
      expect(error?.kind, "cancellation kind").toBe("aborted");
      expect(error?.retryable, "an abort is never retryable").toBe(false);
      for (const word of POISON_WORDS) {
        expect((error?.message ?? "").toLowerCase(), `the caller's abort reason leaked "${word}" into the provider error`).not.toContain(word);
      }
    });
  },
);

test("the cancellation matrix covers every wire — no wire is excused from the one law that binds all of them", () => {
  // The positive control on the matrix itself: a silent shortfall here would make every arm above pass while
  // covering less than it claims, which is the vacuity this suite exists to make impossible.
  expect(CONFORMANCE_WIRES.map((wire) => `${wire}:${cancellationTaskFor(wire)}`)).toEqual([
    "openai-compat:chat",
    "anthropic-messages:chat",
    "google-generative-ai:chat",
    "agent-sdk:chat",
    "local-light:embed",
  ]);
});
