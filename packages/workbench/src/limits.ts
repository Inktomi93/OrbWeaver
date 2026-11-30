// The workbench's resource bounds. The host enforces every one of them; the child's own copies are a first refusal.

/** Bytes `/work` may hold: the seed, and everything a run writes there. */
export const WORK_BYTES_MAX = 8_388_608;

/** Bytes the scratch filesystem outside the mounts (`/tmp`, the home directory) may hold. */
export const SCRATCH_BYTES_MAX = 4_194_304;

/** Files `/work` may hold. */
export const WORK_FILES_MAX = 2000;

/** The longest workspace path, in UTF-16 units. */
export const WORK_PATH_CHARS_MAX = 512;

/** Bytes of stdout and of stderr a run or a host command returns. */
export const OUTPUT_CHARS_MAX = 1_048_576;

/** The run's wall time when the caller sets none. */
export const WORKBENCH_DEADLINE_MS = 60_000;

/** The bash child's V8 old-generation heap. */
export const WORKBENCH_HEAP_MB = 256;

/** The wall time one `check` may take; its checker child is killed when it passes. */
export const CHECK_DEADLINE_MS = 30_000;

/** Diagnostic lines one check verdict carries; past it, the last line counts the rest. */
export const CHECK_DIAGNOSTICS_MAX = 500;

/** The checker child's V8 old-generation heap, sized for one strict compile against the SDK. */
export const CHECK_HEAP_MB = 512;

/** Bytes one frame from a child may declare: a run's /work changes, its output and their paths fit well inside. */
export const CHILD_FRAME_BYTES_MAX = 16_777_216;
