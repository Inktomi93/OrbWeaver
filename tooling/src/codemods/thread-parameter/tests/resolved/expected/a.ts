import { getLog } from "./log/index.ts";

export function viaBarrel(ctx: Context): void {
  getLog(ctx.logger).info({}, "through the barrel");
}
