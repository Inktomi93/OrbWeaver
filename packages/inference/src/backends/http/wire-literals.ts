// The HTTP literals this package's own request builders and reply readers spell: the headers and media types, the
// error-body cap, the stream terminator, and the list path.

export const CONTENT_TYPE = "content-type";
export const JSON_CONTENT_TYPE = "application/json";
export const EVENT_STREAM = "text/event-stream";

/** The most of a failed reply's body read back for its message: room for any vendor's refusal, never a whole page. */
export const ERROR_BODY_LIMIT = 65_536;

/** The OpenAI-style SSE stream's closing `data:` payload. */
export const SSE_DONE = "[DONE]";

export const TRAILING_SLASH_RE = /\/$/u;
export const MODELS_PATH = "/models";
