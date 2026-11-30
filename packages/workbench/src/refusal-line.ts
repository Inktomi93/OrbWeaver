// The line and exit code of a refused host command, with no imports so the bash child loads it as well as the host: the
// child refuses a request past the host's bounds before it frames one, in the same shape the host refuses in.

/** The exit code of a refused host command: a missing grant, a malformed request, or one past the host's bounds. */
export const HOST_REFUSED_EXIT = 126;

/** The refusal line's shape, which the model reads: the command, {@link HOST_REFUSAL_FIELD_SEPARATOR}, the
 *  {@link HOST_REFUSAL_MARK}, the same separator, the reason, {@link HOST_REFUSAL_NEXT_SEPARATOR} and the next step.
 *  The reason never holds the next separator; the next step may. */
export const HOST_REFUSAL_MARK = "refused";
export const HOST_REFUSAL_FIELD_SEPARATOR = ": ";
export const HOST_REFUSAL_NEXT_SEPARATOR = "; ";

/** The part of a host command request that cannot be read. `args` is the script's to fix; `request` is a part an
 *  honest child always sends, so only a forged one lacks it; `size` is an argument, a script or a file set past the
 *  host's bounds, which the child refuses before it frames the request. */
const MALFORMED_PARTS = ["args", "request", "size"] as const;
export type MalformedPart = (typeof MALFORMED_PARTS)[number];

const MALFORMED_REASON: Record<MalformedPart, string> = {
  args: "its arguments do not fit its usage",
  request: "the request came without its script or files",
  size: "an argument, its script or its files pass the host's size limits",
};

/** The line a refused host command prints on stderr: the command, why, and what the model does next. */
export function refusalLine(command: string, reason: string, next: string): string {
  return `${command}${HOST_REFUSAL_FIELD_SEPARATOR}${HOST_REFUSAL_MARK}${HOST_REFUSAL_FIELD_SEPARATOR}${reason}${HOST_REFUSAL_NEXT_SEPARATOR}${next}\n`;
}

/** The line a host command prints when `part` of its request cannot be read. */
export function malformedLine(command: string, part: MalformedPart): string {
  return refusalLine(command, MALFORMED_REASON[part], "fix it and run it again");
}
