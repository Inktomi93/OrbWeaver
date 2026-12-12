// The words a caller reads when the local-light backend refuses an input or cannot create its model cache, the bound on a
// downloaded head file, and the names the backend matches in the library's stack and on disk. Zero imports, so a test or
// script reads the same value production applies.

export const NOT_HUB_MODEL_ID_MESSAGE = 'local-light: a model id must be a Hugging Face "owner/repo" id, never a path or a URL';

export const IMAGE_NOT_BYTES_MESSAGE = "local-light: an image must be bytes, never a URL or a path";

/** Names the env var to set and never the resolved path, which only the operator's log line carries. */
export const CACHE_DIR_NOT_CREATABLE_MESSAGE =
  "local-light: the model cache directory is not creatable — set LOCAL_LIGHT_CACHE_DIR to a writable path under the data root";

/** Raised, retryable, when a worker already holds its full queue of calls. */
export const INFERENCE_QUEUE_FULL_MESSAGE = "local-light: the inference queue is full";

/** The most bytes one reranker head file may download as. A head layer is a few dense matrices over the encoder's
 *  width; the largest built-in one is about 1 MiB, and a 2048-wide encoder's head stays well under this 64 MiB. */
export const HEAD_FILE_LIMIT_BYTES = 67_108_864;

/** The aborted words of a request the caller cancelled while the model ran: the work cannot be stopped, only the wait. */
export const LOCAL_LIGHT_ABORTED_MESSAGE = "local-light request aborted";

/** The `@huggingface/transformers` loader functions whose stack frames mark a detached model-file load. The lib's
 *  `getSession()` can leave a loader promise that rejects unhandled when a model file is missing; a scoped listener
 *  converts that escape into a rejection of the load it belongs to. */
export const TRANSFORMERS_LOADER_FRAMES = ["getModelFile", "getCoreModelFile", "loadResourceFile"] as const;

/** The file-name prefix of the record a finished model load leaves in its model directory. */
export const LOADED_MARKER_PREFIX = ".orb-loaded-";
