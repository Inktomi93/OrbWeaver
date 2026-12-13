import { getLog, securityEvent } from "#foundation/observability";

export function both(ctx: Context): void {
  securityEvent("first", {}, undefined);
  getLog().info({}, "first");
  getLog().info({}, "second");
  securityEvent("second", {}, undefined);
}
