// The words a caller reads when the local-light backend refuses an input or cannot create its model cache. Zero imports,
// so a test reads the same copy production throws.

export const NOT_HUB_MODEL_ID_MESSAGE = 'local-light: a model id must be a Hugging Face "owner/repo" id, never a path or a URL';

export const IMAGE_NOT_BYTES_MESSAGE = "local-light: an image must be bytes, never a URL or a path";

/** Names the env var to set and never the resolved path, which only the operator's log line carries. */
export const CACHE_DIR_NOT_CREATABLE_MESSAGE =
  "local-light: the model cache directory is not creatable — set LOCAL_LIGHT_CACHE_DIR to a writable path under the data root";

/** Raised, retryable, when a worker already holds its full queue of calls. */
export const INFERENCE_QUEUE_FULL_MESSAGE = "local-light: the inference queue is full";

/** The aborted words of a request the caller cancelled while the model ran: the work cannot be stopped, only the wait. */
export const LOCAL_LIGHT_ABORTED_MESSAGE = "local-light request aborted";
