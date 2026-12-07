// The words a failed agent-sdk turn carries when the runtime wrote none of its own. Zero imports, so a suite reads the
// same copy the runner throws.

/** The operator label of a failed result; it is also the error's message when the runtime stated no words. */
export function turnFailedLabel(detail: string): string {
  return `agent-sdk: turn failed (${detail})`;
}

/** Why a runtime retry of a failure no retry recovers ends the turn at once. */
export function futileRetryMessage(kind: string): string {
  return `agent-sdk: backend returned a non-retryable error (${kind}); aborting futile retry`;
}
