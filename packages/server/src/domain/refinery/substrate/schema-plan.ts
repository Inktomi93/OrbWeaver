import type { WireSchemaViolation } from "@orb/contracts/inference";

function where(path: string): string {
  return path === "" ? "the top level" : `"${path}"`;
}

/** One planner violation as a reason an author can act on: what in their schema, against what limit. */
export function schemaPlanReasonOf(violation: WireSchemaViolation): string {
  switch (violation.kind) {
    case "optional-props":
      return `${violation.count} optional fields, past its limit of ${violation.limit} — make some required`;
    case "union-props":
      return `${violation.count} fields that can hold more than one kind of value (an optional field counts once it may be empty), past its limit of ${violation.limit}`;
    case "strict-tools":
      return `${violation.count} strictly checked tools, past its limit of ${violation.limit}`;
    case "object-props":
      return `${violation.count} fields in all, past its limit of ${violation.limit}`;
    case "depth":
      return `nesting ${violation.count} levels deep, past its limit of ${violation.limit}`;
    case "enum-values":
      return `${violation.count} choice-list values in all, past its limit of ${violation.limit}`;
    case "name-chars":
      return `${violation.count} characters of field names and choices, past its limit of ${violation.limit}`;
    case "long-enum-chars":
      return `one long choice list of ${violation.count} characters, past its limit of ${violation.limit}`;
    case "refused-keyword":
      return `"${violation.keyword}" at ${where(violation.path)}, which it cannot follow`;
    case "root-not-object":
      return "a top level that is not an object with fields";
    case "ambiguous-null":
      return `${where(violation.path)} being both optional and allowed to be empty, which it cannot tell apart — make it required, or drop the empty choice`;
    case "no-vehicle":
      return "no way to return structured answers at all";
    case "vendor-refused":
      return "a shape its provider refused";
  }
}
