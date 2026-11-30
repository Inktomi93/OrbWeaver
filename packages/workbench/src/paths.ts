// The one spelling of a workspace path. A path crosses this check wherever the host takes one in: the seed it hands the
// child, and every file the child hands back, which an escaped script could forge. The workspace has no host
// directory behind it, so a path that passes names an entry in the snapshot map and nothing else.
//
// SECURITY: the user approves a change by the paths its diff shows. A bidi control reorders how a name renders and a
// zero-width character hides inside one, so either lets a path read as another; both are refused, and a refusal names
// the class without echoing the path that carries it.
import type { WorkspaceFiles } from "./contract/index.ts";
import { WORK_BYTES_MAX, WORK_FILES_MAX, WORK_PATH_CHARS_MAX } from "./limits.ts";

const SEGMENT_REFUSED = new Set(["", ".", ".."]);

// The embeddings, overrides and isolates (U+202A-E, U+2066-9) and the directional marks (U+200E-F, U+061C).
const BIDI_CONTROL = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
// The zero-width space, non-joiner and joiner, the word joiner, and the byte order mark.
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/u;

/** Why {@link workspacePath} refuses a path: a spoofing class by name, or any other break of the path rule. */
const WORKSPACE_PATH_REFUSALS = ["bidi-control", "zero-width", "outside"] as const;
export type WorkspacePathRefusal = (typeof WORKSPACE_PATH_REFUSALS)[number];

const SPOOF_LABELS = {
  "bidi-control": "a path holding a bidi control character",
  "zero-width": "a path holding a zero-width character",
} as const satisfies Record<Exclude<WorkspacePathRefusal, "outside">, string>;

/**
 * Why `raw` is not a workspace path, or `undefined` when {@link workspacePath} keeps it.
 * @remarks `outside`: an absolute path, a drive or UNC prefix, a backslash (a separator on Windows), a `.` or `..`
 * segment, an empty segment, a control character, a lone surrogate, or a path past {@link WORK_PATH_CHARS_MAX}.
 */
export function workspacePathRefusal(raw: string): WorkspacePathRefusal | undefined {
  if (raw.length === 0 || raw.length > WORK_PATH_CHARS_MAX || !raw.isWellFormed()) {
    return "outside";
  }
  if (BIDI_CONTROL.test(raw)) {
    return "bidi-control";
  }
  if (ZERO_WIDTH.test(raw)) {
    return "zero-width";
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a control character in a path is what this refuses.
  if (raw.startsWith("/") || raw.includes("\\") || raw.includes(":") || /[\u0000-\u001f\u007f]/u.test(raw)) {
    return "outside";
  }
  return raw.split("/").some((segment) => SEGMENT_REFUSED.has(segment)) ? "outside" : undefined;
}

/** The normalized POSIX path, relative to its mount root, or `undefined` when {@link workspacePathRefusal} refuses it. */
export function workspacePath(raw: string): string | undefined {
  return workspacePathRefusal(raw) === undefined ? raw : undefined;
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
  for (const path of files.keys()) {
    const refusal = workspacePathRefusal(path);
    if (refusal === "outside") {
      return `a path outside the workspace: ${JSON.stringify(path)}`;
    }
    if (refusal !== undefined) {
      return SPOOF_LABELS[refusal];
    }
  }
  const bytes = [...files.values()].reduce((sum, entry) => sum + entry.byteLength, 0);
  return bytes > WORK_BYTES_MAX ? `${String(bytes)} bytes, over the ${String(WORK_BYTES_MAX)}-byte limit` : undefined;
}
