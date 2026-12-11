// The one capped reader of an HTTP body, and the one scrub every capped body takes. Scrub before you mangle
// (`./sanitize.ts`, ORDER LAW): a reader that slices first leaves a credential straddling the cut matching neither
// spelling, and its surviving prefix is real key material. So a read over-reads the display cap by `secretScrubReach`, the
// text is decoded (a JSON body's `\u` escapes hide a credential from the by-value scrub), scrubbed whole, and only then
// sliced to the display cap. A read that ends early, cut by the cap or torn down, also drops the tail that can begin a
// credential spelling, so an early end never leaves a half-present key for the scrub to miss. `scrubbedWireText` is the
// same pass without the decode, for the capture that must keep the wire's own spelling.

import { secretScrubReach, secretSpellingTail } from "@orb/kit/secret-redaction";
import type { ProviderScrubSet } from "#contract";
import { ProviderError } from "#contract";
import { decodedJsonText } from "./sanitize.ts";
import { redactSecretsFromText } from "./secret-scrub.ts";
import { ERROR_BODY_LIMIT, SUCCESS_BODY_LIMIT } from "./wire-literals.ts";

/** What a capped read produced. `tearDown` is the abort or socket reset that ended it early, carried rather than thrown
 *  because the callers want opposite things from it: an error-body read rethrows (a truncated error body must never reach
 *  a classifier dressed as a complete one), while the reply tap keeps the partial bytes (its read runs on a floating
 *  promise where a throw would have nowhere to land). `text` has had its possibly-cut credential tail dropped either way. */
export interface CappedRead {
  readonly text: string;
  readonly tearDown: { readonly error: unknown } | null;
}

/** Read one stream to `limit` UTF-16 code units, cancelling the source past it rather than draining it. `limit` is counted
 *  in code units because that is the unit `String.includes` matches in, so a byte-counted read against a code-unit slice
 *  would reopen the straddle hole for any body with multi-byte content ahead of the credential.
 *
 *  Only a body that reached its own end keeps its tail, where a whole literal is scrubbed. Every other read, cut by the
 *  cap or torn down by an abort, a reset or a stream error, drops the tail that can begin a spelling of one of `secrets`:
 *  the early end leaves a credential half present, no literal matches the fragment, and the scrub that follows shortens
 *  the text ahead of it, which would slide that fragment into the shown window. The drop keys on the one way a read ends
 *  whole, so a new way to end early takes it too. */
export async function readCappedStream(body: ReadableStream<Uint8Array>, limit: number, secrets: readonly string[] = []): Promise<CappedRead> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let out = "";
  let tearDown: { readonly error: unknown } | null = null;
  let whole = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        out += decoder.decode();
        whole = true;
        break;
      }
      out += decoder.decode(chunk.value, { stream: true });
      if (out.length >= limit) {
        await reader.cancel();
        break;
      }
    }
  } catch (error) {
    tearDown = { error };
  } finally {
    reader.releaseLock();
  }
  const text = out.slice(0, limit);
  return { text: whole ? text : text.slice(0, text.length - secretSpellingTail(text, secrets)), tearDown };
}

/** The read bound of a body shown to a reader: the display cap plus the scrub's reach over the connection's credentials. */
export function overreadLimit(secrets: ProviderScrubSet): number {
  return ERROR_BODY_LIMIT + secretScrubReach(secrets);
}

/** A body read to `limit`; a read the abort or reset cut short throws, so the caller never takes it for a whole one. */
export async function readCapped(res: Response, limit: number, secrets: readonly string[] = []): Promise<string> {
  if (res.body === null) {
    return "";
  }
  const read = await readCappedStream(res.body, limit, secrets);
  if (read.tearDown !== null) {
    throw read.tearDown.error;
  }
  return read.text;
}

/** A successful reply's whole body, bounded at `limit`, {@link SUCCESS_BODY_LIMIT} unless the call's reply is larger by
 *  nature. A body that runs past it is refused rather than cut: a cut JSON body would parse as a different failure, and
 *  the same server answers the same way on a retry. */
export async function readSuccessBody(res: Response, label: string, limit: number = SUCCESS_BODY_LIMIT): Promise<string> {
  const text = await readCapped(res, limit + 1);
  if (text.length > limit) {
    throw new ProviderError({ kind: "server", retryable: false, message: `${label}: the reply body ran past ${limit} characters` });
  }
  return text;
}

/** The over-read text of a body scrubbed whole and cut to the display cap, left as the wire spelled it. The wire capture
 *  takes this one, because `responseBody` is the literal wire text: decoding would collapse a duplicate key, round a large
 *  integer and turn an escaped control character into a raw one. */
export function scrubbedWireText(raw: string, secrets: ProviderScrubSet): string {
  return redactSecretsFromText(raw, secrets).slice(0, ERROR_BODY_LIMIT);
}

/** The over-read text of a body, decoded, scrubbed whole, then cut to the display cap. */
export function scrubbedBodyText(raw: string, secrets: ProviderScrubSet): string {
  return redactSecretsFromText(decodedJsonText(raw), secrets).slice(0, ERROR_BODY_LIMIT);
}
