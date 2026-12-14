import type { NoVehicleCause, WireSchemaLimits, WireSchemaMode, WireSchemaViolation } from "@orb/contracts/inference";
import { WIRE_SUBSETS } from "@orb/contracts/inference";

const NO_VEHICLE_REASON: Readonly<Record<NoVehicleCause, string>> = {
  "tools-unsupported": "this model's selected API route does not support tool calls",
  "tools-with-reasoning": "tool calls on this API route require reasoning effort none; choose none or a route that supports tools with reasoning",
  unsupported: "this model takes neither structured output nor tool calls",
  "assistant-prefill":
    "structured output cannot be used on a turn that ends with a prefilled assistant message, and this model has no tool calls to carry it instead",
  "tools-without-native":
    "this model has no native structured output, and a turn that offers its own tools cannot also carry the structured answer as a tool call",
  "tools-with-prefill":
    "structured output cannot be used on a turn that ends with a prefilled assistant message, and a turn that offers its own tools cannot carry the structured answer as a tool call instead",
};

/** One violation as an operator-facing phrase. */
export function describeWireSchemaViolation(violation: WireSchemaViolation): string {
  switch (violation.kind) {
    case "refused-keyword":
      return `${violation.keyword} at ${violation.path === "" ? "the root" : violation.path} is not expressible under ${violation.mode}`;
    case "root-not-object":
      return `the root is not an object, which ${violation.mode} requires`;
    case "ambiguous-null":
      return `${violation.path} is both optional and nullable, so absent and null would collide under ${violation.mode}`;
    case "no-vehicle":
      return NO_VEHICLE_REASON[violation.cause];
    case "vendor-refused":
      return `the provider refused the schema (${violation.rule})`;
    case "optional-props":
    case "union-props":
    case "strict-tools":
    case "object-props":
    case "depth":
    case "enum-values":
    case "name-chars":
    case "long-enum-chars":
      return `${violation.kind} ${violation.count} over the limit of ${violation.limit} (${violation.mode})`;
  }
}

/** The ceilings that bind a model: the named mode's documented defaults with the capability's own overrides merged
 *  over them field by field. `undefined` when neither states one. */
export function effectiveStructuredLimits(limitsFrom: WireSchemaMode | undefined, overrides: WireSchemaLimits | undefined): WireSchemaLimits | undefined {
  const base = limitsFrom === undefined ? undefined : WIRE_SUBSETS[limitsFrom].limits;
  return base === undefined && overrides === undefined ? undefined : { ...base, ...overrides };
}
