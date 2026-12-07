// A PDF's page count read from its bytes, without a PDF parser: the context fit prices a PDF by it, and a document
// upload that bills per page estimates its charge by it. A PDF whose page objects sit in compressed object streams
// shows no countable page; its size then stands in, at a page per this many bytes, which a text page rarely exceeds.

const PDF_BYTES_PER_PAGE = 50_000;
const PDF_PAGE_RE = /\/Type\s*\/Page(?![A-Za-z])/g;
// `String.fromCharCode` takes its bytes as arguments, so the text is built a bounded run at a time.
const CHARS_PER_RUN = 0x80_00;

// One character per byte, so no binary run can join two ASCII page markers or split one.
function byteText(bytes: Uint8Array): string {
  let text = "";
  for (let start = 0; start < bytes.length; start += CHARS_PER_RUN) {
    text += String.fromCharCode(...bytes.subarray(start, start + CHARS_PER_RUN));
  }
  return text;
}

/** The pages a PDF holds: its page objects where they are readable, else an upper estimate from its size. */
export function pdfPageCount(bytes: Uint8Array): number {
  const pages = byteText(bytes).match(PDF_PAGE_RE)?.length ?? 0;
  return pages > 0 ? pages : Math.ceil(bytes.byteLength / PDF_BYTES_PER_PAGE);
}
