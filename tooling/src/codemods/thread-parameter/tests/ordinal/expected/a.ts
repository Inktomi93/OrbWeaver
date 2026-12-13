import { getLog, securityEvent } from "#foundation/observability";

export function two(ctx: Context): void {
  getLog().info({}, "first call in scope");
  securityEvent("x", {}, undefined, ctx.logger);
}
