// The request ids a provider's response headers name, read from the closed list in `REQUEST_ID_HEADERS` and nothing
// else: a header outside the list may carry anything, and the record keeps only what a support ticket or a log search
// asks for. Every HTTP chat wire reads them where it reads the rate-limit headers, off the answering attempt.

import type { RequestIds } from "@orb/contracts/chat";
import { REQUEST_ID_HEADERS } from "@orb/contracts/chat";
import type { ProviderScrubSet, ScrubbedText } from "#contract";
import { scrubbedText } from "#src/contract/sanitize.ts";

/** The listed headers a response carried, or `null` when it carried none of them. */
export function requestIdsFromHeaders(headers: Readonly<Record<string, string>> | undefined): RequestIds | null {
  const read = new Headers(headers);
  const found = REQUEST_ID_HEADERS.flatMap((name) => {
    const value = read.get(name)?.trim();
    return value === undefined || value === "" ? [] : [[name, value] as const];
  });
  return found.length === 0 ? null : Object.fromEntries(found);
}

/** The one id a failure carries ({@link ProviderError.requestId}): the first listed header the response named. */
export function requestIdOf(headers: Readonly<Record<string, string>> | undefined, secrets: ProviderScrubSet): ScrubbedText | undefined {
  const id = Object.values(requestIdsFromHeaders(headers) ?? {})[0];
  return id === undefined ? undefined : scrubbedText(id, secrets);
}
