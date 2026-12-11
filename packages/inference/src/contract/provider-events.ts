// The log event names the local-light worker thread and the HTTP backends both emit. Zero imports, so the worker reads
// them without entering a front door.

/** The event an embed backend emits when it shortens an input to the engine's window; the one spelling both backends and their suites use. */
export const EMBED_CLAMPED_EVENT = "provider.embed-clamped";
/** The event local-light emits when it embeds a text longer than the model's window as several windows and averages them. */
export const EMBED_WINDOWED_EVENT = "provider.embed-windowed";
/** The event the rerank backend emits when it shortens the query or a document to the model's window. */
export const RERANK_CLAMPED_EVENT = "provider.rerank-clamped";
