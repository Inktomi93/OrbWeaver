// @subject packages/server/src/domain/buddy/substrate/serial-calls.ts
// A backend may hand a round's calls over together; the chain runs them one at a time in hand-over order, and a failed
// call does not stall the calls after it.

import { expect, test } from "@orb/testkit/node";
import { serialCalls } from "#server/domain/buddy/substrate/serial-calls.ts";

test("calls handed over at once start one at a time in hand-over order", async () => {
  const ran: string[] = [];
  const gates = new Map<string, () => void>();
  const secondStarted = Promise.withResolvers<void>();
  const execute = serialCalls(async (call: string) => {
    ran.push(`start ${call}`);
    if (call === "two") {
      secondStarted.resolve();
    }
    await new Promise<void>((resolve) => gates.set(call, resolve));
    ran.push(`end ${call}`);
    return call;
  });

  const first = execute("one");
  const second = execute("two");
  // The second waits for the first to settle, not racing it.
  await Promise.resolve();
  expect(ran).toStrictEqual(["start one"]);
  gates.get("one")?.();
  await expect(first).resolves.toBe("one");
  await secondStarted.promise;
  expect(ran).toStrictEqual(["start one", "end one", "start two"]);
  gates.get("two")?.();
  await expect(second).resolves.toBe("two");
  expect(ran).toStrictEqual(["start one", "end one", "start two", "end two"]);
});

test("a call that rejects keeps its own error and does not stall the calls after it", async () => {
  const ran: string[] = [];
  const execute = serialCalls((call: string) => {
    ran.push(call);
    if (call === "boom") {
      throw new Error("boom");
    }
    return call;
  });

  const failed = execute("boom");
  const next = execute("after");
  await expect(failed).rejects.toThrow("boom");
  await expect(next).resolves.toBe("after");
  expect(ran).toStrictEqual(["boom", "after"]);
});
