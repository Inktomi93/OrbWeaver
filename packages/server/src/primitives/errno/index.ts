// Node errno answers that depend on the host platform. A platform-neutral errno test is a guard in `@orb/kit/guards`.

import process from "node:process";
import { hasErrnoCode } from "@orb/kit/guards";

/** True when a failed directory fsync says the filesystem has no directory fsync, which is a capability and not a
 *  fault. `ENOTSUP` says it on every platform (FUSE, network mounts, some macOS volumes). Windows says it as `EISDIR`
 *  or `EPERM` from the open or the sync; elsewhere those two are a real permission fault. */
export function isDirectorySyncUnsupported(error: unknown): boolean {
  return hasErrnoCode(error, "ENOTSUP") || (process.platform === "win32" && (hasErrnoCode(error, "EISDIR") || hasErrnoCode(error, "EPERM")));
}
