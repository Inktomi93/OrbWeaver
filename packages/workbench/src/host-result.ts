import type { WorkbenchAnswer } from "./contract/index.ts";

/** What a host command prints and the exit code it returns. */
export type HostResult = WorkbenchAnswer;

/** The exit code of a host command the host refused to run: a missing grant, or a malformed request. */
export const HOST_REFUSED_EXIT = 126;
