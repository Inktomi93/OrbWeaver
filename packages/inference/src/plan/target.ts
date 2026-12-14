// What one connection can carry for a structured request: its grammar vocabulary, the ceilings its vendor
// enforces and the vehicles its route and capability offer. Read only from the folded capability and the route's
// features, so two servers on one wire that state different carriers each get their own target.

import type { StructuredVehicle } from "@orb/contracts/inference";
import type { Resolved } from "../contract/resolved.ts";
import type { StructuredTarget } from "../contract/structured.ts";
import { acceptsNamedToolChoice, acceptsNoneToolChoice, acceptsRequiredToolChoice } from "./reads.ts";
import { effectiveStructuredLimits } from "./wire-limits.ts";

/** The structured target of a resolved connection. A non-generation model has no vehicle. */
export function structuredTargetOf(connection: Pick<Resolved, "features" | "capability">): StructuredTarget {
  const { features } = connection;
  const toolExamples = features.toolInputExamples ? "input-examples" : "description";
  const mode = features.structuredMode;
  const strictTools = features.strictJson;
  if (connection.capability.kind !== "generation") {
    return {
      mode,
      limits: undefined,
      vehicles: [],
      strictTools,
      requiredChoice: false,
      namedChoice: false,
      noneChoice: false,
      toolsSupported: false,
      toolExamples,
    };
  }
  const generation = connection.capability.generation;
  const takesTools = generation.tools !== undefined && features.toolCarriage === "array";
  const namedChoice = acceptsNamedToolChoice(generation);
  const vehicles: StructuredVehicle[] = [];
  if (generation.output.structured?.includes("schema") === true && features.structuredCarrier !== "none") {
    vehicles.push("response-format");
  }
  if (takesTools && namedChoice) {
    vehicles.push("forced-tool");
  }
  if (takesTools) {
    vehicles.push("offered-tool");
  }
  return {
    mode,
    limits:
      features.structuredCarrier === "compiled"
        ? effectiveStructuredLimits(generation.output.structuredLimitsFrom, generation.output.structuredLimits)
        : undefined,
    vehicles,
    strictTools,
    requiredChoice: acceptsRequiredToolChoice(generation),
    namedChoice,
    noneChoice: acceptsNoneToolChoice(generation),
    toolsSupported: takesTools,
    toolExamples,
  };
}
