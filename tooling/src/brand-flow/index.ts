// brand-flow: where a branded id is minted, widened to a plain string, laundered back into a brand, or never branded.
// Read-only. Never in CI, never a gate.

export type { RankedSite } from "./report.ts";
export { rank, renderReport } from "./report.ts";
export { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, runBrandFlow, writeBrandFlow } from "./run.ts";
export type { BrandEdgeReport, BrandFlowReport } from "./scan.ts";
export { scanBrandEdgesAt } from "./scan.ts";
