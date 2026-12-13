// verb: scrapeWeb — fetch a web page over the self-enforcing safeFetch egress guard, then the SAME §2 canon tail
// as upload (`FinalizeScrape`: importHash → CAS → documents row → enqueue ingest).
// databank adds ZERO SSRF guard logic: `ctx.fetchUrl` is the compose-bound ANY_HOST safeFetch port — https-only,
// private-range denial, per-hop re-validation all ride the injected op. A refused OR failed fetch (the op throws)
// collapses to ONE leak-free `ScrapeFailedError` (BAD_REQUEST) — the reason + any resolved private address stay
// server-side (never a client SSRF oracle), and it is NEVER retry-looped. The fetched html rides the SAME
// injected `extractText` op the upload path uses (mime 'text/html' → the DB3 html loader), so there is no second
// html-to-text path. Stamps: origin 'web', sourceUrl = the requested URL, name = the page `<title>` (fallback:
// hostname+path), mime 'text/html'. A re-scrape of a CHANGED page = a new importHash = a NEW document (canon like
// any upload; the old one stays until removed — no in-place overwrite of canon another chat may have retrieved).

import type { UploadResult } from "@orb/contracts/databank";
import { ownFunderOf } from "@orb/contracts/identity";
import { getLog } from "#foundation/observability";
import { isRecordedEgressBlock } from "#infra/network";
import { ScrapeFailedError } from "#src/domain/databank/contract/errors.ts";
import type { FinalizeScrape, ScrapeWebParams } from "#src/domain/databank/contract/params.ts";

import type { DatabankContext, DatabankService } from "#src/domain/databank/contract/service.ts";

const HTML_MIME = "text/html";
/** The stored-XSS guard refuses `text/html` as a STORED asset (stored-XSS). The fetched page is UTF-8 text, so the blob is
 *  stored as plain text — magic-verified as UTF-8, served as an attachment like every non-media asset — while
 *  `documents.mime` stays `text/html` so the html loader still runs on every re-extraction. */
const STORE_MIME = "text/plain";

/** The hostname+path name fallback when a page carries no usable `<title>`. */
function fallbackName(url: string): string {
  const parsed = new URL(url);
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  return `${parsed.hostname}${path}`;
}

export function createScrapeWeb(ctx: DatabankContext, deps: { readonly finalizeScrape: FinalizeScrape }): DatabankService["scrapeWeb"] {
  return async ({ principal, url, destination, signal }: ScrapeWebParams): Promise<UploadResult> => {
    let bytes: Uint8Array;
    try {
      bytes = await ctx.fetchUrl(url, signal);
    } catch (err) {
      // The refusal is a client error the transport does not log, and it carries the cause only as `cause`, so a
      // broken fetch (DNS, reset, timeout, upstream status) is recorded here. A firewall block already wrote its
      // security event, which holds the address this line would not.
      if (!isRecordedEgressBlock(err)) {
        getLog(ctx.logger).warn({ err }, "databank: a web scrape fetch failed");
      }
      // biome-ignore lint/style/useErrorCause: the cause IS forwarded — ScrapeFailedError assigns options.cause; biome can't see through the custom class (the egress.ts EgressBlockedError precedent).
      throw new ScrapeFailedError({ cause: err });
    }

    return deps.finalizeScrape({
      principal,
      funder: ownFunderOf(principal),
      signal,
      destination,
      bytes,
      origin: "web",
      mime: HTML_MIME,
      storeMime: STORE_MIME,
      name: { titleFallback: fallbackName(url) },
      sourceUrl: url,
      auditAction: "databank.scrapeWeb",
    });
  };
}
