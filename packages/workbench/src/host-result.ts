/** What a host command prints and the exit code it returns. */
export interface HostResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** The exit code of a host command the host refused to run: a missing grant, or a malformed request. */
export const HOST_REFUSED_EXIT = 126;
