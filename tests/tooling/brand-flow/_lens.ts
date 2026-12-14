// The brand-flow lens over a planted tree, as `pnpm brand-flow` and `pnpm unwired all` run it: one reference graph
// session, its merged program walked for brand edges.
import type { BrandEdgeReport } from "../../../tooling/src/brand-flow/index.ts";
import { allGraph } from "../../../tooling/src/unwired/index.ts";

/** The brand edges of the tree at `root`, read by the brand-flow lens of one session. */
export async function brandEdges(root: string): Promise<BrandEdgeReport> {
  const { reports } = await allGraph({ root, ledger: [], log: () => undefined }, ["brand-flow"]);
  const edges = reports["brand-flow"];
  if (edges === undefined) {
    throw new Error("the session ran no brand-flow lens");
  }
  return edges;
}
