// @subject packages/inference/src/catalog/joined-warm.ts
// One warm runs per key and every caller that asks while it runs shares it. A caller stops waiting on its own abort; the
// warm itself is aborted only when the last waiter leaves by abort, so a warm another caller still waits on keeps running.
// A caller that is already aborted starts nothing.
import { ownText, ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { joinedWarms } from "#inference/catalog/joined-warm.ts";

const CANCELLED = "the warm was cancelled";
const KEY = "warm:one";

/** A warm the case settles by hand: how many times it started and the signal each start was given. */
function gatedWarm(): {
  readonly run: (signal: AbortSignal) => Promise<string>;
  readonly starts: () => number;
  readonly signals: readonly AbortSignal[];
  readonly settle: (value: string) => void;
} {
  const gate = Promise.withResolvers<string>();
  const signals: AbortSignal[] = [];
  return {
    run: (signal): Promise<string> => {
      signals.push(signal);
      return gate.promise;
    },
    starts: (): number => signals.length,
    signals,
    settle: (value): void => gate.resolve(value),
  };
}

const settledWith = async (pending: Promise<unknown>): Promise<unknown> =>
  await pending.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );

test("two callers share one warm run and both read its answer", async () => {
  const join = joinedWarms<string>(ownText`${CANCELLED}`);
  const warm = gatedWarm();
  const first = join(KEY, new AbortController().signal, warm.run);
  const second = join(KEY, new AbortController().signal, warm.run);
  warm.settle("rows");
  expect(await Promise.all([first, second])).toEqual(["rows", "rows"]);
  expect(warm.starts()).toBe(1);
});

test("a caller that is already aborted starts no warm and is refused with the cancelled text", async () => {
  const join = joinedWarms<string>(ownText`${CANCELLED}`);
  const warm = gatedWarm();
  const gone = new AbortController();
  gone.abort();
  const refused = await settledWith(join(KEY, gone.signal, warm.run));
  expect(refused).toMatchObject({ error: expect.any(ProviderError) });
  expect(refused).toMatchObject({ error: { kind: "aborted", retryable: false, message: CANCELLED } });
  expect(warm.starts()).toBe(0);
  // The control: the same key with a live caller does start the warm.
  const live = join(KEY, new AbortController().signal, warm.run);
  warm.settle("rows");
  expect(await live).toBe("rows");
  expect(warm.starts()).toBe(1);
});

test("the warm is aborted only when its last waiter leaves by abort, and the next caller starts a fresh warm", async () => {
  const join = joinedWarms<string>(ownText`${CANCELLED}`);
  const warm = gatedWarm();
  const leaving = new AbortController();
  const staying = new AbortController();
  const first = settledWith(join(KEY, leaving.signal, warm.run));
  const second = settledWith(join(KEY, staying.signal, warm.run));
  leaving.abort();
  expect(await first).toMatchObject({ error: { kind: "aborted", message: CANCELLED } });
  // One waiter remains, so the warm another caller still waits on keeps running.
  expect(warm.signals[0]?.aborted).toBe(false);
  staying.abort();
  expect(await second).toMatchObject({ error: { kind: "aborted", message: CANCELLED } });
  expect(warm.signals[0]?.aborted).toBe(true);
  const fresh = gatedWarm();
  const next = join(KEY, new AbortController().signal, fresh.run);
  fresh.settle("again");
  expect(await next).toBe("again");
  expect(fresh.starts()).toBe(1);
});

test("a waiter that leaves after the warm settled aborts nothing", async () => {
  const join = joinedWarms<string>(ownText`${CANCELLED}`);
  const warm = gatedWarm();
  const caller = new AbortController();
  const pending = join(KEY, caller.signal, warm.run);
  warm.settle("rows");
  expect(await pending).toBe("rows");
  caller.abort();
  expect(warm.signals[0]?.aborted).toBe(false);
});
