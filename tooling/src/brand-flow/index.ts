// brand-flow: where a branded id is minted, widened to a plain string, laundered back into a brand, or never branded.
// Read-only. Never in CI, never a gate. The scan is a lens of the unwired reference graph and lives there; this
// package is its command.

export type { BrandEdgeReport, BrandFlowReport, RankedSite } from "../unwired/index.ts";
export { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, rank, renderReport, runBrandFlow, writeBrandFlow } from "../unwired/index.ts";
