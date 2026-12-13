import { getLog } from "./other/logger.ts";

export const other = getLog();

export function shadowed(): string {
  function getLog(): string {
    return "local";
  }
  return getLog();
}
