import { getLog } from "./other/logger.ts";

export function elsewhere(ctx: Context): void {
  getLog().info({}, "another module's getLog");
}
