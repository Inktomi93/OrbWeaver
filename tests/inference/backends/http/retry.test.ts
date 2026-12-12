// @subject packages/inference/src/backends/http/retry.ts
// The pre-commit retry loop: a retryable failure backs off (exponential with jitter, or until a near rate-limit reset)
// and tries again; a failure after a delta streamed, a non-retryable one or the last attempt is thrown as it came.
// Every decision lands on the request span, and an abort in the middle of a backoff ends the wait at once.

import { ownText, ProviderError } from "@orb/inference";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { runWithPreCommitRetry } from "#inference/backends/http/retry.ts";
import { NO_PROVIDER_SECRETS, scrubbedText } from "#inference/contract/sanitize.ts";

const CLOCK = createFrozenClock();

const MIDPOINT = (): number => 0.5;
// The backoff every timed case states, so retuning the product's defaults moves no expectation here.
const BACKOFF = { baseMs: 500, maxMs: 8000 } as const;
const CLOCK_AT = 1_000_000;

interface SpanEvent {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string | number | boolean>>;
}

/** A timer that fires the moment it is armed, and the delays it was asked for. */
function instantTimers(): { readonly scheduleTimeout: (fn: () => void, ms: number) => () => void; readonly delays: number[] } {
  const delays: number[] = [];
  return {
    delays,
    scheduleTimeout: (fn, ms) => {
      delays.push(ms);
      fn();
      return () => undefined;
    },
  };
}

const rateLimited = (resetsAt?: number): ProviderError =>
  new ProviderError({ kind: "rate_limit", retryable: true, message: ownText`slow down`, ...(resetsAt === undefined ? {} : { resetsAt }) });
const classify = (err: unknown): ProviderError =>
  err instanceof ProviderError ? err : new ProviderError({ kind: "server", retryable: true, message: scrubbedText(String(err), NO_PROVIDER_SECRETS) });

/** An op that throws each of `failures` in turn, then returns "done". */
function failingThenDone(failures: readonly Error[]): { readonly op: () => Promise<string>; readonly calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    op: (): Promise<string> => {
      const failure = failures[calls];
      calls += 1;
      return failure === undefined ? Promise.resolve("done") : Promise.reject(failure);
    },
  };
}

test("a turn that succeeds on its third try backs off 500 then 1000 ms, and names both waits on the span", async () => {
  const timers = instantTimers();
  const events: SpanEvent[] = [];
  const retries: unknown[] = [];
  const { op } = failingThenDone([rateLimited(), rateLimited()]);

  const result = await runWithPreCommitRetry(op, classify, {
    now: CLOCK.now,
    scheduleTimeout: timers.scheduleTimeout,
    signal: new AbortController().signal,
    random: MIDPOINT,
    ...BACKOFF,
    addSpanEvent: (name, attrs) => events.push({ name, attrs }),
    onRetry: (notice) => retries.push({ attempt: notice.attempt, maxAttempts: notice.maxAttempts, delayMs: notice.delayMs }),
  });

  expect(result).toBe("done");
  expect(timers.delays).toStrictEqual([500, 1000]);
  expect(events).toStrictEqual([
    { name: "provider.retry", attrs: { attempt: 1, kind: "rate_limit", delayMs: 500 } },
    { name: "provider.retry", attrs: { attempt: 2, kind: "rate_limit", delayMs: 1000 } },
  ]);
  expect(retries).toStrictEqual([
    { attempt: 1, maxAttempts: 3, delayMs: 500 },
    { attempt: 2, maxAttempts: 3, delayMs: 1000 },
  ]);
});

test("jitter spreads a backoff over 80 to 120 percent of it, and no sleep passes the cap", async () => {
  const delayWith = async (random: () => number, options: { readonly baseMs?: number; readonly maxMs?: number } = {}): Promise<number> => {
    const timers = instantTimers();
    await runWithPreCommitRetry(failingThenDone([rateLimited()]).op, classify, {
      now: CLOCK.now,
      scheduleTimeout: timers.scheduleTimeout,
      signal: new AbortController().signal,
      random,
      ...BACKOFF,
      ...options,
    });
    return timers.delays[0] ?? Number.NaN;
  };

  expect(await delayWith(() => 0)).toBe(400);
  expect(await delayWith(() => 0.999)).toBe(600);
  expect(await delayWith(MIDPOINT, { baseMs: 10_000 })).toBe(8000);
  expect(await delayWith(MIDPOINT, { baseMs: 10_000, maxMs: 2500 })).toBe(2500);
});

test("a backoff of zero retries at once and arms no timer", async () => {
  const timers = instantTimers();
  const { op, calls } = failingThenDone([rateLimited()]);

  expect(
    await runWithPreCommitRetry(op, classify, {
      now: CLOCK.now,
      scheduleTimeout: timers.scheduleTimeout,
      signal: new AbortController().signal,
      random: MIDPOINT,
      baseMs: 0,
    }),
  ).toBe("done");
  expect(calls()).toBe(2);
  expect(timers.delays).toStrictEqual([]);
});

test("a rate-limit reset that is near is waited out exactly, and one that is far or past gets the exponential backoff", async () => {
  const delayFor = async (resetsAt: number | undefined, now: () => number): Promise<number> => {
    const timers = instantTimers();
    await runWithPreCommitRetry(failingThenDone([rateLimited(resetsAt)]).op, classify, {
      scheduleTimeout: timers.scheduleTimeout,
      signal: new AbortController().signal,
      random: MIDPOINT,
      ...BACKOFF,
      now,
    });
    return timers.delays[0] ?? Number.NaN;
  };
  const clock = (): number => CLOCK_AT;

  expect(await delayFor(CLOCK_AT + 3000, clock)).toBe(3000);
  expect(await delayFor(CLOCK_AT + 30_000, clock)).toBe(8000);
  expect(await delayFor(CLOCK_AT + 30_001, clock)).toBe(500);
  expect(await delayFor(CLOCK_AT - 1, clock)).toBe(500);
  expect(await delayFor(CLOCK_AT, clock)).toBe(500);
});

test("a failure after a delta streamed is thrown as it came with the committed reason, even with attempts left", async () => {
  const timers = instantTimers();
  const events: SpanEvent[] = [];
  const failure = rateLimited();
  let calls = 0;

  await expect(
    runWithPreCommitRetry(
      (markCommitted) => {
        calls += 1;
        markCommitted();
        return Promise.reject(failure);
      },
      classify,
      {
        now: CLOCK.now,
        scheduleTimeout: timers.scheduleTimeout,
        signal: new AbortController().signal,
        random: MIDPOINT,
        addSpanEvent: (name, attrs) => events.push({ name, attrs }),
      },
    ),
  ).rejects.toBe(failure);

  expect(calls).toBe(1);
  expect(timers.delays).toStrictEqual([]);
  expect(events).toStrictEqual([{ name: "provider.retry.abandoned", attrs: { attempt: 1, kind: "rate_limit", reason: "committed" } }]);
});

test("a non-retryable failure and the last attempt each stop the loop with their own reason", async () => {
  const events: SpanEvent[] = [];
  const addSpanEvent = (name: string, attrs: SpanEvent["attrs"]): number => events.push({ name, attrs });
  const timers = instantTimers();
  const base = { now: CLOCK.now, scheduleTimeout: timers.scheduleTimeout, signal: new AbortController().signal, random: MIDPOINT, ...BACKOFF, addSpanEvent };

  const invalid = new ProviderError({ kind: "invalid", retryable: false, message: ownText`bad request` });
  const refused = failingThenDone([invalid]);
  await expect(runWithPreCommitRetry(refused.op, classify, base)).rejects.toBe(invalid);
  expect(refused.calls()).toBe(1);

  const last = rateLimited();
  const exhausted = failingThenDone([rateLimited(), last]);
  await expect(runWithPreCommitRetry(exhausted.op, classify, { ...base, maxAttempts: 2 })).rejects.toBe(last);
  expect(exhausted.calls()).toBe(2);

  expect(events).toStrictEqual([
    { name: "provider.retry.abandoned", attrs: { attempt: 1, kind: "invalid", reason: "non-retryable" } },
    { name: "provider.retry", attrs: { attempt: 1, kind: "rate_limit", delayMs: 500 } },
    { name: "provider.retry.abandoned", attrs: { attempt: 2, kind: "rate_limit", reason: "exhausted" } },
  ]);
});

test("a stop during a backoff cancels the timer and fails the turn as aborted without waiting the sleep out", async () => {
  const controller = new AbortController();
  let cancelled = 0;
  const { op, calls } = failingThenDone([rateLimited()]);
  const pending = runWithPreCommitRetry(op, classify, {
    now: CLOCK.now,
    scheduleTimeout: () => {
      // The caller presses Stop while the sleep is armed; the timer itself never fires.
      queueMicrotask(() => controller.abort());
      return () => {
        cancelled += 1;
      };
    },
    signal: controller.signal,
    random: MIDPOINT,
  });

  await expect(pending).rejects.toMatchObject({ kind: "aborted", retryable: false });
  expect(cancelled).toBe(1);
  expect(calls()).toBe(1);
});

test("a stop that arrived before the backoff begins fails the turn as aborted with the timer never armed to completion", async () => {
  const controller = new AbortController();
  controller.abort();
  const timers = instantTimers();
  const { op } = failingThenDone([rateLimited()]);

  await expect(
    runWithPreCommitRetry(op, classify, { now: CLOCK.now, scheduleTimeout: timers.scheduleTimeout, signal: controller.signal, random: MIDPOINT }),
  ).rejects.toMatchObject({
    kind: "aborted",
    retryable: false,
  });
  expect(timers.delays).toStrictEqual([]);
});

// An abort reason is any thrown value, so a reason that quotes a credential reaches the aborted failure's cause scrubbed.
test("a stop whose reason quotes a bearer token fails the turn as aborted with the reason's words and without the token", async () => {
  const token = "synthetic-abort-fixture-token";
  const controller = new AbortController();
  controller.abort(new Error(`upstream said Bearer ${token}`));
  const { op } = failingThenDone([rateLimited()]);

  const failure = await runWithPreCommitRetry(op, classify, {
    now: CLOCK.now,
    scheduleTimeout: instantTimers().scheduleTimeout,
    signal: controller.signal,
    random: MIDPOINT,
  }).then(
    () => "resolved",
    (err: unknown) => err,
  );
  expect(failure).toMatchObject({ kind: "aborted", cause: { message: expect.stringContaining("upstream said Bearer") } });
  expect(failure instanceof ProviderError ? failure.cause?.message : "not a provider error").not.toContain(token);
});
