// The one spelling of a workspace path. A path crosses this check wherever the host takes one in: the seed it hands the
// child, and every file the child hands back, which an escaped script could forge. The workspace has no host
// directory behind it, so a path that passes names an entry in the snapshot map and nothing else.
import type { WorkspaceFiles } from "./contract/index.ts";
import { WORK_BYTES_MAX, WORK_FILES_MAX, WORK_PATH_CHARS_MAX } from "./limits.ts";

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

/**
 * Why `files` cannot be a `/work` tree, or `undefined` when it can: the path rule of {@link workspacePath}, the file
 * count and the byte cap a run's seed and its returned changes meet.
 * @remarks A host that writes files into a session from outside a run, such as a fork's import or an upstream merge,
 * checks them here, so no source can store a tree the next run would refuse.
 */
export function workspaceFilesRefusal(files: WorkspaceFiles): string | undefined {
  if (files.size > WORK_FILES_MAX) {
    return `${String(files.size)} files, over the ${String(WORK_FILES_MAX)} file limit`;
  }
  const outside = [...files.keys()].find((path) => workspacePath(path) !== path);
  if (outside !== undefined) {
    return `a path outside the workspace: ${JSON.stringify(outside)}`;
  }
  const bytes = [...files.values()].reduce((sum, entry) => sum + entry.byteLength, 0);
  return bytes > WORK_BYTES_MAX ? `${String(bytes)} bytes, over the ${String(WORK_BYTES_MAX)}-byte limit` : undefined;
}
