import { getLog as log } from "#foundation/observability";

export function aliased(ctx: Context): void {
  log(ctx.logger).info({}, "aliased import");
}
