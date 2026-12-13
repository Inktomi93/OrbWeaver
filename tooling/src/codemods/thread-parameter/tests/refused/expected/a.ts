import { getLog, securityEvent } from "#foundation/observability";

// getLog() in a comment and "getLog()" in a string stay.
const note = "getLog()";
getLog().info({ note }, "module scope has no binder");

export function given(ctx: Context): void {
  getLog(other).info({}, "a value is already given");
}
