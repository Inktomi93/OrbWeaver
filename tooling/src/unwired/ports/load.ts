// The ports census runs on the TypeScript 6 compiler (D357), so it loads on its own call and no static import of the
// CLI reaches it.
import type { PortCensus } from "./census.ts";

/** The ports census of the tree at `root`, with the look-alike pairs its review ledger judges distinct. */
export async function loadedPortCensus(root: string, log: (line: string) => void): Promise<PortCensus> {
  const { portCensus } = await import("./census.ts");
  return portCensus(root, log);
}
