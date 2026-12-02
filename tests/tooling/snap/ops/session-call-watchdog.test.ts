import process from "node:process";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "../../../../tooling/src/floor/cli/exit-contract.ts";
import { SNAP_BASES_MS } from "../../../../tooling/src/snap/lib/budgets.ts";
import { diskSafeOp } from "../../../../tooling/src/snap/lib/disk-safe-argv.ts";
import type { CallPhaseLedger } from "../../../../tooling/src/snap/ops/call-phases.ts";
import { markCallPhase, openCallPhaseLedger } from "../../../../tooling/src/snap/ops/call-phases.ts";
import { parseSnapArgs } from "../../../../tooling/src/snap/ops/parse.ts";
import { isTerminalSessionCallError, runSessionCallWithinBudget, sessionCallWatchdogBaseMs } from "../../../../tooling/src/snap/ops/session-call-watchdog.ts";
import { refuseTerminalSessionRequest, sessionCallBudget } from "../../../../tooling/src/snap/ops/session-daemon-request.ts";

type WatchdogState = Parameters<typeof runSessionCallWithinBudget>[0];

/** A recovery clock too short to wait for anything — the terminal arms below need the outer wait to expire. */
const INSTANT_RECOVERY_BASE_MS = 1;
const NAVIGATE_MS = 7;

function watchdogState(): WatchdogState {
  return { name: "non-page-hang", recover: () => Promise.resolve(), recoveryBaseMs: INSTANT_RECOVERY_BASE_MS };
}

async function caughtError(work: Promise<number>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw error;
  }
  throw new Error("expected watchdog work to reject");
}

test("a never-resolving non-page call reaches a terminal timeout without a second unbounded await", async () => {
  const never = new Promise<number>(() => undefined);
  const error = await caughtError(runSessionCallWithinBudget(watchdogState(), diskSafeOp([], "heap parser"), () => never, 1));
  expect(error.message).toContain("ORB-LOAD-KILL");
  expect(isTerminalSessionCallError(error)).toBe(true);
});

test("a timed-out call names the phase it stopped in and the time each earlier phase took", async () => {
  const hung = async (): Promise<number> => {
    markCallPhase("navigate");
    await sleep(QUIET_BUDGET_MS / 5);
    markCallPhase("page-arm", "shot");
    return await new Promise<number>(() => undefined);
  };
  const error = await caughtError(runSessionCallWithinBudget(watchdogState(), diskSafeOp([], "hung shot"), hung, QUIET_BUDGET_MS));
  expect(error.message).toContain("ORB-LOAD-KILL");
  expect(error.message).toMatch(/in flight: page-arm shot \d+ms; before it: navigate \d+ms\)/u);
});

test("a mark from a call's work after its ledger closed reaches no ledger, so a one-shot run records nothing", () => {
  const clock = createFrozenClock();
  const describeClosed = ((): CallPhaseLedger["describe"] => {
    using ledger = openCallPhaseLedger(clock.now(), clock.now);
    markCallPhase("navigate");
    return ledger.describe;
  })();
  clock.advance(NAVIGATE_MS);
  // The timed-out work keeps running through recovery and marks on; the closed ledger must not grow.
  markCallPhase("settle");
  expect(describeClosed(clock.now())).toBe(`in flight: navigate ${String(NAVIGATE_MS)}ms`);
});

test("a rejection after a terminal timeout is owned instead of becoming unhandled", async () => {
  const late = Promise.withResolvers<number>();
  const unhandled: string[] = [];
  const onUnhandled = (reason: Error): void => {
    unhandled.push(reason.message);
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    const error = await caughtError(runSessionCallWithinBudget(watchdogState(), diskSafeOp([], "late parser rejection"), () => late.promise, 1));
    expect(isTerminalSessionCallError(error)).toBe(true);
    late.reject(new Error("planted late rejection"));
    await nextTurn();
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

// #1832 — THE OUTER WAIT MAY NOT BE SHORTER THAN THE RECOVERY IT BOUNDS. The daemon's recovery awaits a CDP
// ack (up to its own 500ms-base window) and THEN a reload commit, and the timed-out work rejects only once
// that reload destroys its context. The old outer race gave the whole sequence ONE ack-sized window, so a
// recovery that legitimately used its ack budget declared the session TERMINAL and the next call re-booted
// onto an unnavigated page (exit 3). Planted here: a cancellation protocol that settles the work after
// RECOVERY_MS, inside its declared clock but beyond an ack-sized window. The terminal twin above (a recovery
// that never settles) proves the bound still fires.
const RECOVERY_MS = 2600;
const DECLARED_RECOVERY_BASE_MS = 8000;

test("a recovery that settles inside its declared inner clocks keeps the session: the timeout is reported, not terminal", async () => {
  const cancelled = Promise.withResolvers<number>();
  const state: WatchdogState = {
    name: "slow-cancellation",
    recover: async () => {
      await sleep(RECOVERY_MS);
      cancelled.reject(new Error("execution context was destroyed by the cancellation reload"));
    },
    recoveryBaseMs: DECLARED_RECOVERY_BASE_MS,
  };
  const error = await caughtError(runSessionCallWithinBudget(state, diskSafeOp([], "slow cancellation"), () => cancelled.promise, 1));
  expect(error.message).toContain("ORB-LOAD-KILL");
  expect(error.message).not.toContain("is terminal");
  expect(isTerminalSessionCallError(error)).toBe(false);
});

// A vite re-optimise reloads the page under a live call. The reload is not a hang, so the call keeps running
// past its quiet budget; a call with no reload still dies at that budget (the never-resolving arm above).
const QUIET_BUDGET_MS = 50;
const RELOADED_WORK_MS = 400;

test("a page reload during the call extends its budget, so a call slowed by the reload completes", async () => {
  const reloadListeners: (() => void)[] = [];
  const state: WatchdogState = {
    ...watchdogState(),
    reloads: (listener) => {
      reloadListeners.push(listener);
      return () => undefined;
    },
  };
  const work = async (): Promise<number> => {
    await sleep(QUIET_BUDGET_MS / 5);
    for (const listener of reloadListeners) {
      listener();
    }
    await sleep(RELOADED_WORK_MS);
    return EXIT.clean;
  };
  await expect(runSessionCallWithinBudget(state, diskSafeOp([], "eval during vite reload"), work, QUIET_BUDGET_MS)).resolves.toBe(EXIT.clean);
});

test("a call with no reload still times out at its quiet budget", async () => {
  const state: WatchdogState = { ...watchdogState(), reloads: () => () => undefined };
  const slow = async (): Promise<number> => {
    await sleep(RELOADED_WORK_MS);
    return EXIT.clean;
  };
  const error = await caughtError(runSessionCallWithinBudget(state, diskSafeOp([], "hung eval"), slow, QUIET_BUDGET_MS));
  expect(error.message).toContain("ORB-LOAD-KILL");
});

test.each(["status", "call"] as const)("a terminal session refuses a subsequent %s request instead of reusing possibly-live work", (kind) => {
  const events: string[] = [];
  let ended = false;
  const refused = refuseTerminalSessionRequest(
    { name: "non-page-hang", terminalReason: "terminal heap parser remained live" },
    { kind },
    {
      destroyed: false,
      writable: true,
      write: (text: string) => events.push(text),
      end: () => {
        ended = true;
      },
    },
  );
  expect(refused).toBe(true);
  expect(events.join("")).toContain("SESSION DEAD");
  expect(events.join("")).toContain(`"exit":${EXIT.toolError}`);
  expect(ended).toBe(true);
});

test("a live call's watchdog grows with its own tape, so a multi-step phone drive is not killed as a hang", () => {
  const evalOnly = parseSnapArgs(["--eval", "()=>1"]);
  const drive = parseSnapArgs(["--tap", "#row", "--pause", "1200", "--tap", "#details", "--pause", "900", "--map", "--mobile"]);
  expect(drive.errors).toEqual([]);
  const evalBase = sessionCallBudget(evalOnly);
  const driveBase = sessionCallBudget(drive);
  // A hung eval keeps the bare call ceiling: stopping it is the watchdog's job.
  expect(evalBase).toBe(sessionCallWatchdogBaseMs(false));
  // The drive owes each tap a full step timeout plus every pause it asked for, on top of that ceiling.
  expect(driveBase).toBeGreaterThan(evalBase + 2 * SNAP_BASES_MS.step + 1200 + 900);
});

// A no-route call that asks for a settle sleeps in its `settle` phase for as long as it asked, which the kill's
// phase ledger names; the tape never counted that phase, so `--stream-settle 8` outlived the 5s base by construction.
test("a live call's watchdog counts the settle it asked for, and a hung eval keeps the bare ceiling", () => {
  const evalOnly = parseSnapArgs(["--eval", "()=>1"]);
  const streamSettle = parseSnapArgs(["--stream-settle", "8"]);
  const idle = parseSnapArgs(["--idle"]);
  const both = parseSnapArgs(["--idle", "--stream-settle", "8"]);
  expect([evalOnly, streamSettle, idle, both].flatMap((call) => call.errors)).toEqual([]);
  const evalBase = sessionCallBudget(evalOnly);
  expect(evalBase).toBe(sessionCallWatchdogBaseMs(false));
  expect(sessionCallBudget(streamSettle)).toBe(evalBase + 8000);
  expect(sessionCallBudget(idle)).toBe(evalBase + SNAP_BASES_MS.networkIdle);
  expect(sessionCallBudget(both)).toBe(evalBase + SNAP_BASES_MS.networkIdle + 8000);
});

test("an export keeps the bare call ceiling and a call that navigates owns the navigation budget", () => {
  expect(sessionCallBudget(null)).toBe(sessionCallWatchdogBaseMs(false));
  const navigating = parseSnapArgs(["/config", "--eval", "()=>1"]);
  expect(navigating.errors).toEqual([]);
  expect(sessionCallBudget(navigating)).toBe(sessionCallWatchdogBaseMs(true));
});

// #4383 — A SLOW VERB IS NOT A HANG. An eval that awaits an image generation blocks the page for 15-60s, and
// the bare 5s floor killed it and reloaded the page under it. The call now DECLARES the wait it expects.
test("a declared eval budget is the live call's watchdog base, and an undeclared eval keeps the floor", () => {
  const declared = parseSnapArgs(["--eval", "()=>generate()", "--eval-budget", "90000"]);
  expect(declared.errors).toEqual([]);
  expect(sessionCallBudget(declared)).toBe(90_000);
  // No declaration, no extension: a hung eval is still stopped by the ordinary ceiling.
  const undeclared = parseSnapArgs(["--eval", "()=>generate()"]);
  expect(undeclared.errors).toEqual([]);
  expect(sessionCallBudget(undeclared)).toBe(sessionCallWatchdogBaseMs(false));
});
