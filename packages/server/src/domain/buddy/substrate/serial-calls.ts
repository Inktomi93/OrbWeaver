// domain/buddy/substrate/serial-calls — one round's tool calls run one at a time, in the order the model wrote them.
//
// Two of the buddy's bookkeeping slots are single: the live run's `pendingAsk` (the ask model, D370) and the current
// call's recorded text. A build's order guarantee also rests on the round's entries being appended as each call ends.
// A backend that dispatched a round's calls concurrently would orphan an ask and interleave the records, so the order
// is this domain's contract, never the backend's behaviour: every round is wrapped here.

/**
 * Wrap one call's runner so calls a backend hands over together run strictly after the one before them settles. A
 * rejected call does not stall the queue: the calls after it still run, and each caller receives its own outcome.
 * The runner may answer at once or with a promise; either way the next call waits for this one to settle.
 */
export function serialCalls<Call, Result>(run: (call: Call) => Result | Promise<Result>): (call: Call) => Promise<Result> {
  let tail: Promise<void> = Promise.resolve();
  return (call) => {
    const result = tail.then(() => run(call));
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
