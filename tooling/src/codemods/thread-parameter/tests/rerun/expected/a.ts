import { getLog, securityEvent } from "#foundation/observability";

export function done(ctx: Context): void {
  getLog(ctx.logger).info({}, "already threaded");
}
