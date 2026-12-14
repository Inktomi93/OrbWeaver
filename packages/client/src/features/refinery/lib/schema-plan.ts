import type { RefinerySchemaPlan } from "@orb/contracts/refinery";

/** The line the editor shows when the plan could not be asked (the server or the network failed). */
export const REFINERY_SCHEMA_PLAN_UNCHECKED_LINE = "Couldn't check this against your Utility model right now. It still saves.";

/** The plan outcomes under which a refinery run on this schema would fail. */
export const REFINERY_SCHEMA_PLAN_FAILING: ReadonlySet<RefinerySchemaPlan["outcome"]> = new Set<RefinerySchemaPlan["outcome"]>([
  "refused",
  "background-refused",
  "no-structured",
]);

/** The one line the editor shows for a plan; each leads with its verdict. */
export function refinerySchemaPlanLine(plan: RefinerySchemaPlan): string {
  if (plan.outcome === "unbound") {
    return "No Utility model is set in Model roles, so this can't be checked yet. It still saves.";
  }
  if (plan.outcome === "background-refused") {
    return `Won't run: your Utility model (${plan.model}) doesn't allow background work. Turn it on in Connections. It still saves.`;
  }
  if (plan.outcome === "no-structured") {
    return `Won't run: your Utility model (${plan.model}) can't return structured answers. Pick another Utility model in Model roles. It still saves.`;
  }
  if (plan.outcome === "refused") {
    return `Won't run on your Utility model (${plan.model}): ${plan.reasons.join("; ")}. It still saves.`;
  }
  return plan.carrier === "native"
    ? `Fits your Utility model (${plan.model}): it follows this shape exactly.`
    : `Fits your Utility model (${plan.model}) through a tool call; the answer is checked when it comes back.`;
}
