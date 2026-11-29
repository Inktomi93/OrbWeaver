// The one spelling of a workspace path. A path crosses this check wherever the host takes one in: the seed it hands the
// Worker, and every file the Worker hands back, which an escaped script could forge. The workspace has no host
// directory behind it, so a path that passes names an entry in the snapshot map and nothing else.
import { WORK_PATH_CHARS_MAX } from "./limits.ts";

const SEGMENT_REFUSED = new Set(["", ".", ".."]);

/**
 * The normalized POSIX path, relative to its mount root, or `undefined` when the path is refused.
 * @remarks Refused: an absolute path, a drive or UNC prefix, a backslash (a separator on Windows), a `.` or `..`
 * segment, an empty segment, a control character, and a path past {@link WORK_PATH_CHARS_MAX}.
 */
export function workspacePath(raw: string): string | undefined {
  if (raw.length === 0 || raw.length > WORK_PATH_CHARS_MAX || !raw.isWellFormed()) {
    return undefined;
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a control character in a path is what this refuses.
  if (raw.startsWith("/") || raw.includes("\\") || raw.includes(":") || /[\u0000-\u001f\u007f]/u.test(raw)) {
    return undefined;
  }
  const segments = raw.split("/");
  return segments.some((segment) => SEGMENT_REFUSED.has(segment)) ? undefined : segments.join("/");
}
