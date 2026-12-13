import { getLog } from "./log/index.ts";

export function viaBarrel(ctx: Context): void {
  getLog().info({}, "through the barrel");
}
