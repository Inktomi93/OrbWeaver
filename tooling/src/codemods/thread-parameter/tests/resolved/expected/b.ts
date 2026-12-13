import { getLog } from "./log/logger.ts";

export function direct(deps: Deps): void {
  getLog(deps.logger).info({}, "direct");
}
