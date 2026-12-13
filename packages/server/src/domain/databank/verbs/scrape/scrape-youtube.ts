// verb: scrapeYoutube (DB8) — fetch a video's timedtext caption track over the SAME ANY_HOST safeFetch guard as
// scrapeWeb, join the caption cues to plain text, then the §2 canon tail (`FinalizeScrape`).
// No API key: `https://www.youtube.com/api/timedtext?v=<id>&lang=<lang>` returns the
// caption XML (`<text start=… dur=…>cue</text>` cues). We derive the 11-char video id from a watch/short/embed URL
// (or a bare id), decode the cue text, and join cues with `\n` — the caption text is the canon, mime 'text/plain'.
// databank adds ZERO fetch guard logic: a refused/failed fetch (the op throws) collapses to ONE leak-free
// `ScrapeFailedError` (BAD_REQUEST), never retry-looped. A video with no caption track fetches to empty XML → an
// empty cue set → the same `ScrapeFailedError` (there is nothing to ingest — a caption-less video is not canon).
// Stamps: origin 'youtube', sourceUrl = the canonical watch URL, name = the video id (timedtext carries no title).

import type { UploadResult } from "@orb/contracts/databank";
import { ownFunderOf } from "@orb/contracts/identity";
import { decodeXmlText } from "@orb/kit/strings";
import { getLog } from "#foundation/observability";
import { ScrapeFailedError } from "#src/domain/databank/contract/errors.ts";
import type { FinalizeScrape, ScrapeYoutubeParams } from "#src/domain/databank/contract/params.ts";

import type { DatabankContext, DatabankService } from "#src/domain/databank/contract/service.ts";

const PLAIN_MIME = "text/plain";
const TIMEDTEXT_ORIGIN = "https://www.youtube.com/api/timedtext";
const WATCH_URL = "https://www.youtube.com/watch?v=";
// A youtube video id is exactly 11 URL-safe base64 chars.
const VIDEO_ID = /^[\w-]{11}$/;
/** A leading `www.`/`m.` on the host (stripped before the host switch). */
const HOST_PREFIX = /^(?:www\.|m\.)/;
/** The youtube watch/embed/shorts hosts (`youtu.be` short-links are handled separately). A non-youtube host
 *  never yields an id — an arbitrary `example.com/<11 chars>` must NOT be mistaken for a video. */
const YOUTUBE_HOSTS = new Set(["youtube.com", "youtube-nocookie.com"]);
/** A caption cue: `<text start="1.2" dur="3.4">the words</text>` (attribute order/extra attrs vary). */
const CUE = /<text\b[^>]*>([\s\S]*?)<\/text>/g;

/** The 11-char video id from a watch/short/embed/youtu.be URL, or a bare id. `undefined` when none is present
 *  (the verb collapses that to `ScrapeFailedError` — a leak-free BAD_REQUEST, the caller's URL is at fault). */
function videoIdFrom(input: string): string | undefined {
  if (VIDEO_ID.test(input)) {
    return input;
  }
  // `createScrapeYoutube` answers `undefined` with `ScrapeFailedError`.
  const url = URL.parse(input);
  if (url === null) {
    return;
  }
  const host = url.hostname.replace(HOST_PREFIX, "");
  if (host === "youtu.be") {
    const id = url.pathname.slice(1);
    return VIDEO_ID.test(id) ? id : undefined;
  }
  if (!YOUTUBE_HOSTS.has(host)) {
    return; // a non-youtube host never yields a video id
  }
  const fromQuery = url.searchParams.get("v");
  if (fromQuery !== null && VIDEO_ID.test(fromQuery)) {
    return fromQuery;
  }
  // /shorts/<id> and /embed/<id> carry the id as the last path segment.
  const last = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  return VIDEO_ID.test(last) ? last : undefined;
}

/** Join the caption cues to plain text (one cue per line, entities decoded). Empty when no cues parse. */
function captionsToText(xml: string): string {
  const cues: string[] = [];
  for (const match of xml.matchAll(CUE)) {
    const line = decodeXmlText(match[1] ?? "").trim();
    if (line.length > 0) {
      cues.push(line);
    }
  }
  return cues.join("\n");
}

export function createScrapeYoutube(ctx: DatabankContext, deps: { readonly finalizeScrape: FinalizeScrape }): DatabankService["scrapeYoutube"] {
  return async ({ principal, url, lang, destination, signal }: ScrapeYoutubeParams): Promise<UploadResult> => {
    const videoId = videoIdFrom(url);
    if (videoId === undefined) {
      throw new ScrapeFailedError();
    }
    const captionUrl = `${TIMEDTEXT_ORIGIN}?v=${videoId}&lang=${encodeURIComponent(lang)}`;

    let bytes: Uint8Array;
    try {
      bytes = await ctx.fetchUrl(captionUrl, signal);
    } catch (err) {
      // The refusal is a client error the transport does not log and carries the cause off the wire, so a broken fetch is recorded here.
      getLog(ctx.logger).warn({ err }, "databank: a youtube caption fetch failed");
      // biome-ignore lint/style/useErrorCause: the cause IS forwarded — ScrapeFailedError assigns options.cause; biome can't see through the custom class (the scrapeWeb precedent).
      throw new ScrapeFailedError({ cause: err });
    }

    const text = captionsToText(new TextDecoder("utf-8").decode(bytes));
    if (text.length === 0) {
      throw new ScrapeFailedError(); // no caption track — nothing to ingest (a caption-less video is not canon)
    }

    return deps.finalizeScrape({
      principal,
      funder: ownFunderOf(principal),
      signal,
      destination,
      bytes: new TextEncoder().encode(text),
      origin: "youtube",
      mime: PLAIN_MIME,
      name: { literal: videoId },
      sourceUrl: `${WATCH_URL}${videoId}`,
      auditAction: "databank.scrapeYoutube",
    });
  };
}
