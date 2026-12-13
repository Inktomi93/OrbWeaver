import { getLog, securityEvent } from "#foundation/observability";

export function both(ctx: Context): void {
  securityEvent("first", {}, undefined, ctx.logger);
  getLog().info({}, "first");
  getLog(ctx.logger).info({}, "second");
  securityEvent("second", {}, undefined);
}
