import { getLog, securityEvent } from "#foundation/observability";

export function two(ctx: Context): void {
  getLog().info({}, "listed");
  getLog().info({}, "not listed");
}
