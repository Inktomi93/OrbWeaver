// Which words a viewer reads for a turn the provider refused. The connection is the host's: the host reads the
// server's own sentence, or for a turn no route composes the client's own words from the failure's data, and a member
// reads only that the host's connection failed, never the host's account detail.

import { PROVIDER_FAILURE_REASON_PREFIX, UNCOMPOSABLE_FAILURE_REASON } from "@orb/contracts/chat";
import type { UncomposableTurn } from "@orb/contracts/inference";
import { uncomposableTurnOf } from "@orb/contracts/inference";
import type { RefusalReason } from "@orb/contracts/refusal";
import { trpcErrorDetailString, trpcErrorReason } from "#lib";
import { HOST_CONNECTION_FAILED_COPY } from "./send-failure-copy.ts";
import { uncomposableCopy } from "./uncomposable-copy.ts";

/** The turn an `uncomposable` failure states, or `null` for every other error. */
export function uncomposableOf(error: unknown): UncomposableTurn | null {
  return trpcErrorReason(error) === UNCOMPOSABLE_FAILURE_REASON ? uncomposableTurnOf((key) => trpcErrorDetailString(error, key)) : null;
}

/**
 * The sentence `viewerIsHost` reads for a failure with `reason` (its `data.reason`), the server's `message` and the
 * turn an `uncomposable` failure states, or `null` when the provider was not the cause. A caller that cannot tell the
 * viewer passes `false`, so the host's detail is never shown on a guess.
 */
export function providerFailureReason(
  failure: { readonly reason: RefusalReason | null; readonly message: string | null; readonly uncomposable: UncomposableTurn | null },
  viewerIsHost: boolean,
): string | null {
  if (failure.reason === null || !failure.reason.startsWith(PROVIDER_FAILURE_REASON_PREFIX)) {
    return null;
  }
  if (!viewerIsHost) {
    return HOST_CONNECTION_FAILED_COPY;
  }
  return failure.uncomposable === null ? failure.message : uncomposableCopy(failure.uncomposable);
}
