import { getLog, securityEvent } from "#foundation/observability";

export function two(ctx: Context): void {
  getLog(ctx.logger).info({}, "listed");
  getLog().info({}, "not listed");
}
