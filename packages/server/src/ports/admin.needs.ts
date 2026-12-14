/** The process restart the composition root owns (`entry/lifecycle.ts`), injected because a domain may neither close
 *  the app nor end the process. */
export interface ServerRestartPort {
  /** True when the launcher that respawns on the restart exit code started this process (`@orb/kit/supervisor`). */
  readonly supervised: boolean;
  /** Closes the app and exits with the restart code on a later tick, so the caller's answer is sent first. Never throws. */
  readonly restart: () => void;
}
