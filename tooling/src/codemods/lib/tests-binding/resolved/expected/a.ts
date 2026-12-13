import { getLog } from "./log/index.ts";
import { getLog as log } from "./log/logger.ts";

export const viaBarrel = getLog();
export const aliased = log();
