// One scored reply token as a line a host reads in the wire inspector: the token as written (JSON-quoted, so a space or a
// newline is visible), how likely the vendor scored it, and the alternatives it weighed, best first.

import type { TokenLogprob } from "@orb/contracts/chat";

const PERCENT = 100;
const SHOWN_DECIMALS = 1;
const FLOOR_PERCENT = 10 ** -SHOWN_DECIMALS;

/** A logprob as the chance it stands for: `<0.1%` rather than a `0.0%` that reads as impossible. */
function chanceOf(logprob: number): string {
  const percent = Math.exp(logprob) * PERCENT;
  return percent < FLOOR_PERCENT ? `<${String(FLOOR_PERCENT)}%` : `${percent.toFixed(SHOWN_DECIMALS)}%`;
}

export function logprobLine({ token, logprob, top }: TokenLogprob): string {
  const own = `${JSON.stringify(token)}  ${chanceOf(logprob)} (${logprob.toFixed(2)})`;
  return top.length === 0
    ? own
    : `${own}  ·  also ${top.map((alternative) => `${JSON.stringify(alternative.token)} ${chanceOf(alternative.logprob)}`).join(", ")}`;
}
