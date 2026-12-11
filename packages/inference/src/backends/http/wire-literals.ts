// The HTTP literals this package's own request builders and reply readers spell: the headers and media types, the
// error-body cap, the stream terminator, and the list path.

export const CONTENT_TYPE = "content-type";
export const JSON_CONTENT_TYPE = "application/json";
export const EVENT_STREAM = "text/event-stream";

/** The most of a failed reply's body read back for its message: room for any vendor's refusal, never a whole page. */
export const ERROR_BODY_LIMIT = 65_536;

/** The most a probe that answers on any status reads of the body: room for a large embedding vector, and a bound on a
 *  server that streams without end inside the probe's deadline. */
export const PROBE_BODY_LIMIT = 1_048_576;

/** The most of a successful reply's JSON body read whole, in UTF-16 code units: room for a batch of embedding vectors or a
 *  base64 image, and a bound on a server that never ends a 2xx body inside its deadline. */
export const SUCCESS_BODY_LIMIT = 67_108_864;

/** The OpenAI-style SSE stream's closing `data:` payload. */
export const SSE_DONE = "[DONE]";

export const TRAILING_SLASH_RE = /\/$/u;
export const MODELS_PATH = "/models";
