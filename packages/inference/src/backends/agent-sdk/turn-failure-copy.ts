// The words a failed agent-sdk turn carries when the runtime wrote none of its own. Zero imports, so a suite reads the
// same copy the runner throws.

/** The operator label of a failed result; it is also the error's message when the runtime stated no words. */
export function turnFailedLabel(detail: string): string {
  return `agent-sdk: turn failed (${detail})`;
}

/** The message of a turn ended at once because the runtime was retrying a failure no retry recovers. */
export function futileRetryMessage<const Kind extends string>(
  kind: Kind,
): `agent-sdk: backend returned a non-retryable error (${Kind}); aborting futile retry` {
  return `agent-sdk: backend returned a non-retryable error (${kind}); aborting futile retry`;
}

/** The message of a turn the caller cancelled. */
export const TURN_CANCELLED_MESSAGE = "agent-sdk: the turn was cancelled";
