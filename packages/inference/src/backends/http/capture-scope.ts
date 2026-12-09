// The wire-capture scope: which turns a runtime's capture sink sees. A runtime not built `captureWireScoped` has no
// scope and captures every send its sink is given, the server-wide switch. A scope built here is armed for a connection
// or for the route members a capability cell can match (`packages/inference/src/identity/route-key.ts`), each for a bounded number of turns,
// and a send that matches none is not captured at all: the call builds its transport with no capture arm, so nothing
// is read, scrubbed or kept.
// A turn spends one turn of the budget however many sends it makes (a retry, the mandatory-reasoning replay); a call
// with no turn id of its own is one turn.
// A spent target leaves the armed list at once and is dropped at the next arm, not at its last spend: its last turn's
// retry still rides free until then, and the list stays bounded by what is live.

import type { CaptureTarget } from "@orb/contracts/debug";
import type { InferenceTurnId } from "@orb/kit/ids";
import type { WireCaptureControl, WireCaptureSend } from "#contract";
import { routeMatches } from "#identity";

interface Armed {
  readonly target: CaptureTarget;
  remaining: number;
  /** The turns already counted, so a retry of one is free. Bounded by the budget it was armed with. */
  readonly counted: Set<InferenceTurnId>;
}

const isLive = (entry: Armed): boolean => entry.remaining > 0;

function targets(target: CaptureTarget, send: WireCaptureSend): boolean {
  return "connectionId" in target ? target.connectionId === send.connectionId : routeMatches(target.route, send.route);
}

export function createWireCaptureScope(): WireCaptureControl {
  let armed: Armed[] = [];
  return {
    arm(target, turns): void {
      if (!Number.isInteger(turns) || turns < 1) {
        throw new RangeError(`a capture is armed for a whole number of turns of at least 1, not ${String(turns)}`);
      }
      armed = [...armed.filter(isLive), { target, remaining: turns, counted: new Set() }];
    },
    disarm(): void {
      armed = [];
    },
    armed: () => armed.filter(isLive).map(({ target, remaining }) => ({ target, remaining })),
    admits: (send): boolean => armed.some((entry) => targets(entry.target, send) && spendTurn(entry, send.turnId)),
  };
}

// Whether this armed capture takes the turn: one it already counted rides free, a new one spends from the budget.
function spendTurn(entry: Armed, turnId: InferenceTurnId | undefined): boolean {
  if (turnId !== undefined && entry.counted.has(turnId)) {
    return true;
  }
  if (entry.remaining === 0) {
    return false;
  }
  entry.remaining -= 1;
  if (turnId !== undefined) {
    entry.counted.add(turnId);
  }
  return true;
}
