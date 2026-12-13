import { getLog as log } from "#foundation/observability";

export function aliased(ctx: Context): void {
  log().info({}, "aliased import");
}
