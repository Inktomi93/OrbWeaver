// The toolchain's one missing-file test. Policy `plugin-toolchain-cake` lets the toolchain import only
// `@orb/contracts`, so it cannot read the `isMissingFile` guard in `@orb/kit/guards`; this copy gives that guard's answer.

const MISSING_FILE_CODE = "ENOENT";

/** True when a file or directory is absent (`ENOENT`). Any other I/O fault is a different failure. */
export function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === MISSING_FILE_CODE;
}
