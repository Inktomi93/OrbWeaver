import { setTimeout as sleep } from "node:timers/promises";
import type { Request } from "@playwright/test";
import { print } from "../../floor/artifacts/artifacts.ts";
import type { ProbeSession } from "../../floor/browser/browser-contract.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import { budget, loadKillError } from "../../floor/host/load-budget.ts";
import type { DiskSafeOp } from "../contract/disk-safe-argv.ts";
import type { Args, SnapAction } from "../contract/types.ts";
import { SNAP_BASES_MS, STEP_SETTLE_MS } from "../lib/budgets.ts";
import { openCallPhaseLedger } from "./call-phases.ts";
import { MS_PER_SECOND } from "./flags-support.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap --session <name> <route>");

const SESSION_CALL_BASE_MS = 5000;
const SESSION_NAVIGATION_CALL_BASE_MS = 180_000;
/** The QUIET-BOX base for a REAL CDP round-trip (the `Runtime.terminateExecution` ack; the reload commit that
 *  follows it has its own base below) — never an idle TTL, so unlike `SESSION_CALL_BASE_MS` this one IS load-scaled. The
 *  original 100ms flat missed its own cancellation ack under contention even ONCE scaled by `budget()`:
 *  at loadavg 28/24 cores the factor is only ~1.17 (`computeLoadFactor` is `loadavg1/cpuCount`, capped at
 *  8), so 100ms scaled to ~117ms — still too tight for a REAL CDP round-trip, and `recovered` read
 *  `false` for a cancellation that would have settled given real time. The daemon then tore the whole
 *  session down as TERMINAL, so the next call booted a fresh page with nothing navigated instead of
 *  reusing the one this test expects to survive (measured: reproduced at loadavg 28-61 on three trees).
 *  500ms is the new quiet-box base — small relative to the whole call's 5s+ budget, and it still scales
 *  further under heavier contention. `budget()` is read PER CALL, not at module load (a long-lived daemon
 *  serves calls across changing load). */
const TERMINATION_ACK_WAIT_BASE_MS = 500;
/** The quiet-box base for the cancellation `page.reload` to COMMIT — a real navigation round-trip, so it is
 *  load-scaled like the ack wait (it was a flat `SESSION_CALL_BASE_MS` before). */
const RELOAD_COMMIT_BASE_MS = SESSION_CALL_BASE_MS;
/** How long the page arm's recovery may take before the session is declared TERMINAL: the SUM of the inner
 *  clocks it contains — the ack wait, the reload commit, and one more ack-sized margin for the timed-out work
 *  to reject once its execution context is gone.
 *
 *  THE RULING SURVIVES, ITS INPUT CHANGED. The owner chose a load-scaled bounded wait and a 500ms ack base; both
 *  stand. What changed is what that wait bounds: the outer race used ONE ack-sized window for the WHOLE
 *  recovery, while the recovery itself awaits that same ack window and THEN a reload commit — so a recovery
 *  whose ack took its full budget lost the outer race by construction, the session was torn down as terminal,
 *  and the next call re-booted onto a page with nothing navigated (exit 3, `never navigated`). An outer clock
 *  shorter than the inner clocks it bounds is the shape `sessionCallWatchdogBaseMs` already rules out for the
 *  call itself. A healthy recovery still returns the moment it settles; only a genuinely stuck one waits this
 *  long. */
const PAGE_RECOVERY_BASE_MS = TERMINATION_ACK_WAIT_BASE_MS + RELOAD_COMMIT_BASE_MS + TERMINATION_ACK_WAIT_BASE_MS;
/** How long a call may keep running after its page reloaded under it. A vite re-optimise reloads the page
 *  mid-call, and the reloaded app must boot before the call's next step can answer; killing the call there
 *  and reloading again is what showed reviewers a false screen. The whole call stays capped at the
 *  navigation budget, so a page that reloads forever is still a timeout. */
const RELOAD_GRACE_BASE_MS = 30_000;

class TerminalSessionCallError extends Error {}

/** Who owns a call's cancellation: a live browser session (the daemon — its recovery clock is derived above),
 *  or an injected `recover` protocol, which declares the quiet-box base of its OWN inner clocks so the outer
 *  wait can never be shorter than the work it bounds. */
type SessionCallOwner =
  | { readonly name: string; readonly session: ProbeSession }
  | { readonly name: string; readonly recover: () => Promise<void>; readonly recoveryBaseMs: number; readonly reloads?: ReloadSubscription };

/** Subscribe to reloads of the call's page; returns the unsubscribe. */
type ReloadSubscription = (listener: () => void) => () => void;

// A main-frame document request, not `framenavigated`: the SPA router's pushState fires that event too, and
// a same-document route change is neither a reload nor a reason to relax the hang budget.
function pageReloads(session: ProbeSession): ReloadSubscription {
  return (listener) => {
    const onRequest = (request: Request): void => {
      if (request.isNavigationRequest() && request.frame() === session.page.mainFrame()) {
        listener();
      }
    };
    session.page.on("request", onRequest);
    return () => {
      session.page.off("request", onRequest);
    };
  };
}

function ownerReloads(state: SessionCallOwner): ReloadSubscription | null {
  if ("session" in state) {
    return pageReloads(state.session);
  }
  return state.reloads ?? null;
}

export function isTerminalSessionCallError(error: unknown): boolean {
  return error instanceof TerminalSessionCallError;
}

/** Navigation and matrix/scenario orchestration already own stage-aware load budgets up to 90s + 60s.
 * The daemon watchdog is the outer leak boundary, so it must sit beyond those verdict-producing inner
 * clocks instead of racing them. */
export function sessionCallWatchdogBaseMs(navigates: boolean, armBaseMs: number | null = null, countedMs = 0): number {
  return Math.max(navigates ? SESSION_NAVIGATION_CALL_BASE_MS : SESSION_CALL_BASE_MS + countedMs, armBaseMs ?? 0);
}

/** The quiet-box time a live call's own tape may take: each step its own timeout plus its settle, and a
 *  `--pause` the time it asked for. A flat 5s killed `--tap row --pause 1200 --tap x --pause 900` as a
 *  hang before any one step could report its own STEP FAILED. Evals add nothing: a hung eval is what
 *  this watchdog exists to stop. */
export function sessionTapeBaseMs(actions: readonly SnapAction[]): number {
  return actions.reduce((total, entry) => {
    if (entry.type === "eval") {
      return total;
    }
    const own = entry.type === "step" && entry.action.kind === "pause" ? entry.action.ms : SNAP_BASES_MS.step;
    return total + own + STEP_SETTLE_MS;
  }, 0);
}

/** The quiet-box time a live call's `settle` phase sleeps for the settle it asked for: `--idle` waits up to the
 *  network-idle ceiling, and `--stream-settle` sleeps its seconds. The default mount settle is inside the base. A
 *  call that asks for neither adds nothing, so a hung eval keeps the bare call ceiling. */
export function sessionSettleBaseMs(call: Pick<Args, "idle" | "sseSeconds">): number {
  return (call.idle ? SNAP_BASES_MS.networkIdle : 0) + (call.sseSeconds > 0 ? call.sseSeconds * MS_PER_SECOND : 0);
}

async function terminatePageExecution(session: ProbeSession): Promise<void> {
  const cdp = await session.page.context().newCDPSession(session.page);
  try {
    // a failed terminateExecution leaves the call unsettled, so recovery loses the race to sleep(recoveryWaitMs) (runSessionCallWithinBudget in session-call-watchdog.ts) and throws TerminalSessionCallError (runSessionCallWithinBudget). Ends if that race or throw goes.
    await Promise.race([cdp.send("Runtime.terminateExecution").catch(() => undefined), sleep(budget(TERMINATION_ACK_WAIT_BASE_MS))]);
    // a failed reload leaves the call unsettled, so recovery loses the race to sleep(recoveryWaitMs) (runSessionCallWithinBudget in session-call-watchdog.ts) and throws TerminalSessionCallError (runSessionCallWithinBudget). Ends if that race or throw goes.
    await session.page.reload({ waitUntil: "commit", timeout: budget(RELOAD_COMMIT_BASE_MS) }).catch(() => undefined);
  } finally {
    await cdp.detach();
  }
}

/** Bound one daemon call without closing the browser or context that the next call owns. */
export async function runSessionCallWithinBudget(
  state: SessionCallOwner,
  op: DiskSafeOp,
  run: () => Promise<number>,
  baseMs: number = SESSION_CALL_BASE_MS,
): Promise<number> {
  const startedAt = Date.now();
  using phases = openCallPhaseLedger(startedAt);
  const budgetMs = budget(baseMs);
  const ceilingAt = startedAt + Math.max(budgetMs, budget(SESSION_NAVIGATION_CALL_BASE_MS));
  let deadlineAt = startedAt + budgetMs;
  const deadline = Promise.withResolvers<Error>();
  const expire = (): void => {
    deadline.resolve(
      loadKillError({ what: `session ${state.name} call \`${op}\` (${phases.describe(Date.now())})`, budgetMs: deadlineAt - startedAt, baseMs }),
    );
  };
  let timer = setTimeout(expire, budgetMs);
  const unsubscribe =
    ownerReloads(state)?.(() => {
      const extended = Math.min(ceilingAt, Date.now() + budget(RELOAD_GRACE_BASE_MS));
      if (extended <= deadlineAt) {
        return;
      }
      deadlineAt = extended;
      clearTimeout(timer);
      timer = setTimeout(expire, deadlineAt - Date.now());
      print(
        `SESSION RELOAD  ${state.name}: the page reloaded during \`${op}\` (a vite re-optimise or the app's own navigation) — the call budget now ends ${String(deadlineAt - startedAt)}ms after it started. In-page state reset; re-drive before trusting this call's surface.`,
      );
    }) ?? null;
  // the rejection is retained in the discriminated work outcome and the rejected arm below rethrows the original binding; timeout recovery also awaits this owned outcome. Ends if the rejected arm stops propagating the original failure.
  const work = Promise.resolve()
    .then(run)
    .then(
      (code) => ({ status: "done" as const, code }),
      (error: unknown) => ({ status: "rejected" as const, error }),
    );
  const result = await Promise.race([work, deadline.promise.then((error) => ({ status: "timeout" as const, error }))]);
  clearTimeout(timer);
  unsubscribe?.();
  if (result.status === "done") {
    return result.code;
  }
  if (result.status === "rejected") {
    throw result.error;
  }

  // Recovery owns BOTH the cancellation protocol and the original work. Reusing the session while either
  // is still live would allow the timed-out call to mutate the same page concurrently with its successor.
  // Both promises are rejection-owned here; the deadline remains the caller-visible error.
  const recovery = Promise.all([
    // a failed cancellation becomes false, `recovered` goes false (runSessionCallWithinBudget in session-call-watchdog.ts) and runSessionCallWithinBudget throws TerminalSessionCallError, which the daemon reports as SESSION DEAD. Ends if false stops forcing that throw.
    ("recover" in state ? state.recover() : terminatePageExecution(state.session)).then(
      () => true,
      () => false,
    ),
    work,
  ]).then(([cancelled]) => cancelled);
  const recoveryWaitMs = budget("recover" in state ? state.recoveryBaseMs : PAGE_RECOVERY_BASE_MS);
  const recovered = await Promise.race([recovery, sleep(recoveryWaitMs).then(() => false)]);
  if (!recovered) {
    throw new TerminalSessionCallError(
      `${result.error.message}; cancellation did not settle the call within ${recoveryWaitMs}ms, so session ${state.name} is terminal and will close`,
      { cause: result.error },
    );
  }
  throw result.error;
}
