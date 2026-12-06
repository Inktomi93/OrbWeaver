// domain/chat/substrate/attachment-cost — what a recording, a PDF or a text file attached to a row costs the fit.
//
// The provider bills these as input, so a fit that priced them at zero would keep a row the window cannot hold and send
// it on every turn. A text file costs its text. A PDF and a recording cost an upper estimate from the documented rates,
// because the estimator cannot read either: an estimate that runs high evicts an older row early, one that runs low
// overflows the window. A picture and a video stay unpriced, as before: their cost is bounded by the resolution the
// attachment quality sets.

import { MP3_MIME, PDF_MIME, WAV_MIME } from "@orb/contracts/assets";
import { estimateTokens } from "@orb/kit/tokens";

// Anthropic: each page costs its text, "typically 1,500-3,000 tokens", plus its image, "at most 1,568 visual tokens"
// (https://platform.claude.com/docs/en/build-with-claude/pdf-support). The upper end of both.
const PDF_PAGE_TEXT_TOKENS = 3000;
const PDF_PAGE_IMAGE_TOKENS = 1568;
// A PDF whose page objects sit in compressed object streams shows no countable page; its size stands in, at a page per
// this many bytes, which a text page rarely exceeds.
const PDF_BYTES_PER_PAGE = 50_000;
const PDF_PAGE_RE = /\/Type\s*\/Page(?![A-Za-z])/g;
// Gemini: "32 tokens per second of audio" (https://ai.google.dev/gemini-api/docs/audio).
const AUDIO_TOKENS_PER_SECOND = 32;
// WAV: the fmt chunk's byte rate sits at byte 28 of the canonical 44-byte header.
const WAV_BYTE_RATE_OFFSET = 28;
const WAV_HEADER_BYTES = 44;
// An MP3 is priced as if encoded at 32 kbps, the low end of a speech encode, so one at a higher rate costs less than
// this; reading each file's own rate would need its frame headers, for a bound this one already gives.
const MP3_ASSUMED_BYTES_PER_SECOND = 4000;
const TEXT_TOP_LEVEL = "text/";

const TEXT_DECODER = new TextDecoder();

function wavSeconds(bytes: Uint8Array): number {
  if (bytes.byteLength < WAV_HEADER_BYTES) {
    return 0;
  }
  const byteRate = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(WAV_BYTE_RATE_OFFSET, true);
  return byteRate === 0 ? 0 : (bytes.byteLength - WAV_HEADER_BYTES) / byteRate;
}

function pdfPages(bytes: Uint8Array): number {
  const pages = Buffer.from(bytes).toString("latin1").match(PDF_PAGE_RE)?.length ?? 0;
  return pages > 0 ? pages : Math.ceil(bytes.byteLength / PDF_BYTES_PER_PAGE);
}

/** The tokens one attachment of this base media type costs, from its bytes; zero for a picture or a video. */
export function attachmentTokens(mediaType: string, bytes: Uint8Array): number {
  if (mediaType.startsWith(TEXT_TOP_LEVEL)) {
    return estimateTokens(TEXT_DECODER.decode(bytes));
  }
  switch (mediaType) {
    case PDF_MIME:
      return pdfPages(bytes) * (PDF_PAGE_TEXT_TOKENS + PDF_PAGE_IMAGE_TOKENS);
    case WAV_MIME:
      return Math.ceil(wavSeconds(bytes) * AUDIO_TOKENS_PER_SECOND);
    case MP3_MIME:
      return Math.ceil((bytes.byteLength / MP3_ASSUMED_BYTES_PER_SECOND) * AUDIO_TOKENS_PER_SECOND);
    default:
      return 0;
  }
}
