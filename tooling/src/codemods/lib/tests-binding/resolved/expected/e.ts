// A dynamic import is judged by its spelling: the lookup does not follow it to the declaring file.
const { getLog } = await import("#foundation/observability");
const { getLog: renamed } = await import("./log/logger.ts");
const { getLog: elsewhere } = await import("./other/logger.ts");

export const dynamic = getLog();
export const dynamicRenamed = renamed();
export const dynamicElsewhere = elsewhere();
export function shadow(): string {
  const getLog = (): string => "inner";
  return getLog();
}
